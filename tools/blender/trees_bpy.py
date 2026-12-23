"""Leaf-off deciduous trees for render_lot.py (Blender side).

A few procedural variants (trunk, branches to the sixth order as tapered tubes down to fine twigs; the leaf option
is off), each modelled 12 m tall with a 5 m crown radius, then placed as linked duplicates (Cycles instances them)
scaled to each tree's height and crown from lot_trees.py.
"""

from __future__ import annotations

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector

H0, R0 = 12.0, 5.0
WITH_LEAVES = False  # leaf-off, as in the PEMA photo (the leaf cards read as confetti from above)


def _lin(h):
    h = h.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def bark_material():
    m = bpy.data.materials.new("bark")
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N["Principled BSDF"]
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 3.0
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*_lin("#4a433c"), 1)
    ramp.color_ramp.elements[1].color = (*_lin("#7a7067"), 1)
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.9
    return m


def leaf_material():
    m = bpy.data.materials.new("young leaves")
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N["Principled BSDF"]
    info = N.new("ShaderNodeObjectInfo")
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*_lin("#6f7d3e"), 1)
    ramp.color_ramp.elements[1].color = (*_lin("#93955a"), 1)
    ramp.color_ramp.elements.new(0.5).color = (*_lin("#7a8a45"), 1)
    L.new(info.outputs["Random"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.6
    try:
        b.inputs["Subsurface Weight"].default_value = 0.0
        b.inputs["Transmission Weight"].default_value = 0.15
    except KeyError:
        pass
    return m


def _variant(seed: int, bark, leaf, coll):
    """One tree: returns (branches object, leaves object), origin at the trunk base."""
    rng = np.random.default_rng(seed)
    cu = bpy.data.curves.new(f"tree{seed}_wood", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = 1.0
    cu.bevel_resolution = 1
    cu.use_fill_caps = True
    leaves_v, leaves_f = [], []

    def spline(pts, radii):
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for p, (c, r) in enumerate(zip(pts, radii, strict=False)):
            sp.points[p].co = (c.x, c.y, c.z, 1.0)
            sp.points[p].radius = r

    def perp(d):
        a = Vector((1, 0, 0)) if abs(d.x) < 0.9 else Vector((0, 1, 0))
        return d.cross(a).normalized()

    tips = []

    def leaf_cluster(tip, n):
        tips.append((tip.copy(), n))

    def branch(p0, d, length, r, depth):
        pts, rad = [p0], [r]
        p = p0.copy()
        dd = d.copy()
        for i in range(4):
            dd = (dd + Vector(rng.normal(0, 0.12, 3)) + Vector((0, 0, 0.05))).normalized()
            p = p + dd * (length / 4)
            pts.append(p.copy())
            rad.append(r * (1 - 0.45 * (i + 1) / 4))
        spline(pts, rad)
        if depth >= 6 or r < 0.006:
            return
        n = int(rng.integers(2, 4)) if depth > 0 else int(rng.integers(3, 5))
        for k in range(n):
            t = 1.0 if k == 0 else 0.45 + 0.5 * rng.random()
            at = pts[min(4, int(round(t * 4)))]
            ang = math.radians(rng.uniform(25, 50))
            rot = Matrix.Rotation(rng.uniform(0, 2 * math.pi), 3, dd)
            nd = dd * math.cos(ang) + (rot @ perp(dd)) * math.sin(ang)
            nd = (nd + Vector((0, 0, 0.25 if depth < 2 else 0.05))).normalized()
            branch(at, nd, length * rng.uniform(0.62, 0.78), r * (0.62 if depth < 3 else 0.55), depth + 1)

    trunk_h = H0 * rng.uniform(0.26, 0.34)
    lean = Vector((rng.normal(0, 0.05), rng.normal(0, 0.05), 1)).normalized()
    top = Vector((0, 0, 0)) + lean * trunk_h
    spline([Vector((0, 0, -0.4)), Vector((0, 0, 0)), lean * trunk_h * 0.5, top], [0.3, 0.26, 0.22, 0.19])
    branch(top, lean, H0 * 0.30, 0.17, 0)
    wood = bpy.data.objects.new(f"tree{seed}_wood_tmp", cu)
    coll.objects.link(wood)
    cu.materials.append(bark)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(wood.evaluated_get(dg))
    bpy.data.objects.remove(wood)
    # normalise to H0 tall, R0 crown radius
    vs = np.array([v.co[:] for v in me.vertices])
    zmax = vs[:, 2].max() + 0.3
    rmax = np.percentile(np.hypot(vs[:, 0], vs[:, 1]), 98) + 0.3
    sc = np.array([R0 / rmax, R0 / rmax, H0 / zmax])
    me.vertices.foreach_set("co", (vs * sc).astype(np.float32).ravel())
    me.update()
    # new leaves, sized in the final (normalised) space: 6-10 cm, a loose haze around the twig tips
    for tip, n in tips if WITH_LEAVES else []:
        t = Vector(np.array(tip[:]) * sc)
        for _ in range(n * 4):
            c = t + Vector(rng.normal(0, 0.45, 3))
            s = 0.03 + rng.random() * 0.02
            u = Vector(rng.normal(0, 1, 3)).normalized()
            v = perp(u)
            w = u.cross(v)
            k = len(leaves_v)
            leaves_v.extend(
                [c - v * s - w * s * 0.6, c + v * s - w * s * 0.6, c + v * s + w * s * 0.6, c - v * s + w * s * 0.6]
            )
            leaves_f.append((k, k + 1, k + 2, k + 3))
    lv = np.array([v[:] for v in leaves_v]) if leaves_v else np.zeros((0, 3))
    wood_ob = bpy.data.objects.new(f"tree{seed}_wood", me)
    lme = bpy.data.meshes.new(f"tree{seed}_leaves")
    lme.from_pydata([tuple(v) for v in lv], [], leaves_f)
    lme.materials.append(leaf)
    leaf_ob = bpy.data.objects.new(f"tree{seed}_leaves", lme)
    return wood_ob, leaf_ob


def place_trees(trees, H, coll_name="trees", n_variants=5):
    """Make the variants and place one linked copy per tree. H(x, y) -> ground z. Returns the collection."""
    coll = bpy.data.collections.new(coll_name)
    bpy.context.scene.collection.children.link(coll)
    bark, leaf = bark_material(), leaf_material()
    variants = [_variant(101 + i, bark, leaf, coll) for i in range(n_variants)]
    rng = np.random.default_rng(5)
    for i, t in enumerate(trees):
        wood, lv = variants[i % n_variants]
        x, y = t["x"], t["y"]
        z = float(H(x, y))
        s_xy = t["crown_r"] / R0
        s_z = t["height"] / H0
        rot = rng.uniform(0, 2 * math.pi)
        for src in (wood, lv):
            if not src.data.polygons:
                continue
            ob = bpy.data.objects.new(f"{src.name}_{i}", src.data)
            ob.location = (x, y, z)
            ob.rotation_euler = (0, 0, rot)
            ob.scale = (s_xy, s_xy, s_z)
            coll.objects.link(ob)
    return coll
