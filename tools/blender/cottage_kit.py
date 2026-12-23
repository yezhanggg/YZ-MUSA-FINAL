"""Cottage kit: the small parts that make the 3D cottage look like a real house.

What it makes
  1. Building parts, each one named mesh node in one GLB file:
       window_1x1      a window for a 0.90 m x 1.20 m opening: painted trim, sash, one vertical and one
                       horizontal bar, dark glass, a sill that sticks out 4 cm past the trim.
       door            a 0.95 m x 2.10 m panel door with trim, a glazed top, two lower panels, a lever handle.
       door_light      a small lantern for the wall above the door.
       stoop           a concrete landing with two steps down, 1.40 m wide.
       fascia_profile  a 1 m piece of eave board, to be stretched along the eave.
       gutter_profile  a 1 m piece of half-round gutter, to be stretched along the eave.
       swatch_siding, swatch_roof, swatch_concrete
                       one flat tile of each texture, only there so the web code can take the material
                       (with its textures) from the same file.
  2. Three tileable textures, made from random noise with a fixed seed (no downloads, no photos) and
     baked in Cycles: board-and-batten siding, dark standing-seam metal roof, light concrete. Each gets a
     colour map, a normal map and a roughness map.
  3. A small sky picture (equirectangular HDR) for reflections, with the afternoon sun in the south-west.
  4. cottage_kit.json: what every part is, where its origin sits, its size, and the texture tile sizes.

Units and axes
  Metres. Built in Blender with +Z up and +Y north; the glTF exporter turns that into +Y up, north = -Z,
  east = +X. Every part faces "out of the wall" along glTF +Z (Blender -Y). Wall-mounted parts sit
  entirely in front of the wall plane, so the web code can lay them on a solid wall without cutting
  a hole. All part nodes are at the file origin, so a node's position is its anchor.

How to run (about 1 minute on an M3 Pro)
  Blender -b --factory-startup -P tools/blender/cottage_kit.py -- --out /abs/path/app/public/render
  Options: --tex 1024 (texture size in px), --quality 80 (WebP quality), --sky-w 512.
  It writes <work>/cottage_kit_raw.glb (not packed; --work defaults to the system temp folder),
  <out>/sky_env.hdr and <out>/cottage_kit.json. tools/blender/pack_kit.sh then packs the raw GLB
  into <out>/cottage_kit.glb with meshopt.
"""

import argparse
import json
import math
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
import numpy as np

# ---------------------------------------------------------------- settings
SUN_AZIMUTH = 225.0  # degrees clockwise from north: south-west, afternoon
SUN_ELEVATION = 35.0  # degrees above the horizon
SUN_ENERGY = 4.0  # Cycles sun strength (W/m2): a white wall in full sun then shows about 1.0
SUN_OVER_SKY = 3.0  # sun light on the ground / sky light on the ground (clear, a little hazy)

TILE = {"siding": 1.2, "roof_seam": 0.9, "concrete": 2.0}  # metres covered by one texture tile

WINDOW_W, WINDOW_H = 0.90, 1.20
DOOR_W, DOOR_H = 0.95, 2.10
STOOP_W = 1.40
RISER = 0.18


def args():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True, help="absolute output folder (app/public/render)")
    p.add_argument("--work", default=tempfile.gettempdir(), help="folder for the raw, unpacked GLB")
    p.add_argument("--tex", type=int, default=1024)
    p.add_argument("--quality", type=int, default=80)
    p.add_argument("--sky-w", type=int, default=512)
    p.add_argument("--no-sky", action="store_true")
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return p.parse_args(argv)


def srgb_to_lin(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexlin(h):
    h = h.lstrip("#")
    return tuple(float(v) for v in srgb_to_lin([int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]))


def lin_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


# ---------------------------------------------------------------- tileable noise
def pnoise(n, seed, fu, fv, power=2.0):
    """Noise that repeats exactly every tile: random phases in the Fourier domain, faded out above
    fu cycles per tile across and fv cycles per tile down. Mean 0, standard deviation 1.
    Rows are v (up the tile), columns are u (across)."""
    rng = np.random.default_rng(seed)
    k = np.fft.fftfreq(n) * n
    ku, kv = np.meshgrid(k, k)
    amp = 1.0 / (1.0 + np.sqrt((ku / fu) ** 2 + (kv / fv) ** 2) ** power)
    amp[0, 0] = 0.0
    spec = amp * (rng.standard_normal((n, n)) + 1j * rng.standard_normal((n, n)))
    f = np.fft.ifft2(spec).real
    return (f - f.mean()) / (f.std() + 1e-12)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def coords(n, tile):
    """Metres across (u) and up (v) for the centre of every pixel of one tile."""
    c = (np.arange(n) + 0.5) / n * tile
    return np.meshgrid(c, c)


def siding_fields(n):
    """Board-and-batten: vertical boards, a 6.5 cm batten every 40 cm (3 per tile), paint over wood."""
    T = TILE["siding"]
    x, _ = coords(n, T)
    d = np.abs(((x + 0.2) % 0.4) - 0.2)  # metres to the nearest batten centre (battens sit on the tile edge too)
    hw = 0.0325
    batten = smoothstep(hw + 0.003, hw - 0.009, d)  # 1 on the batten, eased 12 mm edge so its sides catch light
    crown = 1.0 - 0.15 * (d / hw) ** 2 * batten  # battens slightly rounded across
    grain = pnoise(n, 11, 90, 3)
    fine = pnoise(n, 12, 220, 12)
    mott = pnoise(n, 13, 3, 3)
    board = np.floor((x + 0.2) / 0.4) % 3  # which of the three boards in the tile
    height = 0.019 * batten * crown + 0.00012 * grain + 0.00005 * fine  # metres
    base = np.array(hexlin("#ece6da"))
    shade = 1.0 + 0.012 * (board - 1) * (1 - batten) + 0.005 * grain + 0.003 * fine + 0.015 * mott
    groove = smoothstep(hw + 0.025, hw, d) ** 1.5 * (1 - batten)  # shade and dirt in the corner by each batten
    shade *= (1.0 - 0.13 * groove) * (1.0 + 0.025 * batten)
    albedo = base[None, None, :] * shade[..., None]
    rough = 0.64 + 0.02 * grain + 0.03 * mott - 0.04 * batten
    return albedo, rough, height


def roof_fields(n):
    """Standing-seam metal: a 3.8 cm seam every 45 cm running down the slope (v), two faint stiffening
    ribs per panel, a little oil-canning wave, charcoal paint with slope-long streaks."""
    T = TILE["roof_seam"]
    x, _ = coords(n, T)
    d = np.abs(((x + 0.225) % 0.45) - 0.225)  # to the nearest seam
    seam = smoothstep(0.014, 0.005, d)
    seam_top = smoothstep(0.006, 0.002, d)
    pencil = np.exp(-(((d - 0.155) / 0.004) ** 2))
    wave = pnoise(n, 21, 2.0, 1.2)
    streak = pnoise(n, 22, 45, 1.5)
    mott = pnoise(n, 23, 4, 2)
    height = 0.036 * seam + 0.002 * seam_top + 0.0012 * pencil + 0.00025 * wave * (1 - seam)  # faint oil-canning only
    base = np.array(hexlin("#3a3d40"))
    shade = 1.0 + 0.035 * streak + 0.03 * mott + 0.10 * seam_top
    albedo = base[None, None, :] * shade[..., None]
    rough = 0.42 + 0.06 * streak + 0.03 * mott - 0.06 * seam_top
    return albedo, rough, height


def concrete_fields(n):
    """Light broom-free concrete: soft blotches, fine aggregate speckle and small air pores."""
    rng = np.random.default_rng(31)
    mott = pnoise(n, 32, 4, 4)
    mid = pnoise(n, 33, 22, 22)
    speck = pnoise(n, 34, n / 3, n / 3)
    pores = smoothstep(2.6, 3.4, pnoise(n, 35, n / 6, n / 6))
    _ = rng
    height = 0.0004 * mott + 0.00015 * mid + 0.00008 * speck - 0.0012 * pores
    base = np.array(hexlin("#b9b5ac"))
    shade = 1.0 + 0.05 * mott + 0.03 * mid + 0.035 * speck - 0.35 * pores
    tint = np.stack([1 + 0.01 * mott, np.ones_like(mott), 1 - 0.012 * mott], -1)
    albedo = base[None, None, :] * shade[..., None] * tint
    rough = 0.84 + 0.04 * mott - 0.03 * mid + 0.08 * pores
    return albedo, rough, height


# ---------------------------------------------------------------- blender helpers
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dv in prefs.devices:
            dv.use = dv.type != "CPU"
        sc.cycles.device = "GPU"
    except Exception as e:  # noqa: BLE001
        print("GPU unavailable, using CPU:", e)
    return sc


def np_image(name, arr, non_color):
    """A float Blender image from an (n, n, 3|1) array, rows bottom to top."""
    n = arr.shape[0]
    if arr.ndim == 2:
        arr = np.repeat(arr[..., None], 3, -1)
    img = bpy.data.images.new(name, n, n, alpha=False, float_buffer=True)
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    rgba = np.concatenate([arr, np.ones((n, n, 1))], -1).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    return img


def bake_set(name, fields, n, sc):
    """Bake one texture set in Cycles from its fields: colour, roughness, and the tangent-space normal
    that a bump of 'height' metres gives on a flat tile of the right size. Returns 3 images."""
    albedo, rough, height = fields
    tile = TILE[name]
    src_a = np_image(f"{name}_src_albedo", albedo, False)
    src_r = np_image(f"{name}_src_rough", rough, True)
    src_h = np_image(f"{name}_src_height", height, True)

    me = bpy.data.meshes.new(f"bake_{name}")
    me.from_pydata([(0, 0, 0), (tile, 0, 0), (tile, tile, 0), (0, tile, 0)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for li, co in zip(range(4), [(0, 0), (1, 0), (1, 1), (0, 1)], strict=False):
        uv.data[li].uv = co
    ob = bpy.data.objects.new(f"bake_{name}", me)
    sc.collection.objects.link(ob)
    mat = bpy.data.materials.new(f"bake_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    N, L = nt.nodes, nt.links
    bsdf = N["Principled BSDF"]

    def tex(img):
        t = N.new("ShaderNodeTexImage")
        t.image = img
        t.interpolation = "Linear"
        t.extension = "REPEAT"
        return t

    ta, tr, th = tex(src_a), tex(src_r), tex(src_h)
    L.new(ta.outputs["Color"], bsdf.inputs["Base Color"])
    L.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 1.0
    bump.inputs["Distance"].default_value = 1.0  # height is already in metres, on a tile of real size
    L.new(th.outputs["Color"], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    me.materials.append(mat)

    for o in sc.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    sc.cycles.samples = 4
    device = sc.cycles.device
    sc.cycles.device = "CPU"  # tiny bakes: the CPU is quicker than compiling GPU kernels
    sc.render.bake.margin = 0
    sc.render.bake.use_clear = True

    out = {}
    for kind, btype, non_color in (
        ("rough", "ROUGHNESS", True),
        ("normal", "NORMAL", True),
        ("albedo", "DIFFUSE", False),
    ):
        img = bpy.data.images.new(f"{name}_{kind}", n, n, alpha=False, float_buffer=False)
        if non_color:
            img.colorspace_settings.name = "Non-Color"
        node = N.new("ShaderNodeTexImage")
        node.image = img
        N.active = node
        kw = {"type": btype, "margin": 0, "use_clear": True}
        emit = None
        if btype == "DIFFUSE":  # colour: bake it as plain emission, so no light or shading gets in
            emit = N.new("ShaderNodeEmission")
            L.new(ta.outputs["Color"], emit.inputs["Color"])
            L.new(emit.outputs[0], N["Material Output"].inputs["Surface"])
            kw["type"] = "EMIT"
            N.active = node  # the bake writes into the active image node
        if btype == "NORMAL":
            kw["normal_space"] = "TANGENT"
        bpy.ops.object.bake(**kw)
        if emit:
            L.new(bsdf.outputs[0], N["Material Output"].inputs["Surface"])
            N.remove(emit)
        img.pack()
        N.remove(node)
        out[kind] = img
    sc.cycles.device = device
    bpy.data.objects.remove(ob)
    for im in (src_a, src_r, src_h):
        bpy.data.images.remove(im)
    return out


def pbr(name, color="#ffffff", rough=0.5, metal=0.0, tex=None, emission=None):
    """A Principled material the glTF exporter understands; tex = baked images for textured ones."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    N, L = nt.nodes, nt.links
    b = N["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*hexlin(color), 1.0)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emission:
        b.inputs["Emission Color"].default_value = (*hexlin(emission), 1.0)
        b.inputs["Emission Strength"].default_value = 0.0
    if tex:
        uvn = N.new("ShaderNodeUVMap")
        uvn.uv_map = "UVMap"

        def t(img):
            node = N.new("ShaderNodeTexImage")
            node.image = img
            node.extension = "REPEAT"
            L.new(uvn.outputs["UV"], node.inputs["Vector"])
            return node

        L.new(t(tex["albedo"]).outputs["Color"], b.inputs["Base Color"])
        sep = N.new("ShaderNodeSeparateColor")
        L.new(t(tex["rough"]).outputs["Color"], sep.inputs["Color"])
        L.new(sep.outputs["Green"], b.inputs["Roughness"])
        nm = N.new("ShaderNodeNormalMap")
        L.new(t(tex["normal"]).outputs["Color"], nm.inputs["Color"])
        L.new(nm.outputs["Normal"], b.inputs["Normal"])
    return mat


# ---------------------------------------------------------------- geometry
class Part:
    """One kit part: boxes, cylinders and profiles added to one bmesh, each with a material slot.
    Coordinates are Blender ones: x along the wall, y out of the wall is NEGATIVE, z up."""

    def __init__(self, name, mats):
        self.name = name
        self.bm = bmesh.new()
        self.mats = mats  # list of materials; index = slot
        self.wlayer = self.bm.edges.layers.float.new("bevel_weight_edge")

    def slot(self, mat):
        return self.mats.index(mat)

    def box(self, x0, x1, y0, y1, z0, z1, mat):
        bm = self.bm
        vs = [
            bm.verts.new(v)
            for v in [
                (x0, y0, z0),
                (x1, y0, z0),
                (x1, y1, z0),
                (x0, y1, z0),
                (x0, y0, z1),
                (x1, y0, z1),
                (x1, y1, z1),
                (x0, y1, z1),
            ]
        ]
        faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        for f in faces:
            face = bm.faces.new([vs[i] for i in f])
            face.material_index = self.slot(mat)
            face.smooth = True

    def quad_out(self, x0, x1, z0, z1, y, mat):
        """A flat pane facing out of the wall (-Y), e.g. glass."""
        bm = self.bm
        vs = [bm.verts.new(v) for v in [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]]
        f = bm.faces.new(vs)
        f.material_index = self.slot(mat)
        f.smooth = True

    def cylinder_y(self, cx, cz, r, y0, y1, mat, seg=16):
        """A short cylinder along Y (a knob or rosette)."""
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=abs(y1 - y0))
        for v in res["verts"]:
            x, y, z = v.co
            v.co = (cx + x, (y0 + y1) / 2 + z, cz + y)
        faces = {f for v in res["verts"] for f in v.link_faces}
        for f in faces:
            f.material_index = self.slot(mat)
            f.smooth = True

    def profile_x(self, pts, mat, length=1.0, weight_long_edges=True):
        """Extrude a closed (y, z) outline from x = 0 to x = length. Only the long edges get bevel
        weight, so stretching the part along x does not stretch any bevel."""
        bm = self.bm
        a = [bm.verts.new((0.0, y, z)) for y, z in pts]
        b = [bm.verts.new((length, y, z)) for y, z in pts]
        n = len(pts)
        cap0 = bm.faces.new(list(reversed(a)))
        cap1 = bm.faces.new(b)
        sides = []
        for i in range(n):
            j = (i + 1) % n
            sides.append(bm.faces.new([a[i], a[j], b[j], b[i]]))
        for f in [cap0, cap1] + sides:
            f.material_index = self.slot(mat)
            f.smooth = True
        bm.edges.ensure_lookup_table()
        if weight_long_edges:
            for i in range(n):
                e = bm.edges.get([a[i], b[i]])
                if e:
                    e[self.wlayer] = 1.0
        bmesh.ops.triangulate(bm, faces=[cap0, cap1])
        bmesh.ops.recalc_face_normals(bm, faces=sides)

    def build(self, sc, bevel=0.004, by_weight=False, sharp_deg=None, uv_tile=None):
        bm = self.bm
        bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if len(f.verts) > 4 or True])
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(self.name, me)
        sc.collection.objects.link(ob)
        if uv_tile:
            box_uv(me, uv_tile)
        if bevel:
            mod = ob.modifiers.new("bevel", "BEVEL")
            mod.width = bevel
            mod.segments = 2
            mod.limit_method = "WEIGHT" if by_weight else "ANGLE"
            mod.angle_limit = math.radians(40)
            mod.harden_normals = sharp_deg is None
            with bpy.context.temp_override(object=ob, active_object=ob):
                bpy.ops.object.modifier_apply(modifier=mod.name)
        if sharp_deg is not None:
            me.set_sharp_from_angle(angle=math.radians(sharp_deg))
        return ob


def box_uv(me, tile):
    """Box-projected UVs in tiles: u, v = metres along the face / tile size."""
    uv = me.uv_layers.new(name="UVMap")
    for p in me.polygons:
        nx, ny, nz = (abs(c) for c in p.normal)
        for li in p.loop_indices:
            x, y, z = me.vertices[me.loops[li].vertex_index].co
            if nz >= nx and nz >= ny:
                u, v = x, y
            elif nx >= ny:
                u, v = y, z
            else:
                u, v = x, z
            uv.data[li].uv = (u / tile, v / tile)


def window(sc, M):
    p = Part("window_1x1", [M["trim_paint"], M["glass"]])
    t, g = M["trim_paint"], M["glass"]
    hw, H = WINDOW_W / 2, WINDOW_H
    cw, tp = 0.10, 0.026  # casing width, how far the trim stands off the wall
    p.box(-hw - cw, -hw, -tp, 0, 0, H, t)  # side casings
    p.box(hw, hw + cw, -tp, 0, 0, H, t)
    p.box(-hw - cw - 0.02, hw + cw + 0.02, -tp - 0.002, 0, H, H + 0.13, t)  # head casing
    p.box(-hw - cw - 0.04, hw + cw + 0.04, -tp - 0.022, 0, H + 0.13, H + 0.155, t)  # drip cap
    p.box(-hw - cw - 0.05, hw + cw + 0.05, -tp - 0.040, 0, -0.035, 0.0, t)  # sill, 4 cm past the trim
    p.box(-hw - 0.02, hw + 0.02, -0.018, 0, -0.13, -0.035, t)  # apron under the sill
    fw = 0.055  # sash frame inside the opening, set back behind the trim face
    p.box(-hw, -hw + fw, -0.016, -0.001, 0, H, t)
    p.box(hw - fw, hw, -0.016, -0.001, 0, H, t)
    p.box(-hw + fw, hw - fw, -0.016, -0.001, 0, fw + 0.01, t)
    p.box(-hw + fw, hw - fw, -0.016, -0.001, H - fw, H, t)
    p.box(-0.016, 0.016, -0.014, -0.004, fw, H - fw, t)  # vertical bar
    mz = (fw + 0.01 + H - fw) / 2
    p.box(-hw + fw, hw - fw, -0.019, -0.002, mz - 0.02, mz + 0.02, t)  # horizontal bar (meeting rail)
    p.quad_out(-hw + fw - 0.005, hw - fw + 0.005, fw + 0.005, H - fw + 0.005, -0.007, g)
    return p.build(sc, bevel=0.003)


def door(sc, M):
    t, d, g, m = M["trim_paint"], M["door_paint"], M["glass"], M["metal_dark"]
    p = Part("door", [t, d, g, m])
    hw, H = DOOR_W / 2, DOOR_H
    cw, tp = 0.10, 0.028
    p.box(-hw - cw, -hw, -tp, 0, 0, H, t)
    p.box(hw, hw + cw, -tp, 0, 0, H, t)
    p.box(-hw - cw - 0.02, hw + cw + 0.02, -tp - 0.002, 0, H, H + 0.15, t)
    p.box(-hw - cw - 0.04, hw + cw + 0.04, -tp - 0.022, 0, H + 0.15, H + 0.175, t)
    p.box(-hw - 0.01, hw + 0.01, -0.06, 0, -0.012, 0.012, m)  # threshold
    # leaf: a flat backer with stiles and rails standing proud of it
    lx0, lx1, lz0, lz1 = -hw + 0.008, hw - 0.008, 0.012, H - 0.006
    p.box(lx0, lx1, -0.008, 0, lz0, lz1, d)
    sw, f0, f1 = 0.12, -0.021, -0.008
    p.box(lx0, lx0 + sw, f0, f1, lz0, lz1, d)  # stiles
    p.box(lx1 - sw, lx1, f0, f1, lz0, lz1, d)
    rails = [(lz0, lz0 + 0.22), (0.92, 1.10), (1.30, 1.40), (lz1 - 0.12, lz1)]  # bottom, lock, mid, top
    for z0, z1 in rails:
        p.box(lx0 + sw, lx1 - sw, f0, f1, z0, z1, d)
    p.box(-0.05, 0.05, f0, f1, lz0 + 0.22, 0.92, d)  # muntin between the two lower panels
    for x0, x1 in ((lx0 + sw + 0.03, -0.08), (0.08, lx1 - sw - 0.03)):  # raised panels
        p.box(x0, x1, -0.015, -0.008, lz0 + 0.25, 0.89, d)
    p.box(lx0 + sw + 0.03, lx1 - sw - 0.03, -0.015, -0.008, 1.13, 1.27, d)  # small lock-rail panel
    gz0, gz1, gx0, gx1 = 1.40, lz1 - 0.12, lx0 + sw, lx1 - sw  # glazed top with a cross of bars
    p.quad_out(gx0, gx1, gz0, gz1, -0.011, g)
    p.box(-0.013, 0.013, -0.019, -0.010, gz0, gz1, d)
    p.box(gx0, gx1, -0.019, -0.010, (gz0 + gz1) / 2 - 0.013, (gz0 + gz1) / 2 + 0.013, d)
    # handle on the right: rosette, lever pointing to the hinge side, and a deadbolt above
    hx = lx1 - 0.065
    p.cylinder_y(hx, 1.00, 0.028, -0.031, -0.021, m)
    p.cylinder_y(hx, 1.00, 0.009, -0.075, -0.031, m, seg=12)
    p.box(hx - 0.115, hx + 0.008, -0.082, -0.064, 0.990, 1.010, m)
    p.cylinder_y(hx, 1.16, 0.026, -0.031, -0.021, m)
    p.cylinder_y(hx, 1.16, 0.011, -0.040, -0.031, m)
    return p.build(sc, bevel=0.003)


def door_light(sc, M):
    m, lg = M["metal_dark"], M["lamp_glass"]
    p = Part("door_light", [m, lg])
    p.box(-0.055, 0.055, -0.014, 0, -0.11, 0.11, m)  # backplate
    p.box(-0.012, 0.012, -0.050, -0.014, -0.005, 0.025, m)  # arm
    cy0, cy1 = -0.165, -0.045
    p.box(-0.075, 0.075, cy0 - 0.008, cy1 + 0.008, 0.105, 0.125, m)  # cap
    p.box(-0.045, 0.045, (cy0 + cy1) / 2 - 0.03, (cy0 + cy1) / 2 + 0.03, 0.125, 0.145, m)  # cap top
    p.box(-0.065, 0.065, cy0, cy1, -0.125, -0.105, m)  # base
    for x in (-0.065, 0.053):
        for y in (cy0, cy1 - 0.012):
            p.box(x, x + 0.012, y, y + 0.012, -0.105, 0.105, m)  # corner posts
    p.box(-0.056, 0.056, cy0 + 0.004, cy1 - 0.004, -0.105, 0.105, lg)  # frosted glass
    return p.build(sc, bevel=0.002)


def stoop(sc, M):
    c = M["concrete"]
    p = Part("stoop", [c])
    hw, bottom, tread = STOOP_W / 2, -0.90, 0.28
    p.box(-hw, hw, -1.00, 0.0, bottom, 0.0, c)  # landing, top at the anchor
    p.box(-hw, hw, -1.00 - tread, -1.00, bottom, -RISER, c)
    p.box(-hw, hw, -1.00 - 2 * tread, -1.00 - tread, bottom, -2 * RISER, c)
    return p.build(sc, bevel=0.010, uv_tile=TILE["concrete"])


def fascia(sc, M):
    p = Part("fascia_profile", [M["trim_paint"]])
    # outline in (y, z); origin at the top back edge (against the rafter tails / roof edge)
    p.profile_x([(0.0, 0.0), (0.0, -0.20), (-0.025, -0.20), (-0.025, 0.0)], M["trim_paint"])
    return p.build(sc, bevel=0.004, by_weight=True)


def gutter(sc, M):
    p = Part("gutter_profile", [M["trim_paint"]])
    r, th, top = 0.065, 0.0025, -0.035  # half-round, 13 cm wide, 2.5 mm sheet; top of back 3.5 cm below origin
    outer, inner = [], []
    outer.append((0.0, 0.0))
    for i in range(17):
        a = math.pi * i / 16  # from the back (y = 0) round the bottom to the front (y = -2r)
        outer.append((-r + r * math.cos(a), top - r * math.sin(a)))
    for i in range(16, -1, -1):
        a = math.pi * i / 16
        inner.append((-r + (r - th) * math.cos(a), top - (r - th) * math.sin(a)))
    bead = [(-2 * r - 0.006, top + 0.004), (-2 * r - 0.006, top + 0.012), (-2 * r + th, top + 0.012)]
    pts = outer + bead + inner + [(-th, 0.0)]
    p.profile_x(pts, M["trim_paint"], weight_long_edges=False)
    return p.build(sc, bevel=0, sharp_deg=35)


def swatch(sc, name, mat, tile):
    """One tile of a texture, standing in the wall plane, facing out; UV 0..1 = one tile."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([(0, 0, 0), (tile, 0, 0), (tile, 0, tile), (0, 0, tile)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for li, co in zip(range(4), [(0, 0), (1, 0), (1, 1), (0, 1)], strict=False):
        uv.data[li].uv = co
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------- sky
def sky_world(strength=1.0, name="sky"):
    w = bpy.data.worlds.new(name)
    w.use_nodes = True
    N, L = w.node_tree.nodes, w.node_tree.links
    bg = N["Background"]
    sky = N.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_disc = False
    sky.sun_elevation = math.radians(SUN_ELEVATION)
    sky.sun_rotation = math.radians(SUN_AZIMUTH)
    sky.altitude = 250.0  # Pittsburgh is about 250-370 m up
    sky.air_density = 1.0
    sky.aerosol_density = 1.6  # a little hazy, like a river-valley city
    hs = N.new("ShaderNodeHueSaturation")
    hs.inputs["Saturation"].default_value = 0.75
    L.new(sky.outputs[0], hs.inputs["Color"])
    L.new(hs.outputs[0], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = strength
    return w


def render_pano(sc, w, path, width):
    sc.world = w
    cd = bpy.data.cameras.new("pano")
    cd.type = "PANO"
    cd.panorama_type = "EQUIRECTANGULAR"
    cam = bpy.data.objects.new("pano", cd)
    cam.rotation_euler = (math.radians(90), 0, 0)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = width, width // 2
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.cycles.samples = 16
    sc.cycles.use_denoising = False
    sc.view_settings.view_transform = "Standard"
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.filepath = path
    hidden = [o for o in sc.objects if o is not cam]
    for o in hidden:
        o.hide_render = True
    bpy.ops.render.render(write_still=True)
    for o in hidden:
        o.hide_render = False
    img = bpy.data.images.load(path)
    px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    bpy.data.objects.remove(cam)
    return px.reshape(width // 2, width, 4)[::-1, :, :3]  # top row first


def make_sky(sc, out: Path, width: int):
    """The equirect sky for the web: laid out the way three.js reads an equirect map (top row = zenith,
    u = atan2(z, x) / 2pi + 0.5 in three.js axes), lower half a plain ground colour, scaled so that
    a three.js DirectionalLight of SUN_ENERGY plus this map gives the Cycles sun/sky ratio."""
    tmp = Path(tempfile.gettempdir())
    # 1) a probe: the world colour is the view direction, so every pixel tells its own direction
    probe = bpy.data.worlds.new("probe")
    probe.use_nodes = True
    N, L = probe.node_tree.nodes, probe.node_tree.links
    tc = N.new("ShaderNodeTexCoord")
    vm = N.new("ShaderNodeVectorMath")
    vm.operation = "MULTIPLY_ADD"
    vm.inputs[1].default_value = (0.5, 0.5, 0.5)
    vm.inputs[2].default_value = (0.5, 0.5, 0.5)
    L.new(tc.outputs["Generated"], vm.inputs[0])
    L.new(vm.outputs[0], N["Background"].inputs["Color"])
    sc.cycles.filter_width = 0.01
    dirs = render_pano(sc, probe, str(tmp / "kit_probe.exr"), width) * 2 - 1  # Blender world directions
    sc.cycles.filter_width = 1.5
    sky = render_pano(sc, sky_world(1.0), str(tmp / "kit_sky.exr"), width)
    # 2) resample into three.js layout: for each target pixel, find the Blender direction it wants
    h = width // 2
    uu = (np.arange(width) + 0.5) / width
    vv = 1 - (np.arange(h) + 0.5) / h  # top row = v near 1 = up
    U, V = np.meshgrid(uu, vv)
    phi = (U - 0.5) * 2 * np.pi
    lat = (V - 0.5) * np.pi
    x3, y3, z3 = np.cos(lat) * np.cos(phi), np.sin(lat), np.cos(lat) * np.sin(phi)
    bx, by, bz = x3, -z3, y3  # three.js -> Blender (glTF exporter: Blender y = -three z)
    # source pixel of each Blender direction, from the probe: fit column = a * azimuth + b, row = c * lat + d
    pa = np.arctan2(dirs[..., 1], dirs[..., 0])
    pl = np.arcsin(np.clip(dirs[..., 2], -1, 1))
    cols = np.arange(width)[None, :].repeat(h, 0) + 0.5
    rows = np.arange(h)[:, None].repeat(width, 1) + 0.5
    mid = slice(h // 2 - 2, h // 2 + 2)
    unwrapped = np.unwrap(pa[mid].mean(0))
    a, b = np.polyfit(cols[0], unwrapped, 1)  # azimuth = a * col + b
    c, d = np.polyfit(rows[:, 0], pl[:, width // 3], 1)  # latitude = c * row + d
    want_az = np.arctan2(by, bx)
    want_lat = np.arcsin(np.clip(bz, -1, 1))
    src_c = ((want_az - b) / a) % (2 * np.pi / abs(a))
    src_r = np.clip((want_lat - d) / c, 0, h - 1)
    c0 = np.floor(src_c - 0.5).astype(int) % width
    c1 = (c0 + 1) % width
    fc = (src_c - 0.5 - np.floor(src_c - 0.5))[..., None]
    r0 = np.clip(np.floor(src_r - 0.5).astype(int), 0, h - 1)
    r1 = np.clip(r0 + 1, 0, h - 1)
    fr = np.clip(src_r - 0.5 - np.floor(src_r - 0.5), 0, 1)[..., None]
    top = sky[r0, c0] * (1 - fc) + sky[r0, c1] * fc
    bot = sky[r1, c0] * (1 - fc) + sky[r1, c1] * fc
    env = top * (1 - fr) + bot * fr
    # 3) strength: sky light on the ground = sun light on the ground / SUN_OVER_SKY (measured on the map)
    dA = (2 * np.pi / width) * (np.pi / h) * np.cos(lat)
    up = y3 > 0
    lum = env @ np.array([0.2126, 0.7152, 0.0722])
    e_sky = float(np.sum(lum * np.clip(y3, 0, None) * dA * up))
    e_sun = SUN_ENERGY * math.sin(math.radians(SUN_ELEVATION))
    strength = (e_sun / SUN_OVER_SKY) / max(e_sky, 1e-9)
    env *= strength
    # 4) ground below the horizon: a dull grey-green lit by sun and sky, blended over 3 degrees
    ground_rad = np.array(hexlin("#6e6b5c")) * 0.35 * (e_sun + e_sun / SUN_OVER_SKY) / math.pi
    t = smoothstep(0.0, math.radians(3), -lat)[..., None]
    env = env * (1 - t) + ground_rad[None, None, :] * t
    write_hdr(out / "sky_env.hdr", env.astype(np.float32))
    # where did the sun glow land? (brightest sky pixel)
    lum2 = env @ np.array([0.2126, 0.7152, 0.0722])
    lo = h // 16  # skip the bright haze band at the horizon
    band = lum2[lo : h // 2 - lo]
    r, cc = np.unravel_index(np.argmax(band), band.shape)
    r += lo
    print(
        f"sky strength {strength:.4f}; brightest sky pixel col {cc} row {r} (expected near col "
        f"{int(0.875 * width)}, row {int((0.5 - math.radians(SUN_ELEVATION) / math.pi) * h)})"
    )
    return strength, (int(cc), int(r))


def write_hdr(path: Path, img):
    """Radiance .hdr with run-length encoded scanlines (top row first)."""
    h, w, _ = img.shape
    m = img.max(-1)
    e = np.zeros_like(m, dtype=np.int32)
    mant, e = np.frexp(m)
    scale = np.where(m > 1e-32, mant * 256.0 / np.maximum(m, 1e-32), 0)
    rgbe = np.zeros((h, w, 4), np.uint8)
    rgbe[..., :3] = np.clip(img * scale[..., None], 0, 255).astype(np.uint8)
    rgbe[..., 3] = np.where(m > 1e-32, e + 128, 0).astype(np.uint8)
    with open(path, "wb") as f:
        f.write(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n")
        f.write(f"-Y {h} +X {w}\n".encode())
        for y in range(h):
            f.write(bytes([2, 2, w >> 8, w & 255]))
            for ch in range(4):
                f.write(rle(rgbe[y, :, ch]))


def rle(row):
    out = bytearray()
    i, n = 0, len(row)
    while i < n:
        j = i
        while j < n and j - i < 127 and row[j] == row[i]:
            j += 1
        if j - i >= 4:
            out += bytes([128 + j - i, int(row[i])])
            i = j
            continue
        k = i
        while k < n and k - i < 128:
            if k + 3 < n and row[k] == row[k + 1] == row[k + 2] == row[k + 3]:
                break
            k += 1
        out += bytes([k - i]) + bytes(int(v) for v in row[i:k])
        i = k
    return bytes(out)


# ---------------------------------------------------------------- main
def gl(v):
    """Blender (x, y, z) -> glTF (x, z, -y)."""
    return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]


def main():
    a = args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    sc = reset()

    tex = {}
    for name, fn in (("siding", siding_fields), ("roof_seam", roof_fields), ("concrete", concrete_fields)):
        tex[name] = bake_set(name, fn(a.tex), a.tex, sc)
        print("baked", name)

    M = {
        "trim_paint": pbr("trim_paint", "#efe9dd", 0.48),
        "glass": pbr("glass", "#0b1013", 0.04),
        "door_paint": pbr("door_paint", "#2d3b40", 0.40),
        "metal_dark": pbr("metal_dark", "#2c2a27", 0.38, 1.0),
        "lamp_glass": pbr("lamp_glass", "#e9e3d3", 0.35, emission="#ffd9a3"),
        "concrete": pbr("concrete", tex=tex["concrete"]),
        "siding": pbr("siding", tex=tex["siding"]),
        "roof_seam": pbr("roof_seam", rough=0.45, metal=0.2, tex=tex["roof_seam"]),
    }

    parts = [
        window(sc, M),
        door(sc, M),
        door_light(sc, M),
        stoop(sc, M),
        fascia(sc, M),
        gutter(sc, M),
        swatch(sc, "swatch_siding", M["siding"], TILE["siding"]),
        swatch(sc, "swatch_roof", M["roof_seam"], TILE["roof_seam"]),
        swatch(sc, "swatch_concrete", M["concrete"], TILE["concrete"]),
    ]
    tris = 0
    for ob in parts:
        tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
    print("triangles in kit:", tris)
    # every part is an empty named after it with the mesh as its child (<name>_mesh): meshopt packing puts
    # its quantization scale on the mesh node, so the parent's transform stays free for placing the part.
    for ob in parts:
        name = ob.name
        ob.name = name + "_mesh"
        ob.data.name = ob.name
        holder = bpy.data.objects.new(name, None)
        sc.collection.objects.link(holder)
        ob.parent = holder

    raw = Path(a.work) / "cottage_kit_raw.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(raw),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_image_format="WEBP",
        export_image_quality=a.quality,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_extras=False,
        export_tangents=False,
        export_texcoords=True,
        export_normals=True,
    )

    sky = None
    if not a.no_sky:
        strength, px = make_sky(sc, out, a.sky_w)
        sky = {"strength_applied": round(strength, 5), "sun_glow_pixel": px}

    el, az = math.radians(SUN_ELEVATION), math.radians(SUN_AZIMUTH)
    sun_dir = [math.sin(az) * math.cos(el), math.sin(el), -math.cos(az) * math.cos(el)]  # three.js, toward the sun

    def bbox(ob):
        vs = np.array([v.co[:] for v in ob.data.vertices])
        lo, hi = vs.min(0), vs.max(0)
        g0, g1 = gl(lo), gl(hi)
        return {
            "min": [min(p, q) for p, q in zip(g0, g1, strict=False)],
            "max": [max(p, q) for p, q in zip(g0, g1, strict=False)],
        }

    info = {
        "file": "cottage_kit.glb",
        "units": "metres",
        "axes": "glTF: +Y up, north = -Z, east = +X. Every wall part faces out of the wall along +Z; "
        "the wall plane is z = 0 in the part's own frame. Each part is a node at the file origin "
        "(identity transform) named after the part, holding one child mesh '<name>_mesh'; clone the "
        "parent and set its position/rotation/scale, never the child's (it carries the meshopt "
        "dequantization transform).",
        "parts": {
            "window_1x1": {
                "anchor": "bottom centre of the 0.90 x 1.20 m opening, on the wall plane",
                "opening_m": [WINDOW_W, WINDOW_H],
                "use": "rotate so +Z points out of the wall, put the anchor on the wall face at sill height "
                "(about 0.85-0.95 m above the floor). Sits in front of the wall, no hole needed.",
                "materials": ["trim_paint", "glass"],
            },
            "door": {
                "anchor": "bottom centre of the 0.95 x 2.10 m opening (threshold), on the wall plane",
                "opening_m": [DOOR_W, DOOR_H],
                "use": "anchor at floor level on the wall face; handle on the +X side",
                "materials": ["trim_paint", "door_paint", "glass", "metal_dark"],
            },
            "door_light": {
                "anchor": "centre of the back plate, on the wall plane",
                "use": "beside the door on the handle (+X) side: anchor 0.78 m from the door centre, 1.85 m above "
                "the floor. Above the door only if the wall is 2.9 m or taller (anchor at 2.45 m).",
                "materials": ["metal_dark", "lamp_glass"],
                "night": "lamp_glass emissive colour #ffd9a3 is set; raise emissiveIntensity to light it",
            },
            "stoop": {
                "anchor": "top of the landing where it meets the wall, centred",
                "landing_top_above_ground_m": 3 * RISER,
                "risers_m": RISER,
                "treads_m": 0.28,
                "landing_depth_m": 1.0,
                "width_m": STOOP_W,
                "use": "anchor at floor height on the door wall, centred on the door. Concrete runs down to "
                "0.90 m below the anchor so it can sink into sloped ground; whatever is below grade hides.",
                "materials": ["concrete"],
            },
            "fascia_profile": {
                "anchor": "top back edge at the start of the run",
                "section_m": {"height": 0.20, "thickness": 0.025},
                "length_m": 1.0,
                "use": "runs along +X from 0 to 1 m: scale X by the eave length, place the anchor at the "
                "roof edge (top of the board flush with the roof underside at the eave line). Only "
                "the long edges are bevelled, so stretching is safe.",
                "materials": ["trim_paint"],
            },
            "gutter_profile": {
                "anchor": "top back edge at the start of the run (the back of the gutter touches the fascia face here)",
                "section_m": {"width": 0.13, "depth": 0.10, "top_below_anchor": 0.035, "sheet": 0.0025},
                "length_m": 1.0,
                "use": "scale X by the eave length; put the anchor on the fascia front face at its top "
                "(fascia anchor + (0, 0, +0.025) in fascia space).",
                "materials": ["trim_paint"],
            },
            "swatch_siding": {"use": "material holder for 'siding'", "tile_m": TILE["siding"]},
            "swatch_roof": {"use": "material holder for 'roof_seam'", "tile_m": TILE["roof_seam"]},
            "swatch_concrete": {"use": "material holder for 'concrete'", "tile_m": TILE["concrete"]},
        },
        "materials": {
            "siding": {
                "tile_m": TILE["siding"],
                "uv": "u = metres along the wall / 1.2, v = metres up / 1.2",
                "look": "board-and-batten, warm white #ece6da, batten every 0.40 m, 6.5 cm wide, 1.9 cm proud",
                "maps": ["baseColor", "normal", "metallicRoughness"],
            },
            "roof_seam": {
                "tile_m": TILE["roof_seam"],
                "uv": "u = metres along the eave / 0.9, v = metres down the slope / 0.9 (seams run along v)",
                "look": "charcoal #3a3d40 standing seam, seam every 0.45 m, 3.8 cm tall",
                "metallic": 0.2,
                "maps": ["baseColor", "normal", "metallicRoughness"],
            },
            "concrete": {
                "tile_m": TILE["concrete"],
                "uv": "box projection, metres / 2.0",
                "look": "light concrete #b9b5ac",
                "maps": ["baseColor", "normal", "metallicRoughness"],
            },
            "trim_paint": {"color": "#efe9dd", "roughness": 0.48},
            "glass": {
                "color": "#0b1013",
                "roughness": 0.04,
                "note": "opaque dark glass; reads as glass through its reflection, keep envMap on",
            },
            "door_paint": {"color": "#2d3b40", "roughness": 0.40},
            "metal_dark": {"color": "#2c2a27", "roughness": 0.38, "metallic": 1.0},
            "lamp_glass": {"color": "#e9e3d3", "roughness": 0.35, "emissive": "#ffd9a3"},
        },
        "textures": {
            "size_px": a.tex,
            "format": "WebP, embedded in the GLB",
            "seamless": True,
            "normal_convention": "OpenGL (+Y), tangent space, as glTF expects",
        },
        "sun": {
            "azimuth_deg": SUN_AZIMUTH,
            "elevation_deg": SUN_ELEVATION,
            "direction_to_sun_threejs": [round(v, 4) for v in sun_dir],
            "cycles_sun_strength": SUN_ENERGY,
            "sun_over_sky_on_ground": SUN_OVER_SKY,
            "threejs": "DirectionalLight from direction_to_sun, intensity = cycles_sun_strength with "
            "physically correct lights; scene.environment = sky_env.hdr at intensity 1; "
            "tone mapping NeutralToneMapping (Khronos PBR Neutral, same as the Cycles stills).",
        },
        "sky_env": {
            "file": "sky_env.hdr",
            "size_px": [a.sky_w, a.sky_w // 2],
            "layout": "equirect as three.js samples it: top row = zenith, u = atan2(z, x)/2pi + 0.5; "
            "Nishita multiple-scattering sky, sun disc off, ground grey below the horizon",
            **(sky or {}),
        },
    }
    for ob in parts:
        info["parts"][ob.parent.name]["bbox_m"] = bbox(ob)
    (out / "cottage_kit.json").write_text(json.dumps(info, indent=2))
    print("wrote", raw, out / "cottage_kit.json")


if __name__ == "__main__":
    main()
