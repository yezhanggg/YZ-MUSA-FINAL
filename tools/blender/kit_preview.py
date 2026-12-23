"""Kit preview: a check picture of the cottage kit, rendered the way the stills will be.

It loads the packed kit (cottage_kit.glb) exactly as the web will, builds a small 5 m x 4 m test cottage
around it (concrete plinth, siding walls, standing-seam gable roof, fascia and gutter along the eave,
door with stoop and lantern, two windows), puts it on a lawn under the same afternoon sky as
sky_env.hdr, and renders it in Cycles on the GPU (Metal): 64 samples, denoised (OIDN), Khronos PBR
Neutral view transform, 1600 x 1000. A second, closer picture of the door and window is written next
to it (kit_preview_detail.png).

  Blender -b --factory-startup -P tools/blender/kit_preview.py -- \
      --kit /abs/app/public/render --out /abs/test-results/render-compare/kit_preview.png

Takes about a minute on an M3 Pro.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cottage_kit as K  # noqa: E402  (same sky, sun and colour helpers as the kit)

W0, W1, D0, D1 = -2.5, 2.5, -2.0, 2.0  # walls (Blender: x east, y north)
FLOOR = 3 * K.RISER  # plinth top = stoop landing
WALL_H = 2.70
PITCH = math.radians(35)
EAVE_OH, RAKE_OH, ROOF_T = 0.35, 0.25, 0.12


def args():
    p = argparse.ArgumentParser()
    p.add_argument("--kit", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--samples", type=int, default=64)
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return p.parse_args(argv)


def mesh_obj(name, verts, faces, mats, uvs=None, mat_idx=None, smooth=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for m in mats:
        me.materials.append(m)
    if uvs:
        uv = me.uv_layers.new(name="UVMap")
        for p in me.polygons:
            for li in p.loop_indices:
                uv.data[li].uv = uvs(Vector(me.vertices[me.loops[li].vertex_index].co), p.normal)
    if mat_idx:
        for p, i in zip(me.polygons, mat_idx, strict=False):
            p.material_index = i
    for p in me.polygons:
        p.use_smooth = smooth
    me.validate()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def box(name, x0, x1, y0, y1, z0, z1, mats, uvs=None):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return mesh_obj(name, v, f, mats, uvs)


def wall_uv(tile):
    def f(co, n):
        if abs(n.z) > 0.7:
            return (co.x / tile, co.y / tile)
        along = co.x if abs(n.y) > abs(n.x) else co.y
        return (along / tile, co.z / tile)

    return f


def place(src, name, loc, rot_deg=0.0, scale=(1, 1, 1)):
    """Copy a kit part to an anchor: the part's out-of-wall direction (-Y) is turned by rot_deg about Z."""
    P = Matrix.Translation(loc) @ Matrix.Rotation(math.radians(rot_deg), 4, "Z") @ Matrix.Diagonal((*scale, 1))
    for ch in src.children:
        ob = ch.copy()
        ob.parent = None
        ob.name = name
        ob.matrix_world = P @ ch.matrix_world
        ob.hide_render = ob.hide_viewport = False
        bpy.context.scene.collection.objects.link(ob)


def lawn_material():
    m = bpy.data.materials.new("lawn")
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N["Principled BSDF"]
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 0.6
    nz.inputs["Detail"].default_value = 10
    nz.inputs["Roughness"].default_value = 0.65
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    ramp = N.new("ShaderNodeValToRGB")
    els = ramp.color_ramp.elements
    els[0].position, els[1].position = 0.3, 0.6
    els[0].color = (*K.hexlin("#4f5e36"), 1)
    els[1].color = (*K.hexlin("#6f7a48"), 1)
    els.new(0.75).color = (*K.hexlin("#857d5c"), 1)  # dry, browner patches
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.95
    fine = N.new("ShaderNodeTexNoise")
    fine.inputs["Scale"].default_value = 120
    L.new(tc.outputs["Object"], fine.inputs["Vector"])
    bump = N.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.02
    L.new(fine.outputs["Fac"], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def roof(mats):
    """Two standing-seam slopes, ridge along x. Top faces get roof UVs (u along the eave, v down the slope)."""
    roof_m, trim_m = mats
    rise = (D1 - D0) / 2 * math.tan(PITCH)
    eave_z = FLOOR + WALL_H
    ridge_z = eave_z + rise
    xs = (W0 - RAKE_OH, W1 + RAKE_OH)
    dz = ROOF_T / math.cos(PITCH)
    verts, faces, idx = [], [], []
    for side in (-1, 1):
        ye = (D0 - EAVE_OH) if side < 0 else (D1 + EAVE_OH)
        ze = eave_z - EAVE_OH * math.tan(PITCH)
        b = len(verts)
        for x in xs:
            verts += [(x, ye, ze + dz), (x, 0.0, ridge_z + dz), (x, 0.0, ridge_z), (x, ye, ze)]
        q = [(0, 4, 5, 1), (3, 2, 6, 7), (0, 3, 7, 4), (0, 1, 2, 3), (4, 7, 6, 5)]  # top, under, eave, ends
        for k, f in enumerate(q):
            f = tuple(b + i for i in f)
            faces.append(f if side < 0 else tuple(reversed(f)))
            idx.append(0 if k == 0 else 1)
    slope_len = (D1 + EAVE_OH) / math.cos(PITCH)

    def uvs(co, n):
        if n.z > 0.3:
            s = (abs(co.y) / (D1 + EAVE_OH)) * slope_len  # 0 at the ridge, slope_len at the eave
            return (co.x / K.TILE["roof_seam"], s / K.TILE["roof_seam"])
        return (co.x, co.y)

    ob = mesh_obj("roof", verts, faces, [roof_m, trim_m], uvs, idx)
    return ob, ze + dz, ze


def main():
    a = args()
    kit = Path(a.kit)
    sc = K.reset()
    bpy.ops.import_scene.gltf(filepath=str(kit / "cottage_kit.glb"))
    info = json.loads((kit / "cottage_kit.json").read_text())
    parts = {n: bpy.data.objects[n] for n in info["parts"]}
    for p in parts.values():
        for ch in p.children:
            ch.hide_render = True
            ch.hide_viewport = True
    mat = {m.name: m for m in bpy.data.materials}

    # cottage shell
    box(
        "plinth",
        W0 - 0.02,
        W1 + 0.02,
        D0 - 0.02,
        D1 + 0.02,
        -0.4,
        FLOOR,
        [mat["concrete"]],
        wall_uv(K.TILE["concrete"]),
    )
    walls = box("walls", W0, W1, D0, D1, FLOOR, FLOOR + WALL_H, [mat["siding"]], wall_uv(K.TILE["siding"]))
    _ = walls
    rise = (D1 - D0) / 2 * math.tan(PITCH)
    ez = FLOOR + WALL_H
    for x, rev in ((W0, True), (W1, False)):  # gable triangles
        f = [(0, 1, 2)] if not rev else [(2, 1, 0)]
        mesh_obj(
            "gable", [(x, D0, ez), (x, D1, ez), (x, 0.0, ez + rise)], f, [mat["siding"]], wall_uv(K.TILE["siding"])
        )
    rf, top_eave, under_eave = roof([mat["roof_seam"], mat["trim_paint"]])
    _ = rf

    # kit parts on the south (front, -y) wall, one window on the east wall
    place(parts["door"], "door", (-0.9, D0, FLOOR))
    place(parts["stoop"], "stoop", (-0.9, D0, FLOOR))
    place(parts["door_light"], "door_light", (-0.9 + 0.78, D0, FLOOR + 1.85))
    place(parts["window_1x1"], "window_s", (1.2, D0, FLOOR + 0.9))
    place(parts["window_1x1"], "window_e", (W1, 0.0, FLOOR + 0.9), rot_deg=90)
    eave_len = (W1 - W0) + 2 * RAKE_OH
    ye = D0 - EAVE_OH
    place(parts["fascia_profile"], "fascia", (W0 - RAKE_OH, ye, top_eave), scale=(eave_len, 1, 1))
    place(parts["gutter_profile"], "gutter", (W0 - RAKE_OH, ye - 0.025, top_eave), scale=(eave_len, 1, 1))

    # ground: lawn and a concrete walk to the stoop
    mesh_obj(
        "lawn", [(-400, -400, 0), (400, -400, 0), (400, 400, 0), (-400, 400, 0)], [(0, 1, 2, 3)], [lawn_material()]
    )
    box("walk", -1.45, -0.35, -12.0, D0 - 1.56, -0.05, 0.02, [mat["concrete"]], wall_uv(K.TILE["concrete"]))

    # light: the kit's sky, sun from the south-west
    strength = info["sky_env"].get("strength_applied", 0.05)
    sc.world = K.sky_world(strength)
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = K.SUN_ENERGY
    sun.angle = math.radians(1.2)
    sun.color = (1.0, 0.97, 0.92)
    so = bpy.data.objects.new("sun", sun)
    az, el = math.radians(K.SUN_AZIMUTH), math.radians(K.SUN_ELEVATION)
    d = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
    so.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(so)

    # render
    c = sc.cycles
    c.samples = a.samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.01
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.denoising_prefilter = "ACCURATE"
    c.max_bounces = 8
    c.glossy_bounces = 4
    c.sample_clamp_indirect = 6.0
    sc.render.resolution_x, sc.render.resolution_y = 1600, 1000
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"

    cd = bpy.data.cameras.new("cam")
    cd.lens = 32
    cam = bpy.data.objects.new("cam", cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    shots = [
        (out, (6.8, -9.6, 1.7), (-0.2, 0.0, 2.0), 32),
        (out.with_name(out.stem + "_detail.png"), (1.3, -5.2, 1.6), (-0.2, D0, 1.75), 40),
    ]
    for path, eye, look, lens in shots:
        cd.lens = lens
        cam.location = eye
        cam.rotation_euler = (Vector(look) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
        print("wrote", path)


if __name__ == "__main__":
    main()
