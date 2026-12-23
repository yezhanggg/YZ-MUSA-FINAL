"""Photoreal Cycles renders of a Design Studio design (an architect's visualisation set).

    Blender -b -P tools/blender/render_design.py -- --glb x.glb --out ~/musa-drive/renders/designs/<name>/
    options: --doc x.json (override the doc in the GLB)  --shots dollhouse,living,bedroom,bath,exterior
             --res 2400 1600  --samples 192  --quick (1200 x 800, 96 samples)  --lens 24  --eye 1.5

The GLB comes from the Studio's "Download for render" button or tools/blender/export_design.mjs; it carries the doc,
room polygons, openings and per-material facts in scenes[0].extras.render (see app/src/tool/design/render/exportGlb.ts).

Shots
- dollhouse: the 3D view's own cut-away (low front and interior walls, full back walls, roof off), orthographic
  axonometric from the front-left, golden-hour sun from the front-right, interior lamps on.
- living / bedroom / bath: eye level (1.5 m), 24 mm, two-point perspective (level camera, vertical lines straight),
  placed from the room's polygon: the corner/wall spot that sees the most room and the most window. Daylight: sun
  through the windows (window portals for the sky) + warm lamps (2700 K) at every catalog light + ceiling downlights.
- exterior: three-quarter view from the street (front-left), late-afternoon sun, eye height, verticals straight.
- a studio (no bedroom) gets 'lounge' instead of 'bedroom': the reverse angle of its main room.
Landscape: lawn + grass tufts (geometry nodes), foundation shrubs, leafy procedural trees near the house and in a
ring 38-62 m out (hidden per shot when they block the view or shade the house), a far tree line.

Materials are upgraded from their Part slot: thin-wall glass that lets shadows through, emissive lamp shades that
pass their bulb's light, fabric sheen, satin floor coat, glazed ceramics, stone with a light coat; textures are
mapped by the same metric box projection the web view uses. Cycles on Metal, adaptive sampling, OIDN, Khronos PBR
Neutral, auto exposure from a small preview. Writes <shot>.png (master) and <shot>.webp per shot + render.json.
"""

import bpy
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path

from mathutils import Matrix, Vector
from bpy_extras.object_utils import world_to_camera_view

ALL_SHOTS = ["dollhouse", "living", "bedroom", "bath", "exterior"]


# ------------------------------------------------------------------ args + GLB facts
def args():
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []

    def opt(k, d=None, n=1):
        if f"--{k}" not in a:
            return d
        i = a.index(f"--{k}")
        return a[i + 1] if n == 1 else a[i + 1 : i + 1 + n]

    quick = "--quick" in a
    res = opt("res", None, 2)
    o = {
        "glb": os.path.expanduser(opt("glb")),
        "doc": opt("doc"),
        "out": os.path.expanduser(opt("out", "~/musa-drive/renders/designs/design/")),
        "shots": (opt("shots") or ",".join(ALL_SHOTS)).split(","),
        "res": tuple(int(x) for x in res) if res else ((1200, 800) if quick else (2400, 1600)),
        "samples": int(opt("samples", 96 if quick else 192)),
        "lens": float(opt("lens", 24)),
        "eye": float(opt("eye", 1.5)),
        "quick": quick,
        "noweb": "--no-web" in a,
    }
    if not o["glb"] or not os.path.exists(o["glb"]):
        raise SystemExit(f"--glb missing or not found: {o['glb']}")
    return o


def glb_extras(path):
    with open(path, "rb") as f:
        head = f.read(20)
        n = struct.unpack("<I", head[12:16])[0]
        j = json.loads(f.read(n))
    return (j.get("scenes") or [{}])[0].get("extras", {}).get("render", {})


# ------------------------------------------------------------------ scene setup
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


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=path, import_shading="NORMALS")
    obs = list(bpy.context.scene.objects)
    return obs


def tag_of(ob):
    t = ob.get("tag")
    if t is None and ob.data is not None and hasattr(ob.data, "get"):
        t = ob.data.get("tag")
    if t is None:
        return {}
    try:
        return t.to_dict()
    except AttributeError:
        return dict(t) if isinstance(t, dict) else {}


def ancestors(ob):
    p = ob.parent
    while p:
        yield p
        p = p.parent


def group_of(ob):
    """'full' or 'cutaway' (which copy of the building the object belongs to)."""
    for p in ancestors(ob):
        n = p.name.split(".")[0]
        if n in ("full", "cutaway"):
            return n
    return "full"


def under(ob, name):
    return any(p.name.split(".")[0] == name for p in ancestors(ob))


def world_box(obs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for ob in obs:
        if ob.type != "MESH":
            continue
        for c in ob.bound_box:
            w = ob.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def P(x, y, z=0.0):
    """Plan metres (x right, y down) + height -> Blender world."""
    return Vector((x, -y, z))


def kelvin_rgb(k):
    """Blackbody colour (approximate, linear-ish, normalised)."""
    t = k / 100.0
    r = 255 if t <= 66 else 329.698727446 * ((t - 60) ** -0.1332047592)
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * ((t - 60) ** -0.0755148492)
    b = 255 if t >= 66 else (0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    c = [max(0, min(255, v)) / 255.0 for v in (r, g, b)]
    return tuple((v**2.2) for v in c)


# ------------------------------------------------------------------ materials
def box_uv_group():
    """The web view's metric box projection (style/materials.ts boxMap) in world space: the dominant axis of the
    true normal picks the plane. Output UV = plane coords x Scale + Offset."""
    if "BoxUV" in bpy.data.node_groups:
        return bpy.data.node_groups["BoxUV"]
    g = bpy.data.node_groups.new("BoxUV", "ShaderNodeTree")
    g.interface.new_socket("Scale", in_out="INPUT", socket_type="NodeSocketVector")
    g.interface.new_socket("Offset", in_out="INPUT", socket_type="NodeSocketVector")
    g.interface.new_socket("UV", in_out="OUTPUT", socket_type="NodeSocketVector")
    N, L = g.nodes, g.links
    gi = N.new("NodeGroupInput")
    go = N.new("NodeGroupOutput")
    geo = N.new("ShaderNodeNewGeometry")
    sp = N.new("ShaderNodeSeparateXYZ")
    L.new(geo.outputs["Position"], sp.inputs[0])
    an = N.new("ShaderNodeVectorMath")
    an.operation = "ABSOLUTE"
    L.new(geo.outputs["True Normal"], an.inputs[0])
    sn = N.new("ShaderNodeSeparateXYZ")
    L.new(an.outputs[0], sn.inputs[0])

    def m(op, a, b=None):
        n = N.new("ShaderNodeMath")
        n.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        return n.outputs[0]

    ax, ay, az = sn.outputs[0], sn.outputs[1], sn.outputs[2]
    bx, by, bz = sp.outputs[0], sp.outputs[1], sp.outputs[2]
    zdom = m("GREATER_THAN", az, m("MAXIMUM", ax, ay))
    xdom = m("MULTIPLY", m("SUBTRACT", 1.0, zdom), m("GREATER_THAN", ax, ay))
    ydom = m("SUBTRACT", m("SUBTRACT", 1.0, zdom), xdom)
    nby = m("MULTIPLY", by, -1.0)
    # three y-dominant (Blender z): (x, -y); three x-dominant: (-y, z); three z-dominant (Blender y): (x, z)
    u = m("ADD", m("MULTIPLY", m("ADD", zdom, ydom), bx), m("MULTIPLY", xdom, nby))
    v = m("ADD", m("MULTIPLY", zdom, nby), m("MULTIPLY", m("ADD", xdom, ydom), bz))
    cb = N.new("ShaderNodeCombineXYZ")
    L.new(u, cb.inputs[0])
    L.new(v, cb.inputs[1])
    mul = N.new("ShaderNodeVectorMath")
    mul.operation = "MULTIPLY_ADD"
    L.new(cb.outputs[0], mul.inputs[0])
    L.new(gi.outputs["Scale"], mul.inputs[1])
    L.new(gi.outputs["Offset"], mul.inputs[2])
    L.new(mul.outputs[0], go.inputs["UV"])
    return g


def principled(mat):
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def feeds(node, target_type, depth=4):
    """Does node's output reach a node of target_type (through a few links)?"""
    if depth == 0:
        return False
    for out in node.outputs:
        for lk in out.links:
            if lk.to_node.type == target_type or feeds(lk.to_node, target_type, depth - 1):
                return True
    return False


def setin(node, name, v):
    s = node.inputs.get(name)
    if s is not None:
        try:
            s.default_value = v
        except (TypeError, ValueError):
            pass


def shadow_pass(mat, bsdf_out, amount=1.0):
    """Shadow rays pass through (window glass, lamp shades): Mix(shader, Transparent, IsShadowRay * amount)."""
    N, L = mat.node_tree.nodes, mat.node_tree.links
    out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
    lp = N.new("ShaderNodeLightPath")
    tr = N.new("ShaderNodeBsdfTransparent")
    mx = N.new("ShaderNodeMixShader")
    if amount < 1.0:
        mm = N.new("ShaderNodeMath")
        mm.operation = "MULTIPLY"
        L.new(lp.outputs["Is Shadow Ray"], mm.inputs[0])
        mm.inputs[1].default_value = amount
        L.new(mm.outputs[0], mx.inputs[0])
    else:
        L.new(lp.outputs["Is Shadow Ray"], mx.inputs[0])
    L.new(bsdf_out, mx.inputs[1])
    L.new(tr.outputs[0], mx.inputs[2])
    L.new(mx.outputs[0], out.inputs["Surface"])


def upgrade_material(mat, info):
    if not mat.use_nodes:
        return
    N, L = mat.node_tree.nodes, mat.node_tree.links
    b = principled(mat)
    if b is None:
        return
    part = info.get("part")
    kind = info.get("kind")
    # Box projection for textures the web maps by box (UVs in the GLB are not the ones the web uses).
    if info.get("boxScale") is not None:
        g = box_uv_group()
        bs = info["boxScale"]
        for n in list(N):
            if n.type != "TEX_IMAGE":
                continue
            is_normal = feeds(n, "NORMAL_MAP")
            rep = info.get("normalRepeat" if is_normal else "repeat") or info.get("repeat") or [1, 1]
            off = info.get("offset") or [0, 0]
            gn = N.new("ShaderNodeGroup")
            gn.node_tree = g
            gn.inputs["Scale"].default_value = (bs * rep[0], bs * rep[1], 1.0)
            gn.inputs["Offset"].default_value = (off[0], off[1], 0.0)
            for lk in list(n.inputs["Vector"].links):
                L.remove(lk)
            L.new(gn.outputs["UV"], n.inputs["Vector"])
            n.interpolation = "Cubic" if not is_normal else "Linear"
    # Bump from the colour map (web style patterns without a normal map).
    if info.get("bump"):
        col_tex = next((n for n in N if n.type == "TEX_IMAGE" and not feeds(n, "NORMAL_MAP")), None)
        if col_tex is not None:
            bump = N.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = min(0.6, 0.15 + info["bump"])
            bump.inputs["Distance"].default_value = 0.002
            L.new(col_tex.outputs["Color"], bump.inputs["Height"])
            nin = b.inputs["Normal"]
            if nin.links:
                L.new(nin.links[0].from_socket, bump.inputs["Normal"])
            L.new(bump.outputs["Normal"], nin)
    setin(b, "Alpha", 1.0)
    for lk in list(b.inputs["Alpha"].links):
        L.remove(lk)
    rough = b.inputs["Roughness"].default_value

    if part == "glass":
        setin(b, "Base Color", (0.97, 0.98, 0.975, 1))
        for lk in list(b.inputs["Base Color"].links):
            L.remove(lk)
        setin(b, "Roughness", 0.0)
        setin(b, "Transmission Weight", 1.0)
        setin(b, "IOR", 1.5)
        setin(b, "Thin Wall", True)
        setin(b, "Metallic", 0.0)
        shadow_pass(mat, b.outputs[0])
    elif part == "water":
        setin(b, "Roughness", 0.02)
        setin(b, "Transmission Weight", 1.0)
        setin(b, "IOR", 1.33)
        shadow_pass(mat, b.outputs[0], 0.8)
    elif part in ("light", "paper"):
        warm = kelvin_rgb(2700)
        setin(b, "Emission Color", (*warm, 1))
        for lk in list(b.inputs["Emission Color"].links):
            L.remove(lk)
        setin(b, "Emission Strength", 9.0 if part == "light" else 1.5)
        setin(b, "Base Color", (0.95, 0.92, 0.86, 1))
        setin(b, "Transmission Weight", 0.0)
        setin(b, "Subsurface Weight", 0.0)
        setin(b, "Roughness", 0.6)
        # the bulb's own light (a point lamp inside) gets through the shade
        shadow_pass(mat, b.outputs[0], 0.85 if part == "paper" else 1.0)
        mat["is_lamp"] = 1
    elif part in ("fabric", "mattress", "accent"):
        setin(b, "Sheen Weight", 0.6)
        setin(b, "Sheen Roughness", 0.45)
        setin(b, "Roughness", max(0.85, rough))
        setin(b, "Specular IOR Level", 0.3)
    elif part == "leather":
        setin(b, "Coat Weight", 0.15)
        setin(b, "Coat Roughness", 0.35)
    elif part == "ceramic":
        setin(b, "Roughness", 0.12)
        setin(b, "Coat Weight", 0.6)
        setin(b, "Coat Roughness", 0.03)
    elif part == "stone":
        setin(b, "Coat Weight", 0.35)
        setin(b, "Coat Roughness", 0.08)
    elif part == "plant":
        # Catalog plants are single-sided leaf cards (design/catalog/foliage.ts): no subsurface (a zero-thickness
        # card has no volume to scatter in), two-sided, and ~30 % translucent so back-lit leaves glow green.
        setin(b, "Subsurface Weight", 0.0)
        setin(b, "Sheen Weight", 0.15)
        setin(b, "Roughness", min(max(rough, 0.45), 0.6))
        setin(b, "Specular IOR Level", 0.4)
        mat.use_backface_culling = False
        try:
            mat.use_backface_culling_shadow = False
        except Exception:  # noqa: BLE001
            pass
        out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
        tr = N.new("ShaderNodeBsdfTranslucent")
        bc = b.inputs["Base Color"]
        if bc.links:
            L.new(bc.links[0].from_socket, tr.inputs["Color"])
        else:
            tr.inputs["Color"].default_value = bc.default_value
        mx = N.new("ShaderNodeMixShader")
        mx.inputs[0].default_value = 0.3
        L.new(b.outputs[0], mx.inputs[1])
        L.new(tr.outputs[0], mx.inputs[2])
        L.new(mx.outputs[0], out.inputs["Surface"])
    elif part == "wood" and kind == "item":
        setin(b, "Coat Weight", 0.15)
        setin(b, "Coat Roughness", 0.25)
    if kind == "floor":
        setin(b, "Coat Weight", 0.3)
        setin(b, "Coat Roughness", 0.18)
        setin(b, "Roughness", min(0.6, max(0.35, rough)))
    elif kind == "wall" and not info.get("exterior"):
        setin(b, "Roughness", max(0.8, rough))
        setin(b, "Specular IOR Level", 0.35)
    # Importer sets blend modes from glTF alpha: Cycles ignores them, but keep everything opaque.
    try:
        mat.surface_render_method = "DITHERED"
    except Exception:  # noqa: BLE001
        pass


def flat_material(name, color, rough=0.9, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = principled(m)
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (*emit[0], 1)
        b.inputs["Emission Strength"].default_value = emit[1]
    return m


def lawn_material(name="lawn", lift=1.0):
    """A mown lawn in world space (so the grass tufts and the ground under them share one pattern): a mid green
    with large dry/lush patches, mower-sized clumps and fine blade noise; no gloss."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = principled(m)
    geo = N.new("ShaderNodeNewGeometry")
    ob_info = N.new("ShaderNodeObjectInfo")
    # tufts: sample the pattern at the instance's location (all its blades one colour), ground: at the shading point
    pos = N.new("ShaderNodeMix")
    pos.data_type = "VECTOR"
    pos.inputs["Factor"].default_value = 1.0 if name != "lawn" else 0.0
    L.new(geo.outputs["Position"], pos.inputs["A"])
    L.new(ob_info.outputs["Location"], pos.inputs["B"])
    big = N.new("ShaderNodeTexNoise")
    big.inputs["Scale"].default_value = 0.045
    big.inputs["Detail"].default_value = 4
    L.new(pos.outputs["Result"], big.inputs["Vector"])
    mid = N.new("ShaderNodeTexNoise")
    mid.inputs["Scale"].default_value = 0.6
    mid.inputs["Detail"].default_value = 6
    L.new(pos.outputs["Result"], mid.inputs["Vector"])
    fine = N.new("ShaderNodeTexNoise")
    fine.inputs["Scale"].default_value = 260
    fine.inputs["Detail"].default_value = 2
    L.new(geo.outputs["Position"], fine.inputs["Vector"])
    ramp = N.new("ShaderNodeValToRGB")
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.30, (0.055 * lift, 0.085 * lift, 0.022 * lift, 1)
    e[1].position, e[1].color = 0.72, (0.16 * lift, 0.16 * lift, 0.065 * lift, 1)
    mid_e = e.new(0.5)
    mid_e.color = (0.085 * lift, 0.125 * lift, 0.035 * lift, 1)
    mix1 = N.new("ShaderNodeMath")
    mix1.operation = "MULTIPLY_ADD"
    L.new(big.outputs["Fac"], mix1.inputs[0])
    mix1.inputs[1].default_value = 0.65
    L.new(mid.outputs["Fac"], mix1.inputs[2])
    mix2 = N.new("ShaderNodeMath")
    mix2.operation = "MULTIPLY_ADD"
    L.new(fine.outputs["Fac"], mix2.inputs[0])
    mix2.inputs[1].default_value = 0.35
    L.new(mix1.outputs[0], mix2.inputs[2])
    sub = N.new("ShaderNodeMath")
    sub.operation = "MULTIPLY_ADD"
    L.new(mix2.outputs[0], sub.inputs[0])
    sub.inputs[1].default_value = 0.75
    sub.inputs[2].default_value = -0.33
    L.new(sub.outputs[0], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.92
    b.inputs["Specular IOR Level"].default_value = 0.05 if name == "lawn" else 0.25
    if name == "lawn":
        bump = N.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.7
        bump.inputs["Distance"].default_value = 0.01
        L.new(fine.outputs["Fac"], bump.inputs["Height"])
        L.new(bump.outputs["Normal"], b.inputs["Normal"])
    else:
        # blades: a little light through them (sun behind the grass glows)
        setin(b, "Transmission Weight", 0.0)
        setin(b, "Subsurface Weight", 0.0)
        tr = N.new("ShaderNodeBsdfTranslucent")
        L.new(ramp.outputs["Color"], tr.inputs["Color"])
        mx = N.new("ShaderNodeMixShader")
        mx.inputs[0].default_value = 0.25
        out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
        L.new(b.outputs[0], mx.inputs[1])
        L.new(tr.outputs[0], mx.inputs[2])
        L.new(mx.outputs[0], out.inputs["Surface"])
    return m


def paving_material():
    m = bpy.data.materials.new("paving")
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = principled(m)
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 6
    nz.inputs["Detail"].default_value = 8
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.2, 0.19, 0.175, 1)
    ramp.color_ramp.elements[1].color = (0.3, 0.29, 0.27, 1)
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.8
    return m


def new_mesh_obj(name, verts, faces, mat, coll):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    ob.data.materials.append(mat)
    coll.objects.link(ob)
    return ob


# ------------------------------------------------------------------ landscape: grass tufts, leafy trees, shrubs
def _rng(seed):
    import random

    return random.Random(seed)


def grass_tuft(mat, coll, seed=7, blades=16):
    """One tuft of mown grass (about 9 cm tall): curved, tapering blades fanned around the origin."""
    r = _rng(seed)
    verts, faces = [], []
    for _ in range(blades):
        a = r.uniform(0, 2 * math.pi)
        lean = r.uniform(0.15, 0.6)
        h = r.uniform(0.05, 0.11)
        w = r.uniform(0.0035, 0.006)
        ox, oy = r.gauss(0, 0.018), r.gauss(0, 0.018)
        dx, dy = math.cos(a), math.sin(a)
        px, py = -dy, dx
        k = len(verts)
        segs = 3
        for i in range(segs + 1):
            t = i / segs
            z = h * t
            off = lean * h * t * t
            ww = w * (1 - t * 0.92)
            cx, cy = ox + dx * off, oy + dy * off
            verts += [(cx - px * ww, cy - py * ww, z), (cx + px * ww, cy + py * ww, z)]
        for i in range(segs):
            faces.append((k + 2 * i, k + 2 * i + 1, k + 2 * i + 3, k + 2 * i + 2))
    ob = new_mesh_obj("grass_tuft", verts, faces, mat, coll)
    ob.hide_render = True
    ob.hide_viewport = True
    return ob


def scatter(name, target, inst, density, seed, scale=(0.7, 1.3), coll=None):
    """Geometry-nodes scatter: instances of `inst` on the faces of `target`, random spin and size."""
    ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    N, L = ng.nodes, ng.links
    gi = N.new("NodeGroupInput")
    go = N.new("NodeGroupOutput")
    dist = N.new("GeometryNodeDistributePointsOnFaces")
    dist.inputs["Density"].default_value = density
    dist.inputs["Seed"].default_value = seed
    L.new(gi.outputs[0], dist.inputs["Mesh"])
    oi = N.new("GeometryNodeObjectInfo")
    oi.inputs["Object"].default_value = inst
    oi.inputs["As Instance"].default_value = True
    iop = N.new("GeometryNodeInstanceOnPoints")
    L.new(dist.outputs["Points"], iop.inputs["Points"])
    L.new(oi.outputs["Geometry"], iop.inputs["Instance"])
    rot = N.new("FunctionNodeRandomValue")
    rot.data_type = "FLOAT_VECTOR"
    rot.inputs["Min"].default_value = (0, 0, 0)
    rot.inputs["Max"].default_value = (0, 0, 2 * math.pi)
    rot.inputs["Seed"].default_value = seed + 1
    L.new(rot.outputs["Value"], iop.inputs["Rotation"])
    sz = N.new("FunctionNodeRandomValue")
    sz.data_type = "FLOAT"
    sz.inputs["Min"].default_value = scale[0]
    sz.inputs["Max"].default_value = scale[1]
    sz.inputs["Seed"].default_value = seed + 2
    L.new(sz.outputs["Value"], iop.inputs["Scale"])
    join = N.new("GeometryNodeJoinGeometry")
    L.new(iop.outputs["Instances"], join.inputs[0])
    L.new(gi.outputs[0], join.inputs[0])
    L.new(join.outputs[0], go.inputs[0])
    mod = target.modifiers.new(name, "NODES")
    mod.node_group = ng
    return mod


def foliage_material(name, dark, light, sub=0.25):
    """Leaves: per-leaf colour from the face's random value + object random, translucent to back light."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = principled(m)
    oi = N.new("ShaderNodeObjectInfo")
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 2.2
    geo = N.new("ShaderNodeNewGeometry")
    L.new(geo.outputs["Position"], nz.inputs["Vector"])
    mx = N.new("ShaderNodeMath")
    mx.operation = "MULTIPLY_ADD"
    L.new(oi.outputs["Random"], mx.inputs[0])
    mx.inputs[1].default_value = 0.35
    L.new(nz.outputs["Fac"], mx.inputs[2])
    ramp = N.new("ShaderNodeValToRGB")
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.35, (*dark, 1)
    e[1].position, e[1].color = 1.0, (*light, 1)
    L.new(mx.outputs[0], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.55
    b.inputs["Specular IOR Level"].default_value = 0.35
    tr = N.new("ShaderNodeBsdfTranslucent")
    L.new(ramp.outputs["Color"], tr.inputs["Color"])
    mix = N.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = sub
    out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
    L.new(b.outputs[0], mix.inputs[1])
    L.new(tr.outputs[0], mix.inputs[2])
    L.new(mix.outputs[0], out.inputs["Surface"])
    return m


def bark_material():
    m = flat_material("bark", (0.07, 0.06, 0.05), 0.9)
    N, L = m.node_tree.nodes, m.node_tree.links
    b = principled(m)
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 14
    nz.inputs["Detail"].default_value = 8
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    L.new(nz.outputs["Fac"], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def leaf_cloud(seed, centres, n_per, spread, leaf, mat, coll, name):
    """Leaf quads (rhombi, `leaf` metres long) scattered around crown centres [(x, y, z, r)], denser at the
    surface of each clump so the crown reads as a mass of leaves with depth, not confetti."""
    r = _rng(seed)
    verts, faces = [], []
    for cx, cy, cz, cr in centres:
        for _ in range(n_per):
            # direction + radius biased to the shell
            while True:
                v = Vector((r.uniform(-1, 1), r.uniform(-1, 1), r.uniform(-1, 1)))
                if 0.05 < v.length <= 1:
                    break
            v.normalize()
            rad = cr * (0.55 + 0.45 * r.random() ** 0.5) * spread
            c = Vector((cx, cy, cz)) + Vector((v.x * rad, v.y * rad, v.z * rad * 0.85))
            nrm = (v + Vector((r.gauss(0, 0.6), r.gauss(0, 0.6), r.gauss(0.3, 0.6)))).normalized()
            t1 = nrm.cross(Vector((0, 0, 1)) if abs(nrm.z) < 0.95 else Vector((1, 0, 0))).normalized()
            t2 = nrm.cross(t1).normalized()
            s = leaf * r.uniform(0.7, 1.25)
            k = len(verts)
            verts += [
                tuple(c - t1 * s * 0.5),
                tuple(c - t2 * s * 0.18),
                tuple(c + t1 * s * 0.5),
                tuple(c + t2 * s * 0.18),
            ]
            faces.append((k, k + 1, k + 2, k + 3))
    ob = new_mesh_obj(name, verts, faces, mat, coll)
    # per-face random colour: give each leaf its own polygon-level variation through the face index (Object Info
    # random is per object; the noise + random offsets in the material carry the rest)
    return ob


def tree_proto(seed, coll, bark, leafmat, height=9.0, crown=3.4, kind="round"):
    """A leafy deciduous tree, origin at the trunk base: tapered trunk + 4-6 limbs (tubes), and a crown of
    leaf clumps around the limb ends. Hidden prototype; place with linked copies."""
    r = _rng(seed)
    verts, faces = [], []

    def tube(p0, p1, r0, r1, n=8):
        k = len(verts)
        d = (p1 - p0).normalized()
        a = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))).normalized()
        bb = d.cross(a)
        for p, rr in ((p0, r0), (p1, r1)):
            for i in range(n):
                t = 2 * math.pi * i / n
                verts.append(tuple(p + (a * math.cos(t) + bb * math.sin(t)) * rr))
        for i in range(n):
            j = (i + 1) % n
            faces.append((k + i, k + j, k + n + j, k + n + i))

    trunk_top = Vector((r.gauss(0, 0.15), r.gauss(0, 0.15), height * r.uniform(0.32, 0.4)))
    tube(Vector((0, 0, -0.3)), Vector((0, 0, 0.4)), crown * 0.075, crown * 0.06)
    tube(Vector((0, 0, 0.4)), trunk_top, crown * 0.06, crown * 0.045)
    centre = Vector((0, 0, height - crown * (1.0 if kind == "round" else 1.25)))
    clumps = []
    nl = r.randint(4, 6)
    for i in range(nl):
        a = 2 * math.pi * i / nl + r.uniform(-0.4, 0.4)
        out = r.uniform(0.45, 0.8) * crown
        up = r.uniform(-0.3, 0.6) * crown
        tip = centre + Vector((math.cos(a) * out, math.sin(a) * out, up))
        tube(trunk_top, tip, crown * 0.04, crown * 0.012)
        clumps.append((tip.x, tip.y, tip.z, crown * r.uniform(0.42, 0.6)))
    clumps.append((centre.x, centre.y, centre.z + crown * 0.45, crown * 0.55))
    for _ in range(10):
        v = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0.2, 0.8))).normalized()
        p = centre + Vector((v.x * crown * 0.62, v.y * crown * 0.62, v.z * crown * 0.55))
        clumps.append((p.x, p.y, p.z, crown * r.uniform(0.3, 0.45)))
    wood = new_mesh_obj(f"tree{seed}_wood", verts, faces, bark, coll)
    for poly in wood.data.polygons:
        poly.use_smooth = True
    leaves = leaf_cloud(seed + 1, clumps, 2200, 1.0, 0.15, leafmat, coll, f"tree{seed}_leaves")
    # a dark inner mass so you never see straight through the crown
    inner = leaf_cloud(
        seed + 2, [(x, y, z, cr * 0.6) for (x, y, z, cr) in clumps], 700, 1.0, 0.26, leafmat, coll, f"tree{seed}_inner"
    )
    for o in (wood, leaves, inner):
        o.hide_render = True
        o.hide_viewport = True
    return [wood, leaves, inner]


def shrub_proto(seed, coll, leafmat, w=1.1, h=0.9):
    r = _rng(seed)
    clumps = []
    for _ in range(7):
        clumps.append(
            (r.uniform(-0.3, 0.3) * w, r.uniform(-0.3, 0.3) * w, h * r.uniform(0.35, 0.6), w * r.uniform(0.3, 0.42))
        )
    a = leaf_cloud(seed, clumps, 900, 1.0, 0.07, leafmat, coll, f"shrub{seed}")
    b = leaf_cloud(
        seed + 1, [(x, y, z, cr * 0.6) for (x, y, z, cr) in clumps], 120, 1.0, 0.2, leafmat, coll, f"shrub{seed}_inner"
    )
    for o in (a, b):
        o.hide_render = True
        o.hide_viewport = True
    return [a, b]


def place(proto, coll, loc, rot, scale, name):
    obs = []
    for src in proto:
        ob = bpy.data.objects.new(f"{name}:{src.name}", src.data)
        ob.location = loc
        ob.rotation_euler = (0, 0, rot)
        ob.scale = (scale, scale, scale)
        coll.objects.link(ob)
        obs.append(ob)
    return obs


# ------------------------------------------------------------------ geometry helpers (plan space)
def poly_area(poly):
    a = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]["x"], poly[i]["y"]
        x2, y2 = poly[(i + 1) % len(poly)]["x"], poly[(i + 1) % len(poly)]["y"]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2


def poly_centroid(poly):
    a = cx = cy = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]["x"], poly[i]["y"]
        x2, y2 = poly[(i + 1) % len(poly)]["x"], poly[(i + 1) % len(poly)]["y"]
        c = x1 * y2 - x2 * y1
        a += c
        cx += (x1 + x2) * c
        cy += (y1 + y2) * c
    if abs(a) < 1e-9:
        return (sum(p["x"] for p in poly) / len(poly), sum(p["y"] for p in poly) / len(poly))
    return (cx / (3 * a), cy / (3 * a))


def in_poly(x, y, poly):
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi, xj, yj = poly[i]["x"], poly[i]["y"], poly[j]["x"], poly[j]["y"]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def dist_to_edges(x, y, poly):
    best = 1e9
    for i in range(len(poly)):
        ax, ay = poly[i]["x"], poly[i]["y"]
        bx, by = poly[(i + 1) % len(poly)]["x"], poly[(i + 1) % len(poly)]["y"]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy or 1e-12
        t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / L2))
        best = min(best, math.hypot(x - ax - t * dx, y - ay - t * dy))
    return best


def item_rects(doc, level):
    """Plan rectangles (corners) of floor items on a level, for keeping cameras out of furniture."""
    out = []
    for it in doc.get("items", []):
        if it.get("level", 0) != level or it.get("elev", 0) > 1.2:
            continue
        w, d = it["size"]["w"], it["size"]["d"]
        r = it.get("rot", 0)
        c, s = math.cos(r), math.sin(r)
        pts = []
        for lx, ly in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)):
            pts.append({"x": it["pos"]["x"] + lx * c - ly * s, "y": it["pos"]["y"] + lx * s + ly * c})
        out.append((it, pts))
    return out


# ------------------------------------------------------------------ world, sun, lights
def sky_world(sc, sun_el, sun_az_deg, strength):
    w = bpy.data.worlds.new("sky")
    w.use_nodes = True
    N, L = w.node_tree.nodes, w.node_tree.links
    bg = N["Background"]
    sky = N.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_disc = False
    sky.sun_elevation = math.radians(max(1.0, sun_el))
    sky.sun_rotation = math.radians(sun_az_deg)
    sky.altitude = 250.0
    sky.air_density = 1.0
    sky.aerosol_density = 1.6
    hs = N.new("ShaderNodeHueSaturation")
    hs.inputs["Saturation"].default_value = 0.8
    L.new(sky.outputs[0], hs.inputs["Color"])
    L.new(hs.outputs[0], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = strength
    sc.world = w
    return w


def sun_dir(el_deg, az_deg):
    """Unit vector toward the sun; azimuth measured like the sky texture (0 = +Y, counter-clockwise toward -X)."""
    el, az = math.radians(el_deg), math.radians(az_deg)
    # Blender sky: sun_rotation 0 puts the sun at +Y; positive rotates toward -X (counter-clockwise from above).
    return Vector((-math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el))).normalized()


def az_of(v):
    """Sky azimuth (degrees) of a horizontal direction toward the sun."""
    return math.degrees(math.atan2(-v.x, v.y))


def sun_lamp(sc, coll, d, energy, color, angle=0.53):
    s = bpy.data.lights.new("sun", "SUN")
    s.energy = energy
    s.angle = math.radians(angle)
    s.color = color
    ob = bpy.data.objects.new("sun", s)
    ob.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    coll.objects.link(ob)
    return ob


def point_light(coll, name, loc, watts, radius, kelvin=2700):
    L = bpy.data.lights.new(name, "POINT")
    L.energy = watts
    L.shadow_soft_size = radius
    L.color = kelvin_rgb(kelvin)
    ob = bpy.data.objects.new(name, L)
    ob.location = loc
    coll.objects.link(ob)
    return ob


def area_light(coll, name, loc, size, watts, normal, shape="DISK", kelvin=3000, portal=False, size_y=None):
    L = bpy.data.lights.new(name, "AREA")
    L.shape = shape
    L.size = size
    if size_y is not None:
        L.size_y = size_y
    L.energy = watts
    L.color = kelvin_rgb(kelvin)
    if portal:
        try:
            L.cycles.is_portal = True
        except Exception:  # noqa: BLE001
            pass
    ob = bpy.data.objects.new(name, L)
    ob.location = loc
    ob.rotation_euler = Vector(normal).to_track_quat("-Z", "Y").to_euler()
    coll.objects.link(ob)
    return ob


# ------------------------------------------------------------------ the scene from the GLB
class Design:
    def __init__(self, sc, info, doc):
        self.sc = sc
        self.info = info
        self.doc = doc
        self.mats = info.get("mats", {})
        self.rooms = info.get("rooms", [])
        self.openings = info.get("openings", [])
        fp = doc["footprint"]
        self.W, self.D = fp["w"], fp["d"]
        self.ceiling = fp.get("ceiling", 2.74)
        self.levels = info.get("levels") or [{"level": 0, "z": 0, "ceiling": self.ceiling}]
        self.extra = bpy.data.collections.new("render_extra")
        sc.collection.children.link(self.extra)
        self.lamps = bpy.data.collections.new("render_lamps")
        sc.collection.children.link(self.lamps)
        self.obs = [o for o in sc.objects]
        self.full = [o for o in self.obs if group_of(o) == "full"]
        self.cut = [o for o in self.obs if group_of(o) == "cutaway"]
        self.roof = [o for o in self.full if under(o, "roof")]
        self.full_shell = [
            o
            for o in self.full
            if o.type == "MESH" and tag_of(o).get("kind") in ("wall", "opening") and o not in self.roof
        ]
        for o in self.full:
            if o.type == "MESH" and tag_of(o).get("kind") == "opening" and not o in self.full_shell:
                self.full_shell.append(o)
        # openings: the whole opening subtree (frames, glass, leaves) is tagged 'opening'
        self.open_full = [o for o in self.full if self._in_opening(o)]
        self.house_lo, self.house_hi = world_box([o for o in self.full if o.type == "MESH"])

    @staticmethod
    def _in_opening(ob):
        if tag_of(ob).get("kind") == "opening":
            return True
        return any(p.name.startswith("opening:") for p in ancestors(ob))

    # ---------------------------------------------------------- materials
    def upgrade_materials(self):
        n = 0
        for m in bpy.data.materials:
            key = m.name.split(".")[0]
            if key in self.mats:
                upgrade_material(m, self.mats[key])
                n += 1
        return n

    def unlit_paper(self):
        """The 'paper' Part is shared by lamp shades and non-lamps (art prints, shoji panels): only items of a
        light.* type keep the glowing shade; the rest get a matte paper."""
        types = {f"item:{it['id']}": it.get("type", "") for it in self.doc.get("items", [])}
        matte = None
        n = 0
        for ob in self.full + self.cut:
            if ob.type != "MESH":
                continue
            item = next((p for p in [ob, *ancestors(ob)] if p.name.startswith("item:")), None)
            if item is None or types.get(item.name.split(".")[0], "").startswith("light."):
                continue
            for slot in ob.material_slots:
                if slot.material and slot.material.get("is_lamp"):
                    if matte is None:
                        matte = flat_material("paper_matte", (0.86, 0.84, 0.8), 0.85)
                    slot.link = "OBJECT"
                    slot.material = matte
                    n += 1
        return n

    # ---------------------------------------------------------- additions: ground, ceilings, downlight discs
    def build_extras(self):
        z0 = -0.25
        # lawn, with a paved apron along the front and a walk to the front door
        lawn = lawn_material(lift=1.1)
        S = 120
        new_mesh_obj(
            "ground",
            [(-S, -S, z0 - 0.002), (S, -S, z0 - 0.002), (S, S, z0 - 0.002), (-S, S, z0 - 0.002)],
            [(0, 1, 2, 3)],
            lawn,
            self.extra,
        )
        pave = paving_material()
        doors = [o for o in self.openings if o["kind"] == "door" and o["level"] == 0 and self._exterior_opening(o)]
        front = max(doors, key=lambda o: o["y"]) if doors else None
        if front:
            x, y = front["x"], front["y"]
            nx, ny = front["nx"], front["ny"]
            w = max(1.1, front["width"] + 0.5)
            L = 7.0
            ox, oy = -ny, nx  # along the wall
            a = (x + ox * w / 2, y + oy * w / 2)
            b = (x - ox * w / 2, y - oy * w / 2)
            c = (b[0] + nx * L, b[1] + ny * L)
            d = (a[0] + nx * L, a[1] + ny * L)
            new_mesh_obj(
                "walk",
                [tuple(P(*a, z0)), tuple(P(*b, z0)), tuple(P(*c, z0)), tuple(P(*d, z0))],
                [(0, 1, 2, 3)],
                pave,
                self.extra,
            )
            for ob in self.extra.objects:
                if ob.name == "walk":
                    ob.location.z += 0.004
            self.walk_poly = [a, b, c, d]
        else:
            self.walk_poly = []
        self.treeline(z0)
        self.landscape(z0)
        # ceilings per level (white, a hair under the wall tops)
        cm = flat_material("ceiling", (0.86, 0.85, 0.83), 0.95)
        self.ceilings = []
        t = 0.15
        for lv in self.levels:
            z = lv["z"] + lv.get("ceiling", self.ceiling) - 0.002
            v = [
                tuple(P(t, t, z)),
                tuple(P(self.W - t, t, z)),
                tuple(P(self.W - t, self.D - t, z)),
                tuple(P(t, self.D - t, z)),
            ]
            ob = new_mesh_obj(f"ceiling_{lv['level']}", v, [(3, 2, 1, 0)], cm, self.extra)
            self.ceilings.append(ob)
        return front

    def landscape(self, z0):
        """Grass tufts on a patch around the house, foundation shrubs along the front and street side, and leafy
        trees around the lot (each hidden per shot when it would block the camera or shade the house)."""
        self.trees = []  # (objects, Vector centre of crown, crown radius, height)
        self.shrubs = []
        W, D = self.W, self.D
        coll = self.extra
        # grass: a grid patch (0.5 m cells) with holes for the house and the walk
        E, cell = 18.0, 0.5
        x0, x1 = -E, W + E
        y0, y1 = -E, D + E  # plan
        nx, ny = int((x1 - x0) / cell), int((y1 - y0) / cell)
        verts, faces = [], []
        walk = getattr(self, "walk_poly", [])
        wpoly = [{"x": p[0], "y": p[1]} for p in walk]
        for i in range(nx):
            for j in range(ny):
                cx, cy = x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell
                if -0.2 < cx < W + 0.2 and -0.2 < cy < D + 0.2:
                    continue
                if wpoly and (in_poly(cx, cy, wpoly) or dist_to_edges(cx, cy, wpoly) < 0.12):
                    continue
                k = len(verts)
                xa, ya = x0 + i * cell, y0 + j * cell
                verts += [
                    tuple(P(xa, ya, z0 - 0.006)),
                    tuple(P(xa + cell, ya, z0 - 0.006)),
                    tuple(P(xa + cell, ya + cell, z0 - 0.006)),
                    tuple(P(xa, ya + cell, z0 - 0.006)),
                ]
                faces.append((k + 3, k + 2, k + 1, k))
        blade_mat = lawn_material("grass_blades", lift=1.45)
        tuft = grass_tuft(blade_mat, coll)
        patch = new_mesh_obj("grass_patch", verts, faces, blade_mat, coll)
        scatter("grass", patch, tuft, 260.0, 11, (0.7, 1.35))
        # the patch's own faces sit 4 mm under the ground: only the tufts show
        self.grass = patch
        # shrubs along the front wall and the left (street-side) wall, clear of doors and the walk
        leaf_shrub = foliage_material("shrub_leaves", (0.018, 0.04, 0.012), (0.07, 0.11, 0.03), 0.2)
        sprotos = [shrub_proto(301 + i, coll, leaf_shrub) for i in range(2)]
        doors = [o for o in self.openings if o["kind"] == "door" and o["level"] == 0]
        r = _rng(42)
        spots = []
        t = 0.75
        while t < W - 0.5:
            spots.append((t, D + 0.65))
            t += r.uniform(1.0, 1.5)
        t = 0.8
        while t < D - 0.5:
            spots.append((-0.65, t))
            t += r.uniform(1.1, 1.6)
        k = 0
        for x, y in spots:
            if any(math.hypot(x - o["x"], y - o["y"]) < o["width"] / 2 + 0.9 for o in doors):
                continue
            if wpoly and (in_poly(x, y, wpoly) or dist_to_edges(x, y, wpoly) < 0.6):
                continue
            obs = place(sprotos[k % 2], coll, P(x, y, z0), r.uniform(0, 6.28), r.uniform(0.7, 0.95), f"shrub{k}")
            self.shrubs += obs
            k += 1
        # trees
        bark = bark_material()
        leaf_tree = foliage_material("tree_leaves", (0.025, 0.05, 0.012), (0.12, 0.15, 0.04), 0.3)
        tprotos = [tree_proto(201 + i, coll, bark, leaf_tree) for i in range(3)]
        spots = [
            (-4.0, -4.5, 1.05),
            (W + 3.0, -6.0, 1.2),
            (W + 6.5, D * 0.45, 0.9),
            (W * 0.4, -14.0, 1.3),
            (W + 15, -2.0, 1.25),
            (-11.0, -8.0, 1.15),
            (W + 10, D + 11, 0.95),
            (-9.0, D + 6.0, 0.85),
            (-16, D * 0.5, 1.2),
            (W * 0.5 + 4, -24.0, 1.4),
            (-22, -18, 1.3),
            (W + 24, D + 2, 1.2),
        ]
        # a loose ring of trees 38-62 m out: the neighbourhood's canopy, seen through the windows and behind the house
        cx, cy = W / 2, D / 2
        for i in range(44):
            a = 2 * math.pi * i / 44 + r.uniform(-0.05, 0.05)
            rr = r.uniform(38, 62)
            spots.append((cx + rr * math.cos(a), cy + rr * math.sin(a), r.uniform(1.0, 1.7)))
        for i, (x, y, sc) in enumerate(spots):
            obs = place(tprotos[i % 3], coll, P(x, y, z0), r.uniform(0, 6.28), sc, f"tree{i}")
            h, cr = 9.0 * sc, 3.4 * sc
            self.trees.append((obs, P(x, y, z0 + h - cr), cr, h))

    def landscape_for(self, shot, cam, sun_to, el):
        """Per shot: hide the trees that would block the camera's view of the house, or (outside) shade it; inside,
        trees cast no shadow so the sun patches on the floor stay."""
        interior = shot in ("living", "bedroom", "bath")
        sc = self.sc
        bpy.context.view_layer.update()
        corners = [
            Vector((x, y, z))
            for x in (self.house_lo.x, self.house_hi.x)
            for y in (self.house_lo.y, self.house_hi.y)
            for z in (self.house_lo.z, self.house_hi.z)
        ]
        if not interior:
            pv = [world_to_camera_view(sc, cam, p) for p in corners]
            hx0, hx1 = min(v.x for v in pv), max(v.x for v in pv)
            hy0, hy1 = min(v.y for v in pv), max(v.y for v in pv)
        hc = (self.house_lo + self.house_hi) / 2
        for obs, c, cr, h in self.trees:
            hide = False
            if cam.data.type != "ORTHO" and (Vector((c.x, c.y, cam.location.z)) - cam.location).length < cr + 7.0:
                hide = True  # right by the lens: its leaves would read as flakes
            if not interior:
                # blocks the view: crown (or trunk) over the house's frame and nearer the camera than the house
                for p in (
                    c,
                    c + Vector((0, 0, cr)),
                    c - Vector((0, 0, cr)),
                    c + Vector((cr, 0, 0)),
                    c - Vector((cr, 0, 0)),
                    Vector((c.x, c.y, self.house_lo.z + 1)),
                ):
                    v = world_to_camera_view(sc, cam, p)
                    if hx0 - 0.02 < v.x < hx1 + 0.02 and hy0 - 0.02 < v.y < hy1 + 0.02:
                        dh = (cam.location - hc).length
                        if cam.data.type == "ORTHO" or (cam.location - p).length < dh + 2.0:
                            hide = True
                # shades the house
                dv = Vector((c.x - hc.x, c.y - hc.y, 0))
                sv = Vector((sun_to.x, sun_to.y, 0)).normalized()
                if dv.length > 0.1:
                    ang = math.degrees(math.acos(max(-1, min(1, dv.normalized().dot(sv)))))
                    reach = h / math.tan(math.radians(max(5, el))) + cr
                    if ang < 40 and dv.length < reach:
                        hide = True
            for o in obs:
                o.hide_render = hide
                o.visible_shadow = not interior
        for o in self.shrubs:
            o.visible_shadow = not interior

    def treeline(self, z0, R=95.0, H=13.0):
        """A ring of distant trees (a cylinder with a noisy, cut-out top): what you see through the windows and
        behind the house instead of a bare horizon."""
        n = 160
        verts, faces = [], []
        for i in range(n + 1):
            a = 2 * math.pi * i / n
            verts += [(R * math.cos(a), R * math.sin(a), z0 - 0.5), (R * math.cos(a), R * math.sin(a), z0 + H)]
        for i in range(n):
            faces.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
        me = bpy.data.meshes.new("treeline")
        me.from_pydata(verts, [], faces)
        uv = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index
                uv.data[li].uv = ((vi // 2) / n, vi % 2)
        m = bpy.data.materials.new("treeline")
        N, L = m.node_tree.nodes, m.node_tree.links
        b = principled(m)
        tc = N.new("ShaderNodeTexCoord")
        sep = N.new("ShaderNodeSeparateXYZ")
        L.new(tc.outputs["UV"], sep.inputs[0])
        # crown silhouette: v below 0.35 + 0.45 * noise(u)
        nz = N.new("ShaderNodeTexNoise")
        nz.noise_dimensions = "1D"
        nz.inputs["Scale"].default_value = 70.0
        nz.inputs["Detail"].default_value = 1.0
        nz.inputs["Roughness"].default_value = 0.45
        L.new(sep.outputs[0], nz.inputs["W"])
        top = N.new("ShaderNodeMath")
        top.operation = "MULTIPLY_ADD"
        L.new(nz.outputs["Fac"], top.inputs[0])
        top.inputs[1].default_value = 0.42
        top.inputs[2].default_value = 0.3
        cut = N.new("ShaderNodeMath")
        cut.operation = "LESS_THAN"
        L.new(sep.outputs[1], cut.inputs[0])
        L.new(top.outputs[0], cut.inputs[1])
        leaf = N.new("ShaderNodeTexNoise")
        leaf.inputs["Scale"].default_value = 3.0
        leaf.inputs["Detail"].default_value = 10.0
        L.new(tc.outputs["Object"], leaf.inputs["Vector"])
        ramp = N.new("ShaderNodeValToRGB")
        # far trees: darker, greyer and a touch blue (aerial perspective at 70 m)
        ramp.color_ramp.elements[0].color = (0.03, 0.04, 0.03, 1)
        ramp.color_ramp.elements[1].color = (0.075, 0.095, 0.06, 1)
        L.new(leaf.outputs["Fac"], ramp.inputs["Fac"])
        L.new(ramp.outputs["Color"], b.inputs["Base Color"])
        b.inputs["Roughness"].default_value = 0.95
        b.inputs["Specular IOR Level"].default_value = 0.1
        out = next(x for x in N if x.type == "OUTPUT_MATERIAL")
        tr = N.new("ShaderNodeBsdfTransparent")
        mx = N.new("ShaderNodeMixShader")
        L.new(cut.outputs[0], mx.inputs[0])
        L.new(tr.outputs[0], mx.inputs[1])
        L.new(b.outputs[0], mx.inputs[2])
        L.new(mx.outputs[0], out.inputs["Surface"])
        ob = bpy.data.objects.new("treeline", me)
        ob.data.materials.append(m)
        ob.visible_shadow = False
        self.extra.objects.link(ob)
        return ob

    def _exterior_opening(self, o):
        walls = {w["id"]: w for w in self.doc.get("walls", [])}
        w = walls.get(next((op["wallId"] for op in self.doc.get("openings", []) if op["id"] == o["id"]), None))
        return bool(w and w.get("kind") == "exterior")

    # ---------------------------------------------------------- lights
    def lamp_objects(self):
        """Meshes with an emissive lamp material, grouped by their item."""
        groups = {}
        for ob in self.full:
            if ob.type != "MESH" or ob.hide_render:
                continue
            if not any(s.material and s.material.get("is_lamp") for s in ob.material_slots):
                continue
            item = next((p for p in ancestors(ob) if p.name.startswith("item:")), ob)
            groups.setdefault(item.name, []).append(ob)
        return groups

    def build_lights(self):
        made = []
        items = {f"item:{it['id']}": it for it in self.doc.get("items", [])}
        for name, obs in self.lamp_objects().items():
            lo, hi = world_box(obs)
            c = (lo + hi) / 2
            size = hi - lo
            it = items.get(name.split(".")[0], {})
            typ = it.get("type", "")
            big = max(size.x, size.y, size.z)
            watts = 12 if "lantern" in typ or "pendant" in typ else 11 if "floor" in typ else 8
            r = max(0.02, min(0.12, big * 0.25))
            made.append(point_light(self.lamps, f"lamp_{typ or name}", c, watts, r, kelvin=2800))
        # ceiling downlights: about one per 5 m2, small warm disks, with a visible trim ring
        trim = flat_material("downlight", (0.9, 0.9, 0.9), 0.4, emit=(kelvin_rgb(3200), 6.0))
        for room in self.rooms:
            poly = room.get("poly") or []
            if len(poly) < 3:
                continue
            area = poly_area(poly)
            cx, cy = poly_centroid(poly)
            xs = [p["x"] for p in poly]
            ys = [p["y"] for p in poly]
            nx = 1 if area < 7 else 2
            ny = 1 if area < 12 else 2
            if (max(xs) - min(xs)) < (max(ys) - min(ys)):
                nx, ny = ny, nx
            z = room["z"] + self.ceiling - 0.01
            pts = []
            for i in range(nx):
                for j in range(ny):
                    x = min(xs) + (max(xs) - min(xs)) * (i + 0.5) / nx
                    y = min(ys) + (max(ys) - min(ys)) * (j + 0.5) / ny
                    if in_poly(x, y, poly) and dist_to_edges(x, y, poly) > 0.5:
                        pts.append((x, y))
            if not pts and in_poly(cx, cy, poly):
                pts = [(cx, cy)]
            for k, (x, y) in enumerate(pts):
                made.append(
                    area_light(
                        self.lamps, f"down_{room['name']}_{k}", P(x, y, z - 0.005), 0.12, 5.0, (0, 0, -1), kelvin=3200
                    )
                )
                v = []
                f = []
                n = 20
                for a in range(n):
                    t = 2 * math.pi * a / n
                    v.append(tuple(P(x + 0.06 * math.cos(t), y + 0.06 * math.sin(t), z - 0.001)))
                f.append(tuple(range(n)))
                new_mesh_obj(f"downlight_{room['name']}_{k}", v, f, trim, self.extra)
        # window portals (the sky through each exterior window)
        for o in self.openings:
            if o["kind"] != "window" and not (o["kind"] == "door" and "slider" in o["type"]):
                continue
            if not self._exterior_opening(o):
                continue
            c = P(o["x"] + o["nx"] * 0.2, o["y"] + o["ny"] * 0.2, o["z"] + o["sill"] + o["height"] / 2)
            inward = Vector((-o["nx"], o["ny"], 0))
            made.append(
                area_light(
                    self.lamps,
                    f"portal_{o['id']}",
                    c,
                    o["width"],
                    1.0,
                    inward,
                    shape="RECTANGLE",
                    portal=True,
                    size_y=o["height"],
                )
            )
        return made

    # ---------------------------------------------------------- visibility per shot
    def show(self, shot):
        for ob in getattr(self, "hidden_for_shot", []):
            ob.hide_render = False
        self.hidden_for_shot = []
        cut = shot == "dollhouse"
        for o in self.cut:
            o.hide_render = not cut
        for o in self.roof:
            o.hide_render = cut
        for o in self.full:
            if o in self.roof:
                continue
            k = tag_of(o).get("kind")
            if k == "wall" or self._in_opening(o):
                o.hide_render = cut
        for o in self.ceilings:
            o.hide_render = cut or shot == "exterior"
        for o in self.extra.objects:
            if o.name.startswith("downlight_"):
                o.hide_render = cut or shot == "exterior"
        for o in self.lamps.objects:
            if o.name.startswith("down_"):
                o.hide_render = shot == "exterior"
            if o.name.startswith("portal_"):
                o.hide_render = shot in ("exterior", "dollhouse")

    # ---------------------------------------------------------- cameras
    def room_for(self, shot):
        want = {"living": ["living", "studio", "kitchen", "dining"], "bedroom": ["bedroom"], "bath": ["bath"]}[shot]
        cands = [r for r in self.rooms if r["kind"] in want and len(r.get("poly") or []) >= 3]
        if not cands:
            return None
        cands.sort(key=lambda r: (want.index(r["kind"]), -poly_area(r["poly"])))
        return (
            cands[0]
            if shot != "living"
            else max(cands, key=lambda r: poly_area(r["poly"]) + (100 if r["kind"] in ("living", "studio") else 0))
        )

    def interior_camera(self, room, lens, eye, focus=None, avoid=None):
        """focus: a plan point (x, y) the view should feature; avoid: a plan direction (ux, uy) already shot, so
        this view is a reverse angle (a studio's second interior)."""
        poly = room["poly"]
        cx, cy = poly_centroid(poly)
        rects = item_rects(self.doc, room["level"])
        area = poly_area(poly)
        windows = [
            o
            for o in self.openings
            if o["level"] == room["level"] and o["kind"] in ("window", "door") and self._exterior_opening(o)
        ]
        cands = []
        n = len(poly)
        inset = 0.32 if area < 8 else 0.45
        for i in range(n):
            p = poly[i]
            q = poly[(i + 1) % n]
            for x, y in ((p["x"], p["y"]), ((p["x"] + q["x"]) / 2, (p["y"] + q["y"]) / 2)):
                dx, dy = cx - x, cy - y
                L = math.hypot(dx, dy) or 1
                x2, y2 = x + dx / L * inset, y + dy / L * inset
                if not in_poly(x2, y2, poly):
                    continue
                cands.append((x2, y2))
        fov = 2 * math.atan(36 / 2 / lens)
        best = None
        if area < 8:
            # small rooms (baths): stand just outside the door, looking in through the opening (leaf hidden)
            for o in self.openings:
                if o["kind"] != "door" or o["level"] != room["level"]:
                    continue
                if dist_to_edges(o["x"], o["y"], poly) > 0.25:
                    continue
                dx, dy = cx - o["x"], cy - o["y"]
                L = math.hypot(dx, dy) or 1
                ux, uy = dx / L, dy / L
                x, y = o["x"] - ux * 0.35, o["y"] - uy * 0.35
                cam = self.camera(f"cam_{room['kind']}", lens=lens)
                self.look(cam, P(x, y, room["z"] + eye), P(cx, cy, room["z"] + eye * 0.85))
                cam.data.clip_start = 0.05
                for ob in self.full:
                    if any(p.name.split(".")[0] == f"opening:{o['id']}" for p in [ob, *ancestors(ob)]):
                        if not ob.hide_render:
                            ob.hide_render = True
                            self.hidden_for_shot.append(ob)
                return cam
        # doorway spots: just outside each door of the room, looking in (the leaf is hidden if chosen)
        door_at = {}
        all_rects = item_rects(self.doc, room["level"])
        for o in self.openings:
            if o["kind"] != "door" or o["level"] != room["level"] or dist_to_edges(o["x"], o["y"], poly) > 0.25:
                continue
            dx, dy = cx - o["x"], cy - o["y"]
            Ld = math.hypot(dx, dy) or 1
            x, y = o["x"] - dx / Ld * 0.5, o["y"] - dy / Ld * 0.5
            if in_poly(x, y, poly) or any(in_poly(x, y, r) for _, r in all_rects):
                continue
            # stand in the doorway, just past the wall face: the jambs fall outside the frame
            x, y = o["x"] + dx / Ld * 0.12, o["y"] + dy / Ld * 0.12
            cands.append((x, y))
            door_at[(x, y)] = o["id"]
        for x, y in cands:
            if any(in_poly(x, y, r) for _, r in rects):
                continue
            if (x, y) not in door_at and dist_to_edges(x, y, poly) < 0.2:
                continue
            if (focus is not None or avoid is not None) and (x, y) in door_at:
                continue
            # look toward the far side through the centroid
            dx, dy = cx - x, cy - y
            L = math.hypot(dx, dy) or 1
            ux, uy = dx / L, dy / L
            if avoid is not None and ux * avoid[0] + uy * avoid[1] > -0.3:
                continue
            # how much room the camera sees: distance across + windows within the field of view
            seen_w = 0.0
            for o in windows:
                vx, vy = o["x"] - x, o["y"] - y
                vl = math.hypot(vx, vy) or 1
                ang = math.acos(max(-1, min(1, (vx * ux + vy * uy) / vl)))
                if ang < fov / 2 * 0.9 and vl < 12:
                    seen_w += o["width"] * (1.0 if o["kind"] == "window" else 0.6)
            n_items = 0
            near = 9.0
            for it, r in rects:
                vx, vy = it["pos"]["x"] - x, it["pos"]["y"] - y
                vl = math.hypot(vx, vy) or 1
                if math.acos(max(-1, min(1, (vx * ux + vy * uy) / vl))) < fov / 2 and in_poly(
                    it["pos"]["x"], it["pos"]["y"], poly
                ):
                    n_items += 1
                    # distance to the item's near edge (a bed filling the lens reads cramped)
                    near = min(near, vl - 0.5 * max(it["size"]["w"], it["size"]["d"]))
            score = L * 1.0 + seen_w * 0.9 + n_items * 0.35 - (1.6 if near < 0.9 else 0.0)
            if focus is not None:
                fx, fy = focus[0] - x, focus[1] - y
                fl = math.hypot(fx, fy) or 1
                fa = math.acos(max(-1, min(1, (fx * ux + fy * uy) / fl)))
                score += 4.0 * max(0.0, 1 - fa / (fov / 2)) - (3.0 if fl < 2.2 else 0.0) + min(fl, 5.0) * 0.4
            if best is None or score > best[0]:
                best = (score, x, y, ux, uy)
        if best is None:
            # centre, looking along the long axis
            xs = [p["x"] for p in poly]
            ys = [p["y"] for p in poly]
            long_x = (max(xs) - min(xs)) >= (max(ys) - min(ys))
            best = (
                0,
                cx - (0.3 * (max(xs) - min(xs)) if long_x else 0),
                cy - (0 if long_x else 0.3 * (max(ys) - min(ys))),
                1 if long_x else 0,
                0 if long_x else 1,
            )
        _, x, y, ux, uy = best
        if focus is not None:
            fx, fy = focus[0] - x, focus[1] - y
            fl = math.hypot(fx, fy) or 1
            ux, uy = ux * 0.35 + fx / fl * 0.65, uy * 0.35 + fy / fl * 0.65
            ul = math.hypot(ux, uy) or 1
            ux, uy = ux / ul, uy / ul
        self.hide_near_items(room, x, y, ux, uy)
        self.last_dir = (ux, uy)
        did = door_at.get((x, y))
        if did:
            for ob in self.full:
                if any(p.name.split(".")[0] == f"opening:{did}" for p in [ob, *ancestors(ob)]) and not ob.hide_render:
                    ob.hide_render = True
                    self.hidden_for_shot.append(ob)
        cam = self.camera(f"cam_{room['kind']}", lens=lens)
        loc = P(x, y, room["z"] + eye)
        aim = P(x + ux, y + uy, room["z"] + eye)
        self.look(cam, loc, aim)
        cam.data.shift_y = -0.06
        cam.data.clip_start = 0.05
        return cam

    def hide_near_items(self, room, x, y, ux, uy, near=0.95):
        """Architectural photographers clear the foreground: loose furniture (plants, chairs, lamps, side tables)
        within `near` m in front of the camera is hidden for this shot. Built-ins stay."""
        fixed = ("kitchen.", "bath.", "laundry.", "rug.", "ac.", "art.", "shelf.", "wardrobe", "bed.")
        hanging = [
            (it, None)
            for it in self.doc.get("items", [])
            if it.get("level", 0) == room["level"]
            and it.get("elev", 0) > 1.2
            and it["type"].startswith(("light.lantern", "light.pendant"))
        ]
        for it, r in item_rects(self.doc, room["level"]) + hanging:
            if it["type"].startswith(fixed):
                continue
            px, py = it["pos"]["x"] - x, it["pos"]["y"] - y
            if r is None:
                # a pendant right over the lens reads as a blown-out blob: hide the shade, keep its light
                dd = math.hypot(px, py)
                lim = 1.7
            else:
                dd = 0.0 if in_poly(x, y, r) else dist_to_edges(x, y, r)
                lim = 2.0 if it["type"].startswith("plant.") else near  # catalog plants read as props up close
            if dd > lim or (px * ux + py * uy) < -0.2:
                continue
            key = f"item:{it['id']}"
            for ob in self.full:
                if not ob.hide_render and any(p.name.split(".")[0] == key for p in [ob, *ancestors(ob)]):
                    ob.hide_render = True
                    self.hidden_for_shot.append(ob)
            print(f"[design] hid {it['type']} ({dd:.2f} m in front of the camera)")

    def camera(self, name, lens=24, ortho=None):
        cd = bpy.data.cameras.new(name)
        cd.lens = lens
        cd.sensor_width = 36
        cd.sensor_fit = "HORIZONTAL"
        if ortho:
            cd.type = "ORTHO"
            cd.ortho_scale = ortho
        cam = bpy.data.objects.new(name, cd)
        self.extra.objects.link(cam)
        return cam

    @staticmethod
    def look(cam, loc, aim):
        cam.location = loc
        d = (aim - loc).normalized()
        cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

    def fit(self, cam, pts, margin=0.06):
        """Move a camera back along its view (perspective) or scale it (ortho) until pts fit in the frame."""
        sc = self.sc
        sc.camera = cam
        bpy.context.view_layer.update()

        def ok():
            bpy.context.view_layer.update()
            for p in pts:
                v = world_to_camera_view(sc, cam, p)
                if v.z <= 0 or not (margin <= v.x <= 1 - margin and margin <= v.y <= 1 - margin):
                    return False
            return True

        if cam.data.type == "ORTHO":
            lo, hi = 1.0, 200.0
            for _ in range(30):
                mid = (lo + hi) / 2
                cam.data.ortho_scale = mid
                if ok():
                    hi = mid
                else:
                    lo = mid
            cam.data.ortho_scale = hi
        else:
            fwd = cam.matrix_world.to_quaternion() @ Vector((0, 0, -1))
            base = cam.location.copy()
            lo, hi = 0.0, 200.0
            for _ in range(30):
                mid = (lo + hi) / 2
                cam.location = base - fwd * mid
                if ok():
                    hi = mid
                else:
                    lo = mid
            cam.location = base - fwd * hi
        bpy.context.view_layer.update()

    def box_pts(self, obs):
        lo, hi = world_box(obs)
        return [Vector((x, y, z)) for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)]

    def hull_pts(self, obs, cap=4000):
        """World vertices of the meshes (thinned to about `cap`): a tighter fit than their bounding boxes."""
        pts = []
        for ob in obs:
            if ob.type != "MESH":
                continue
            mw = ob.matrix_world
            vs = ob.data.vertices
            step = max(1, len(vs) // 200)
            pts += [mw @ vs[i].co for i in range(0, len(vs), step)]
        if len(pts) > cap:
            pts = pts[:: len(pts) // cap + 1]
        return pts

    def dollhouse_camera(self):
        ca = self.info.get("cutaway") or {}
        th = ca.get("theta", -math.pi / 4)
        ph = ca.get("phi", math.radians(55))
        d3 = (math.sin(ph) * math.sin(th), math.cos(ph), math.sin(ph) * math.cos(th))  # three axes
        d = Vector((d3[0], -d3[2], d3[1])).normalized()
        cam = self.camera("cam_dollhouse", ortho=10)
        c = (self.house_lo + self.house_hi) / 2
        self.look(cam, c + d * 60, c)
        vis = [
            o
            for o in self.sc.objects
            if o.type == "MESH" and not o.hide_render and (o in self.cut or (o in self.full and o not in self.roof))
        ]
        self.fit(cam, self.hull_pts(vis), margin=0.06)
        cam.data.clip_start = 1
        cam.data.clip_end = 300
        return cam

    def exterior_camera(self, lens=35, eye=1.6):
        cam = self.camera("cam_exterior", lens=lens)
        c = (self.house_lo + self.house_hi) / 2
        # from the front-left, 35 degrees off the front normal (front = plan +y = Blender -Y)
        a = math.radians(38)
        d = Vector((-math.sin(a), -math.cos(a), 0))
        z = self.house_lo.z + 0.25 + eye
        aim = Vector((c.x, c.y, z))
        self.look(cam, aim + d * 5, aim)
        pts = self.box_pts([o for o in self.full if o.type == "MESH" and not o.hide_render])
        # verticals straight (level camera); shift the frame so the house sits a little above centre, then fit
        for _ in range(4):
            self.fit(cam, pts, margin=0.1)
            bpy.context.view_layer.update()
            ys = [world_to_camera_view(self.sc, cam, p).y for p in pts]
            mid = (max(ys) + min(ys)) / 2
            cam.data.shift_y += (mid - 0.47) * (self.sc.render.resolution_y / self.sc.render.resolution_x)
        self.fit(cam, pts, margin=0.1)
        return cam


# ------------------------------------------------------------------ render
def render_settings(sc, samples, res, interior):
    c = sc.cycles
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.012 if interior else 0.015
    c.adaptive_min_samples = 32
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    try:
        c.denoising_use_gpu = True
    except Exception:  # noqa: BLE001
        pass
    c.denoising_prefilter = "ACCURATE"
    c.denoising_quality = "HIGH"
    c.max_bounces = 10
    c.diffuse_bounces = 5 if interior else 3
    c.glossy_bounces = 4
    c.transmission_bounces = 6
    c.transparent_max_bounces = 16
    c.sample_clamp_indirect = 8.0
    c.blur_glossy = 1.0
    c.caustics_reflective = False
    c.caustics_refractive = False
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


def luma_stats(path, solid_only=False):
    """Display luminance percentiles of a preview; solid_only: only pixels with geometry (alpha), not the sky."""
    img = bpy.data.images.load(str(path))
    px = img.pixels[:]
    bpy.data.images.remove(img)
    vals = sorted(
        0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
        for i in range(0, len(px), 4 * 3)
        if not solid_only or px[i + 3] > 0.5
    )
    if not vals:
        return {"p50": 0.5, "p95": 0.9, "p90": 0.9, "p80": 0.8}
    q = lambda f: vals[min(len(vals) - 1, int(len(vals) * f))]  # noqa: E731
    return {"p50": q(0.5), "p80": q(0.8), "p90": q(0.9), "p95": q(0.95), "p98": q(0.98)}


def auto_exposure(sc, work: Path, key, target, clamp=(-1.5, 3.0)):
    """Render a small preview and set the exposure so the frame's `key` statistic (p50 median, p95 highlights)
    sits near target (display-referred, after the view transform)."""
    keep = (
        sc.render.resolution_x,
        sc.render.resolution_y,
        sc.cycles.samples,
        sc.cycles.use_denoising,
        sc.cycles.adaptive_min_samples,
    )
    sc.render.resolution_x, sc.render.resolution_y = 200, int(200 * keep[1] / keep[0])
    sc.cycles.samples = 16
    sc.cycles.adaptive_min_samples = 0
    sc.cycles.use_denoising = True
    ev = sc.view_settings.exposure
    solid = key.startswith("solid:")
    key = key.split(":")[-1]
    if solid:
        sc.render.film_transparent = True
        sc.render.image_settings.color_mode = "RGBA"
    for _ in range(3):
        p = work / "_expo.png"
        sc.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        v = luma_stats(p, solid)[key]
        if v <= 1e-4:
            ev += 2
            continue
        # one stop is about x1.35 on screen in the mid-tones of PBR Neutral (less in the highlights)
        step = math.log(target / v, 1.35 if key == "p50" else 1.22)
        ev = max(clamp[0], min(clamp[1], ev + step))
        sc.view_settings.exposure = ev
        if abs(step) < 0.2:
            break
    (
        sc.render.resolution_x,
        sc.render.resolution_y,
        sc.cycles.samples,
        sc.cycles.use_denoising,
        sc.cycles.adaptive_min_samples,
    ) = keep
    sc.render.film_transparent = False
    sc.render.image_settings.color_mode = "RGB"
    try:
        os.remove(work / "_expo.png")
    except OSError:
        pass
    return ev


def white_balance(sc, kelvin):
    """Neutralise warm interiors a little (Blender 4.3+ view white balance); no-op where missing."""
    vs = sc.view_settings
    if kelvin is None:
        vs.use_white_balance = False
        return
    try:
        vs.use_white_balance = True
        vs.white_balance_temperature = kelvin
        vs.white_balance_tint = 0.0
    except Exception:  # noqa: BLE001
        pass


def write_web(master: Path, web: Path):
    py = shutil.which("python3") or "/usr/bin/python3"
    code = (
        "import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');"
        "im.save(sys.argv[2],'WEBP',quality=88,method=6)"
    )
    if subprocess.run([py, "-c", code, str(master), str(web)]).returncode == 0:
        return True
    cw = shutil.which("cwebp")
    if cw:
        return subprocess.run([cw, "-q", "88", "-m", "6", str(master), "-o", str(web)]).returncode == 0
    return False


def main():
    o = args()
    t_all = time.time()
    info = glb_extras(o["glb"])
    doc = info.get("doc") or {}
    if o["doc"]:
        doc = json.load(open(os.path.expanduser(o["doc"])))
    out = Path(o["out"])
    out.mkdir(parents=True, exist_ok=True)
    sc = reset()
    t0 = time.time()
    import_glb(o["glb"])
    D = Design(sc, info, doc)
    nm = D.upgrade_materials()
    D.unlit_paper()
    front = D.build_extras()
    D.build_lights()
    print(
        f"[design] imported {len(D.obs)} objects, {nm} materials upgraded, {len(D.lamps.objects)} lights in {time.time() - t0:.1f}s"
    )
    log = {"glb": o["glb"], "name": doc.get("name"), "shots": {}}
    sun_coll = bpy.data.collections.new("sun")
    sc.collection.children.link(sun_coll)

    for shot in o["shots"]:
        shot = shot.strip()
        name = shot  # the file name (a studio's second interior is 'lounge')
        if not shot:
            continue
        ts = time.time()
        for ob in list(sun_coll.objects):
            bpy.data.objects.remove(ob)
        D.show(shot)
        interior = shot in ("living", "bedroom", "bath")
        sc.view_settings.exposure = 0.0
        if shot == "dollhouse":
            el, sun_to = (
                19,
                Vector((-0.95, -0.3, 0)),
            )  # golden hour from the left: shadows of the tall walls fall across the rooms
            cam = D.dollhouse_camera()
            key, target = "solid:p95", 0.9  # white cut walls just under clipping (the lawn would pull a median up)
        elif shot == "exterior":
            el, sun_to = 22, Vector((0.55, -0.8, 0))
            cam = D.exterior_camera()
            key, target = "solid:p50", 0.36
        else:
            room = D.room_for(shot)
            focus = avoid = None
            if room is not None and shot == "bedroom":
                # feature the bed (a view of the door and a corner says nothing about the room)
                bed = next(
                    (
                        it
                        for it in doc.get("items", [])
                        if it["type"].startswith("bed.") and in_poly(it["pos"]["x"], it["pos"]["y"], room["poly"])
                    ),
                    None,
                )
                if bed:
                    focus = (bed["pos"]["x"], bed["pos"]["y"])
            if room is None and shot == "bedroom":
                # a studio (no bedroom): a second view of the main room, the reverse angle toward the lounge
                room = D.room_for("living")
                if room is not None:
                    name = "lounge"
                    avoid = getattr(D, "living_dir", None)
                    if avoid is None:
                        D.interior_camera(room, o["lens"], o["eye"])
                        avoid = D.last_dir
                        for ob in D.hidden_for_shot:
                            ob.hide_render = False
                        D.hidden_for_shot = []
            if room is None:
                print(f"[design] no {shot} room, skipping")
                continue
            cam = D.interior_camera(room, o["lens"] if shot != "bath" else min(o["lens"], 18), o["eye"], focus, avoid)
            if shot == "living":
                D.living_dir = D.last_dir
            # sun through this room's windows: from outside the window the camera sees most, 30 deg up
            ws = [
                w
                for w in D.openings
                if w["kind"] == "window"
                and w["level"] == room["level"]
                and D._exterior_opening(w)
                and in_poly(w["x"] - w["nx"] * 0.4, w["y"] - w["ny"] * 0.4, room["poly"])
            ]
            if not ws:
                ws = [w for w in D.openings if w["kind"] == "window" and D._exterior_opening(w)]
            if ws:
                w = max(ws, key=lambda w: w["width"] * w["height"])
                n = Vector((w["nx"], -w["ny"], 0)).normalized()
                side = Vector((-n.y, n.x, 0))
                sun_to = (n + side * 0.55).normalized()
            else:
                sun_to = Vector((0.5, -0.8, 0)).normalized()
            el = 30
            key, target = "p50", 0.42
        az = az_of(sun_to)
        d = sun_dir(el, az)
        D.landscape_for(shot, cam, sun_to, el)
        warm = kelvin_rgb(3800 if el < 20 else 5200)
        sky_world(sc, el, az, (0.8 if interior else 0.4) if el >= 20 else 0.85)
        sun_lamp(sc, sun_coll, d, 4.2 if el >= 20 else 3.0, warm)
        sc.camera = cam
        render_settings(sc, o["samples"], o["res"], interior)
        white_balance(sc, 5000 if interior else None)
        ev = auto_exposure(sc, out, key, target, clamp=(-3.0, 3.5) if interior else (-3.0, 2.0))
        master = out / f"{name}.png"
        sc.render.filepath = str(master)
        bpy.ops.render.render(write_still=True)
        web_ok = False
        if not o["noweb"]:
            web_ok = write_web(master, master.with_suffix(".webp"))
        secs = time.time() - ts
        log["shots"][master.stem] = {
            "seconds": round(secs, 1),
            "exposure": round(ev, 2),
            "sun_el": el,
            "sun_az": round(az, 1),
            "camera": [round(v, 3) for v in cam.location],
            "lens": cam.data.lens if cam.data.type != "ORTHO" else None,
            "ortho_scale": cam.data.ortho_scale if cam.data.type == "ORTHO" else None,
            "webp": web_ok,
        }
        print(f"[design] {shot}: {secs:.0f}s exposure {ev:+.2f} -> {master}")
    log["seconds"] = round(time.time() - t_all, 1)
    log["render"] = {
        "engine": "Cycles (Metal GPU)",
        "samples": o["samples"],
        "res": o["res"],
        "denoiser": "OpenImageDenoise",
        "view_transform": "Khronos PBR Neutral",
    }
    prev = {}
    lp = out / "render.json"
    if lp.exists():
        try:
            prev = json.loads(lp.read_text())
        except Exception:  # noqa: BLE001
            prev = {}
    prev_shots = prev.get("shots", {})
    prev_shots.update(log["shots"])
    log["shots"] = prev_shots
    lp.write_text(json.dumps(log, indent=1))
    print(f"[design] done in {log['seconds']}s")


if __name__ == "__main__":
    main()
