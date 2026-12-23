"""Houses for the Blender stills, built from the app's house specs as the live 3D view builds them.

The specs come from the app's own generator (app/src/tool/render/houseGen.ts) through tools/blender/house_specs.mts;
the geometry follows app/src/tool/render/houseMesh.ts (facades with the openings cut out and set back in a reveal,
sills, lintels, casings, roofs by form with fascia, gutters and downspouts, dormers, chimneys, porches, canted bays,
stoops, flat-roof coping and bracketed cornices), the materials follow houseLook.ts (running-bond brick, lap siding,
stucco, coursed stone, block; shingle, slate, standing-seam metal, roll roofing, tile) as Cycles shader graphs.

Also: the designed cottage of a Design Studio file (design/exterior.ts ExteriorSpec, as render/cottageMesh.ts builds
it) and the see-through red ghost of a box that does not fit (cottageLayer.ts draws a non-fitting unit as a ghost).

Used by render_lot.py (Blender's Python); `spec_json` runs Node.
"""

from __future__ import annotations

import glob
import json
import math
import os
import shutil
import subprocess
from pathlib import Path

import bpy
import numpy as np
from mathutils.geometry import tessellate_polygon

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
SINK = 0.6  # buildings.ts SINK: walls go this far under the lowest ground along the outline
FT = 0.3048

WALL_IDS = {"brick": 0, "siding": 1, "stucco": 2, "stone": 3, "concrete": 4, "log": 5, "board": 6}
ROOF_IDS = {"shingle": 0, "slate": 1, "metal": 2, "roll": 3, "tile": 4}
KIND_IDS = {"window": 0, "door": 1, "garage": 2, "basement": 3, "attic": 0}
# glass kinds: 0 double-hung, 1 panel door, 2 garage door, 3 basement, 4 six-over-six, 5 plain framed glass (picture,
# casement, glazed door: frames are geometry)


def lin(h):
    h = h.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def unhex(h):
    h = h.lstrip("#")
    return [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]


def tohex(c):
    return "#" + "".join(f"{round(max(0, min(1, v)) * 255):02x}" for v in c)


# ------------------------------------------------------------------ specs from the app
def node_bin():
    node = shutil.which("node") or next(
        iter(sorted(glob.glob(os.path.expanduser("~/.nvm/versions/node/*/bin/node")))), None
    )
    if not node:
        raise RuntimeError("node not found: needed to run tools/blender/house_specs.mts")
    return node


def spec_json(place_dir: Path, lot_id: str, grid_file: Path, reach: float, tracts: list[str]) -> dict:
    cmd = [
        node_bin(),
        "--experimental-transform-types",
        "--no-warnings",
        "--import",
        str(HERE / "ts_register.mjs"),
        str(HERE / "house_specs.mts"),
        str(place_dir),
        lot_id,
        "--ground",
        str(grid_file),
        "--reach",
        str(reach),
    ]
    if tracts:
        cmd += ["--tracts", ",".join(tracts)]
    res = subprocess.run(cmd, cwd=str(REPO), capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        raise RuntimeError(f"house_specs.mts failed: {res.stderr[-2000:]}")
    if res.stderr.strip():
        print("  house_specs:", res.stderr.strip()[-400:])
    return json.loads(res.stdout.strip().splitlines()[-1])


def write_ground_grid(path: Path, frame, H_abs, half: float, step: float = 2.0):
    """A lon/lat height grid (house_specs.mts --ground) sampled from the still's own terrain (absolute metres)."""
    import lot_data as D

    k = frame.k

    # south-west and north-east corners from local metres
    def ll(x, y):
        mx, my = frame.merc_of_local(x, y)
        lon = math.degrees(mx / D.R_EARTH)
        lat = math.degrees(2 * math.atan(math.exp(my / D.R_EARTH)) - math.pi / 2)
        return lon, lat

    lon0, lat0 = ll(-half, -half)
    lon1, lat1 = ll(half, half)
    n = int(2 * half / step) + 1
    lons = np.linspace(lon0, lon1, n)
    lats = np.linspace(lat0, lat1, n)
    LO, LA = np.meshgrid(lons, lats)
    xy = np.array([frame.xy(a, b) for a, b in zip(LO.ravel(), LA.ravel(), strict=False)])
    z = H_abs(xy[:, 0], xy[:, 1])
    path.write_text(
        json.dumps(
            {
                "lon0": lon0,
                "lat0": lat0,
                "dlon": (lon1 - lon0) / (n - 1),
                "dlat": (lat1 - lat0) / (n - 1),
                "nx": n,
                "ny": n,
                "z": [round(float(v), 3) for v in z],
            }
        )
    )
    del k


def to_frame(specs, frame):
    """Move the specs from house_specs' frame (equirectangular, its own origin) into the still's frame: a per-axis
    affine fit over every ring point (both frames are local; the fit absorbs origin and scale)."""
    src, dst = [], []
    for s in specs:
        for p, q in zip(s["ring"], s["lonlat"], strict=False):
            src.append(p)
            dst.append(frame.xy(q[0], q[1]))
    if len(src) < 3:
        return specs
    src, dst = np.array(src), np.array(dst)
    ax, bx = np.polyfit(src[:, 0], dst[:, 0], 1)
    ay, by = np.polyfit(src[:, 1], dst[:, 1], 1)

    def T(p):
        return [ax * p[0] + bx, ay * p[1] + by]

    for s in specs:
        s["ring"] = [T(p) for p in s["ring"]]
        s["roof"]["center"] = T(s["roof"]["center"])
        if s.get("chimney"):
            s["chimney"]["at"] = T(s["chimney"]["at"])
    res = np.abs(np.column_stack([ax * src[:, 0] + bx, ay * src[:, 1] + by]) - dst).max()
    print(f"  specs -> still frame: scale {ax:.5f} {ay:.5f}, worst residual {res * 100:.1f} cm")
    return specs


def roof_tint(mat, own, photo, flat):
    """houseGen.ts roofTint: the material's colour tinted toward the photo's (only red-browns keep their colour)."""
    if photo is None:
        return own
    o = unhex(own)
    photo = list(photo)
    mx, mn = max(photo), min(photo)
    red_brown = photo[0] >= photo[1] and photo[1] >= photo[2] * 0.9 and mx - mn > 0.06
    if not red_brown:
        grey = photo[0] * 0.3 + photo[1] * 0.55 + photo[2] * 0.15
        photo = [grey + (photo[k] - grey) * 0.25 for k in range(3)]
    w = 0.8 if flat else 0.4 if mat in ("metal", "tile") else 0.6
    return tohex([o[k] * (1 - w) + photo[k] * w for k in range(3)])


def _point_in(x, y, ring):
    ins = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def photo_colour(sample, ring):
    """Median photo colour (sRGB 0..1) inside a footprint shrunk 30 % toward its middle, or None."""
    if sample is None:
        return None
    xs = np.array([p[0] for p in ring])
    ys = np.array([p[1] for p in ring])
    cx, cy = xs.mean(), ys.mean()
    gx, gy = np.meshgrid(np.linspace(xs.min(), xs.max(), 12), np.linspace(ys.min(), ys.max(), 12))
    pts = [(x, y) for x, y in zip(gx.ravel(), gy.ravel(), strict=False) if _point_in(x, y, ring)]
    if len(pts) < 4:
        return None
    px = sample(np.array([cx + (x - cx) * 0.7 for x, _ in pts]), np.array([cy + (y - cy) * 0.7 for _, y in pts]))
    return [float(v) for v in np.median(px, axis=0)]


# ------------------------------------------------------------------ mesh buffers
def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


class Buf:
    """Triangles with per-face attributes (floats or colours) and one optional UV layer (per corner)."""

    def __init__(self, attrs=(), uv=None):
        self.v, self.f = [], []
        self.attrs = {k: [] for k in attrs}
        self.uvname = uv
        self.uv = []

    def tri(self, p, n, a, uv=None):
        c = _cross(_sub(p[1], p[0]), _sub(p[2], p[0]))
        if c[0] * c[0] + c[1] * c[1] + c[2] * c[2] < 1e-14:
            return
        d = c[0] * n[0] + c[1] * n[1] + c[2] * n[2]
        order = (0, 1, 2) if d >= 0 else (0, 2, 1)
        b = len(self.v)
        self.v.extend(tuple(p[k]) for k in order)
        self.f.append((b, b + 1, b + 2))
        for k in self.attrs:
            self.attrs[k].append(a[k])
        if self.uvname:
            self.uv.extend((uv[k] if uv else (0.0, 0.0)) for k in order)

    def quad(self, p, n, a, uv=None):
        self.tri([p[0], p[1], p[2]], n, a, [uv[0], uv[1], uv[2]] if uv else None)
        self.tri([p[0], p[2], p[3]], n, a, [uv[0], uv[2], uv[3]] if uv else None)

    def obj(self, name, mat, coll):
        me = bpy.data.meshes.new(name)
        nv = len(self.v)
        me.vertices.add(nv)
        me.vertices.foreach_set("co", np.array(self.v, np.float32).ravel())
        nf = len(self.f)
        me.loops.add(nf * 3)
        me.loops.foreach_set("vertex_index", np.arange(nf * 3, dtype=np.int32))
        me.polygons.add(nf)
        me.polygons.foreach_set("loop_start", (np.arange(nf) * 3).astype(np.int32))
        me.update(calc_edges=True)
        for k, vals in self.attrs.items():
            if vals and isinstance(vals[0], tuple):
                at = me.attributes.new(k, "FLOAT_COLOR", "FACE")
                at.data.foreach_set("color", np.array([(*c, 1.0) for c in vals], np.float32).ravel())
            else:
                at = me.attributes.new(k, "FLOAT", "FACE")
                at.data.foreach_set("value", np.array(vals, np.float32))
        if self.uvname:
            uvl = me.uv_layers.new(name=self.uvname)
            uvl.data.foreach_set("uv", np.array(self.uv, np.float32).ravel())
        me.materials.append(mat)
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        return ob


def at(f, u, w, z):
    o, d, n = f
    return (o[0] + d[0] * u + n[0] * w, o[1] + d[1] * u + n[1] * w, z)


def box(b, f, u0, u1, w0, w1, z0, z1, a, uvf=None, bottom=False):
    """Box faces in a wall frame (no bottom unless asked): u0..u1 along, w0..w1 out, z0..z1."""
    o, d, n = f

    def c(u, w, z):
        return at(f, u, w, z)

    faces = [
        (
            [c(u0, w1, z0), c(u1, w1, z0), c(u1, w1, z1), c(u0, w1, z1)],
            (n[0], n[1], 0),
            [(u0, z0), (u1, z0), (u1, z1), (u0, z1)],
        ),
        (
            [c(u1, w0, z0), c(u0, w0, z0), c(u0, w0, z1), c(u1, w0, z1)],
            (-n[0], -n[1], 0),
            [(u1, z0), (u0, z0), (u0, z1), (u1, z1)],
        ),
        (
            [c(u1, w1, z0), c(u1, w0, z0), c(u1, w0, z1), c(u1, w1, z1)],
            (d[0], d[1], 0),
            [(w1, z0), (w0, z0), (w0, z1), (w1, z1)],
        ),
        (
            [c(u0, w0, z0), c(u0, w1, z0), c(u0, w1, z1), c(u0, w0, z1)],
            (-d[0], -d[1], 0),
            [(w0, z0), (w1, z0), (w1, z1), (w0, z1)],
        ),
        (
            [c(u0, w0, z1), c(u0, w1, z1), c(u1, w1, z1), c(u1, w0, z1)],
            (0, 0, 1),
            [(u0, w0), (u0, w1), (u1, w1), (u1, w0)],
        ),
    ]
    if bottom:
        faces.append(
            (
                [c(u0, w0, z0), c(u1, w0, z0), c(u1, w1, z0), c(u0, w1, z0)],
                (0, 0, -1),
                [(u0, w0), (u1, w0), (u1, w1), (u0, w1)],
            )
        )
    for p, nn, uz in faces:
        b.quad(p, nn, a, uvf(uz) if uvf else None)


def clip_band(poly, lo, hi):
    """houseMesh.ts clipBand: clip (s, t) to lo <= t <= hi; edges made by the cut are flagged."""

    def clip(pts, cut_in, keep, at_):
        out, cut = [], []
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            ia, ib = keep(a[1]), keep(b[1])
            if ia:
                out.append(a)
                cut.append(cut_in[i] if ib else False)
            if ia != ib:
                k = (at_ - a[1]) / (b[1] - a[1])
                out.append((a[0] + (b[0] - a[0]) * k, at_))
                cut.append(True if ia else cut_in[i])
        return out, cut

    pts, cut = list(poly), [False] * len(poly)
    if math.isfinite(lo):
        pts, cut = clip(pts, cut, lambda t: t >= lo - 1e-9, lo)
    if math.isfinite(hi):
        pts, cut = clip(pts, cut, lambda t: t <= hi + 1e-9, hi)
    return pts, cut


def area2(r):
    return sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r))) / 2


def tess(polys):
    try:
        return tessellate_polygon([[(float(p[0]), float(p[1])) for p in poly] for poly in polys])
    except Exception:  # noqa: BLE001
        return []


def profile_z(s, t):
    hw = max(0.5, s["roof"]["width"] / 2)
    rise = s["ridge"] - s["eave"]
    form = s["roof"]["form"]
    if form == "shed":
        return s["eave"] + rise * (hw - t) / (2 * hw)
    a = abs(t)
    if form == "gambrel":
        b = hw * 0.55
        zb = s["eave"] + rise * 0.72
        return zb - (a - b) / (hw - b) * (zb - s["eave"]) if a >= b else s["ridge"] - a / b * (s["ridge"] - zb)
    return s["ridge"] - a / hw * rise


def hip_closed_at(s, p):
    """A hip roof's closed end (roof.closed, a party wall up to the ridge) at plan point p (houseGen.ts hipClosedAt)."""
    r = s["roof"]
    closed = r.get("closed") or []
    if r["form"] != "hip" or not closed:
        return False
    ax, c = r["axis"], r["center"]
    sv = (p[0] - c[0]) * ax[0] + (p[1] - c[1]) * ax[1]
    return any(sv * e >= r["length"] / 2 - 0.3 for e in closed)


def profile_breaks(s):
    hw = max(0.5, s["roof"]["width"] / 2)
    if s["roof"]["form"] == "gable" or (s["roof"]["form"] == "hip" and s["roof"].get("closed")):
        return [0.0]
    if s["roof"]["form"] == "gambrel":
        return [-hw * 0.55, 0.0, hw * 0.55]
    return []


def wall_top(s, p):
    r = s["roof"]
    if r["form"] == "flat":
        return s["eave"] + r["parapet"]
    ax, c = r["axis"], r["center"]
    t = (p[0] - c[0]) * -ax[1] + (p[1] - c[1]) * ax[0]
    if r["form"] == "hip":
        return profile_z(s, t) if hip_closed_at(s, p) else s["eave"]
    return profile_z(s, t)


# ------------------------------------------------------------------ the houses
class Houses:
    def __init__(self):
        self.walls = Buf(("col", "col2", "mlo", "mup", "split", "floorz", "fcol", "rnd"), uv="wall")
        self.roofs = Buf(("col", "rmat"), uv="roof")
        self.trim = Buf(("col",))
        self.glass = Buf(("col", "kind", "rnd", "ow", "oh"), uv="op")
        self.counts = {
            "houses": 0,
            "openings": 0,
            "porches": 0,
            "bays": 0,
            "chimneys": 0,
            "dormers": 0,
            "stoops": 0,
            "lidar": 0,
        }

    def objects(self, coll, mats):
        out = {}
        for k, b in (("walls", self.walls), ("roofs", self.roofs), ("trim", self.trim), ("glass", self.glass)):
            if b.f:
                out[k] = b.obj(f"house_{k}", mats[k], coll)
        return out

    # one spec
    def add(self, s, z0, H, near_r=110.0, sample=None):
        W, R, T, Gl = self.walls, self.roofs, self.trim, self.glass
        G = s["ground"] - z0
        base = s["groundLow"] - z0 - SINK
        ring = [tuple(p) for p in s["ring"]]
        n = len(ring)
        cx = sum(p[0] for p in ring) / n
        cy = sum(p[1] for p in ring) / n
        near = math.hypot(cx, cy) < near_r
        self.counts["houses"] += 1
        if s["source"].get("lidar"):
            self.counts["lidar"] += 1
        wl = s["wall"]
        lower = WALL_IDS.get(wl["mat"], 1)
        upper = WALL_IDS.get(wl["upper"], lower) if wl.get("upper") else lower
        split = G + s["floor"] + s["storeyH"] - 0.05 if wl.get("upper") else 1e6
        floor_z = G + s["floor"]
        c_low, c_up = lin(wl["color"]), lin(wl.get("upperColor") or wl["color"])
        trim_c, sash_c, door_c = lin(wl["trim"]), lin(wl["sash"]), lin(wl["door"])
        lintel_c = lin(wl["lintel"]) if wl.get("lintel") else None
        shut_c = lin(wl["shutters"]) if wl.get("shutters") else None
        found_c = lin(wl.get("foundation") or "#8d877c")
        masonry = wl["mat"] in ("brick", "stone", "concrete")
        depth = (0.13 if masonry else 0.08) if near else 0.02
        seed = float(s["seed"])

        def wa(col=c_low, mlo=lower, mup=upper, spl=split, fl=floor_z, col2=c_up):
            return {
                "col": col,
                "col2": col2,
                "mlo": float(mlo),
                "mup": float(mup),
                "split": float(spl),
                "floorz": float(fl),
                "fcol": found_c,
                "rnd": seed,
            }

        A_WALL = wa()
        chim_c = lin(wl["color"] if wl["mat"] == "brick" else "#86483a")
        A_BRICK = wa(col=chim_c, mlo=0, mup=0, spl=1e6, fl=-1e6, col2=chim_c)

        def uvw(uoff=0.0):
            return lambda uz: [(q[0] + uoff, q[1] - G) for q in uz]

        def trim(c):
            return {"col": c}

        def facade(f, contour, holes, a=A_WALL, uoff=0.0):
            tris = tess([contour] + holes) if holes else tess([contour])
            if not tris and holes:
                tris = tess([contour])
                holes = []
            allp = list(contour) + [p for h in holes for p in h]
            nn = (f[2][0], f[2][1], 0.0)
            for t in tris:
                W.tri(
                    [at(f, allp[i][0], 0, allp[i][1]) for i in t],
                    nn,
                    a,
                    [(allp[i][0] + uoff, allp[i][1] - G) for i in t],
                )

        rnd_i = [0]

        def rnd():
            rnd_i[0] += 1
            v = math.sin((seed * 1000 + rnd_i[0]) * 12.9898) * 43758.5453
            return v - math.floor(v)

        def opening(f, u, w, z0_, h, kind, r_, sill, a=A_WALL, col_reveal=None):
            o, d, nrm = f
            u0, u1, z1 = u - w / 2, u + w / 2, z0_ + h
            if near:
                ra = a
                W.quad(
                    [at(f, u0, 0, z0_), at(f, u0, -depth, z0_), at(f, u0, -depth, z1), at(f, u0, 0, z1)],
                    (d[0], d[1], 0),
                    ra,
                    [(u0 - G * 0, z0_ - G), (u0 + depth, z0_ - G), (u0 + depth, z1 - G), (u0, z1 - G)],
                )
                W.quad(
                    [at(f, u1, -depth, z0_), at(f, u1, 0, z0_), at(f, u1, 0, z1), at(f, u1, -depth, z1)],
                    (-d[0], -d[1], 0),
                    ra,
                    [(u1 - depth, z0_ - G), (u1, z0_ - G), (u1, z1 - G), (u1 - depth, z1 - G)],
                )
                W.quad(
                    [at(f, u0, 0, z1), at(f, u0, -depth, z1), at(f, u1, -depth, z1), at(f, u1, 0, z1)],
                    (0, 0, -1),
                    ra,
                    [(u0, z1 - G), (u0, z1 + depth - G), (u1, z1 + depth - G), (u1, z1 - G)],
                )
                if kind in (1, 2):
                    W.quad(
                        [at(f, u0, -depth, z0_), at(f, u0, 0, z0_), at(f, u1, 0, z0_), at(f, u1, -depth, z0_)],
                        (0, 0, 1),
                        ra,
                        [(u0, z0_ - depth - G), (u0, z0_ - G), (u1, z0_ - G), (u1, z0_ - depth - G)],
                    )
                else:
                    T.quad(
                        [at(f, u0, -depth, z0_), at(f, u0, 0, z0_), at(f, u1, 0, z0_), at(f, u1, -depth, z0_)],
                        (0, 0, 1),
                        trim(lintel_c or trim_c),
                    )
                if sill:
                    box(T, f, u0 - 0.06, u1 + 0.06, -0.01, 0.06, z0_ - 0.07, z0_, trim(lintel_c or trim_c), bottom=True)
                if lintel_c and kind != 2:
                    box(
                        T,
                        f,
                        u0 - 0.1,
                        u1 + 0.1,
                        -0.01,
                        0.015,
                        z1,
                        z1 + (0.22 if kind == 1 else 0.17),
                        trim(lintel_c),
                        bottom=True,
                    )
                elif not lintel_c and kind != 3:
                    box(T, f, u0 - 0.1, u0, -0.01, 0.025, z0_, z1 + 0.1, trim(trim_c))
                    box(T, f, u1, u1 + 0.1, -0.01, 0.025, z0_, z1 + 0.1, trim(trim_c))
                    box(T, f, u0 - 0.12, u1 + 0.12, -0.01, 0.035, z1, z1 + 0.14, trim(trim_c), bottom=True)
                if shut_c and kind in (0, 4) and h > 1.0:
                    sw = min(0.45, w * 0.5)
                    box(T, f, u0 - 0.06 - sw, u0 - 0.06, 0, 0.03, z0_, z1, trim(shut_c))
                    box(T, f, u1 + 0.06, u1 + 0.06 + sw, 0, 0.03, z0_, z1, trim(shut_c))
            dd = -depth if near else 0.015
            col = door_c if kind in (1, 2) else sash_c
            Gl.quad(
                [at(f, u0, dd, z0_), at(f, u1, dd, z0_), at(f, u1, dd, z1), at(f, u0, dd, z1)],
                (nrm[0], nrm[1], 0),
                {"col": col, "kind": float(kind), "rnd": r_, "ow": w, "oh": h},
                [(0, 0), (w, 0), (w, h), (0, h)],
            )
            self.counts["openings"] += 1

        # ---- facades
        for e in range(n):
            a, b = ring[e], ring[(e + 1) % n]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < 0.02:
                continue
            d = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            f = (a, d, (d[1], -d[0]))
            tops = [(0.0, G + wall_top(s, a)), (L, G + wall_top(s, b))]
            hip_c = s["roof"]["form"] == "hip" and bool(s["roof"].get("closed"))
            if s["roof"]["form"] in ("gable", "gambrel") or hip_c:
                ax_, c_ = s["roof"]["axis"], s["roof"]["center"]
                v = (-ax_[1], ax_[0])
                ta = (a[0] - c_[0]) * v[0] + (a[1] - c_[1]) * v[1]
                tb = (b[0] - c_[0]) * v[0] + (b[1] - c_[1]) * v[1]
                for br in profile_breaks(s):
                    if (ta - br) * (tb - br) < 0:
                        k = (br - ta) / (tb - ta)
                        pk = (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)
                        tops.append((L * k, G + (wall_top(s, pk) if hip_c else profile_z(s, br))))
            tops.sort(key=lambda q: q[0])
            contour = [(0.0, base), (L, base)] + list(reversed(tops))
            keep, holes = [], []
            for o in s["openings"]:
                if o["edge"] != e:
                    continue
                oz0, oz1 = G + o["z"], G + o["z"] + o["h"]
                if o["u"] - o["w"] / 2 < 0.05 or o["u"] + o["w"] / 2 > L - 0.05 or oz0 < base + 0.05:
                    continue
                if any(
                    abs(k_["u"] - o["u"]) < (k_["w"] + o["w"]) / 2 + 0.05
                    and G + k_["z"] < oz1
                    and G + k_["z"] + k_["h"] > oz0
                    for k_ in keep
                ):
                    continue
                keep.append(o)
                holes.append(
                    [
                        (o["u"] - o["w"] / 2, oz0),
                        (o["u"] + o["w"] / 2, oz0),
                        (o["u"] + o["w"] / 2, oz1),
                        (o["u"] - o["w"] / 2, oz1),
                    ]
                )
            facade(f, contour, holes)
            for o in keep:
                kind = 4 if o["kind"] == "window" and o.get("lites") == 6 else KIND_IDS.get(o["kind"], 0)
                opening(
                    f, o["u"], o["w"], G + o["z"], o["h"], kind, rnd(), o["kind"] in ("window", "attic", "basement")
                )
            if s["roof"]["form"] == "flat":
                top = G + s["eave"] + s["roof"]["parapet"]
                box(
                    T,
                    f,
                    0,
                    L,
                    -0.25,
                    0.04,
                    top - 0.02,
                    top + 0.06,
                    trim(lin("#8f877b") if wl["mat"] == "brick" else trim_c),
                )
                if s["roof"].get("cornice") and e == s.get("front"):
                    cc = lin(s["roof"]["corniceColor"])
                    box(T, f, -0.12, L + 0.12, -0.02, 0.42, top - 0.05, top + 0.24, trim(cc), bottom=True)
                    box(T, f, 0, L, -0.02, 0.06, top - 0.75, top - 0.05, trim(cc), bottom=True)
                    if near:
                        u = 0.25
                        while u < L - 0.1:
                            box(T, f, u - 0.06, u + 0.06, 0.06, 0.36, top - 0.45, top - 0.05, trim(cc), bottom=True)
                            u += 0.85

        # ---- roofs
        rf = s["roof"]
        roof_hex = roof_tint(rf["mat"], rf["color"], photo_colour(sample, ring), rf["form"] == "flat")
        roof_c = lin(roof_hex)
        rid = float(ROOF_IDS.get(rf["mat"], 0))
        ax_, center, form = rf["axis"], rf["center"], rf["form"]
        v = (-ax_[1], ax_[0])

        def to_st(p):
            dx, dy = p[0] - center[0], p[1] - center[1]
            return (dx * ax_[0] + dy * ax_[1], dx * v[0] + dy * v[1])

        def from_st(q):
            return (center[0] + ax_[0] * q[0] + v[0] * q[1], center[1] + ax_[1] * q[0] + v[1] * q[1])

        hl = max(0.5, rf["length"] / 2)
        hw = max(0.5, rf["width"] / 2)
        oh = rf["overhang"]
        gutter_c = lin("#3b3530") if wl["mat"] == "brick" and wl["trim"] != wl["sash"] else lin("#e6e3db")

        def fascia(p, q, out, hgt=0.2):
            T.quad([p, q, (q[0], q[1], q[2] - hgt), (p[0], p[1], p[2] - hgt)], (out[0], out[1], 0), trim(trim_c))
            el = math.hypot(q[0] - p[0], q[1] - p[1])
            if abs(p[2] - q[2]) < 0.03 and el > 1.5 and hgt >= 0.18:
                dd = ((q[0] - p[0]) / el, (q[1] - p[1]) / el)
                fr = ((p[0], p[1]), dd, out)
                box(T, fr, 0, el, 0, 0.13, p[2] - 0.17, p[2] - 0.03, trim(gutter_c), bottom=True)
                if near and el > 3:
                    x = q[0] - dd[0] * 0.12 + out[0] * 0.07
                    y = q[1] - dd[1] * 0.12 + out[1] * 0.07
                    wx, wy = x - out[0] * oh, y - out[1] * oh
                    box(
                        T,
                        ((wx, wy), dd, out),
                        -0.045,
                        0.045,
                        -0.02,
                        0.07,
                        float(H(wx, wy)) - 0.05,
                        p[2] - 0.15,
                        trim(gutter_c),
                    )
                    box(
                        T,
                        ((x, y), dd, out),
                        -0.045,
                        0.045,
                        -oh - 0.02,
                        0.02,
                        p[2] - 0.2,
                        p[2] - 0.12,
                        trim(gutter_c),
                        bottom=True,
                    )

        RA = {"col": roof_c, "rmat": rid}
        if form == "flat":
            z = G + s["eave"]
            for t in tess([ring]):
                R.tri([(ring[i][0], ring[i][1], z) for i in t], (0, 0, 1), RA, [(ring[i][0], ring[i][1]) for i in t])
        elif form == "hip":
            slope = (s["ridge"] - s["eave"]) / hw
            ext = max(0.0, hl - hw)
            # a closed end (party wall) carries the ridge right to its wall: no hip there, no overhang past it
            closed = s["roof"].get("closed") or []
            lo = -hl - 0.01 if -1 in closed else -ext
            hi = hl + 0.01 if 1 in closed else ext
            rp = []
            for p in ring:
                st = to_st(p)
                rp.append(from_st((max(lo, min(hi, st[0])), 0.0)))
            outr = []
            for p, r_ in zip(ring, rp, strict=False):
                dx, dy = p[0] - r_[0], p[1] - r_[1]
                l_ = math.hypot(dx, dy) or 1.0
                outr.append((p[0] + dx / l_ * oh, p[1] + dy / l_ * oh))
            ze, zr = G + s["eave"] - oh * slope, G + s["ridge"]
            sl = (hw + oh) * math.sqrt(1 + slope * slope)
            for i in range(n):
                j = (i + 1) % n
                A = (outr[i][0], outr[i][1], ze)
                B = (outr[j][0], outr[j][1], ze)
                RI = (rp[i][0], rp[i][1], zr)
                RJ = (rp[j][0], rp[j][1], zr)
                ea = math.hypot(B[0] - A[0], B[1] - A[1])
                if ea < 0.01:
                    continue
                nr = _cross(_sub(B, A), _sub(RJ, A))
                if abs(nr[2]) < 1e-12:
                    nr = _cross(_sub(B, A), _sub(RI, A))
                if nr[2] < 0:
                    nr = (-nr[0], -nr[1], -nr[2])
                # the closed end's face stands upright: the wall's gable fills it, no roofing and no gutter
                if closed and nr[2] < 0.05 * (math.sqrt(nr[0] ** 2 + nr[1] ** 2 + nr[2] ** 2) or 1.0):
                    continue
                if math.hypot(RI[0] - RJ[0], RI[1] - RJ[1]) < 0.02:
                    R.tri([A, B, RI], nr, RA, [(0, sl), (ea, sl), (ea / 2, 0)])
                else:
                    R.tri([A, B, RJ], nr, RA, [(0, sl), (ea, sl), (ea, 0)])
                    R.tri([A, RJ, RI], nr, RA, [(0, sl), (ea, 0), (0, 0)])
                od = ((B[1] - A[1]) / ea, -(B[0] - A[0]) / ea)
                outw = od if od[0] * (A[0] - cx) + od[1] * (A[1] - cy) >= 0 else (-od[0], -od[1])
                fascia(A, B, outw)
        else:
            ks, kt = (hl + oh) / hl, (hw + oh) / hw
            st = [(a_ * ks, b_ * kt) for a_, b_ in map(to_st, ring)]
            if area2(st) < 0:
                st = st[::-1]
            edges = [-math.inf] + profile_breaks(s) + [math.inf]
            for k in range(len(edges) - 1):
                pts, cut = clip_band(st, edges[k], edges[k + 1])
                if len(pts) < 3:
                    continue
                z3 = []
                for a_, b_ in pts:
                    p = from_st((a_, b_))
                    z3.append((p[0], p[1], G + profile_z(s, b_)))
                tA = -hw if edges[k] == -math.inf else edges[k]
                tB = hw if edges[k + 1] == math.inf else edges[k + 1]
                tm = (max(tA, -hw - oh) + min(tB, hw + oh)) / 2
                dzdt = (profile_z(s, tm + 0.01) - profile_z(s, tm - 0.01)) / 0.02
                nv = (-v[0] * dzdt, -v[1] * dzdt, 1.0)
                cosp = 1 / math.sqrt(1 + dzdt * dzdt)
                for t in tess([pts]):
                    R.tri([z3[i] for i in t], nv, RA, [(pts[i][0], abs(pts[i][1]) / cosp) for i in t])
                for i in range(len(pts)):
                    if cut[i]:
                        continue
                    j = (i + 1) % len(pts)
                    A, B = z3[i], z3[j]
                    el = math.hypot(B[0] - A[0], B[1] - A[1])
                    if el < 0.05:
                        continue
                    od = ((B[1] - A[1]) / el, -(B[0] - A[0]) / el)
                    fascia(A, B, od, 0.18)

        # ---- dormers
        if form == "gable" and s.get("dormers"):
            rise = s["ridge"] - s["eave"]

            def t_at(z):
                return (s["ridge"] - z) / rise * hw

            for dm in s["dormers"]:
                zb = s["eave"] + 0.45
                zt = zb + dm["h"] + 0.55
                if zt > s["ridge"] - 0.35:
                    zt = s["ridge"] - 0.35
                tf, tt = t_at(zb), t_at(zt)
                if tf - tt < 0.4:
                    continue
                zr_ = min(zt + dm["w"] / 2 * math.tan(math.radians(38)), s["ridge"] - 0.08)
                tr = t_at(zr_)
                sg = dm["side"]

                def P(sv, tv, z, sg=sg):
                    p = from_st((sv, sg * tv))
                    return (p[0], p[1], G + z)

                out = (v[0] * sg, v[1] * sg)
                dd = (-out[1], out[0])
                o0 = from_st((dm["s"], sg * tf))
                fr = ((o0[0] - dd[0] * dm["w"] / 2, o0[1] - dd[1] * dm["w"] / 2), dd, out)
                wh = min(dm["h"], zt - zb - 0.4)
                hz0 = G + zb + 0.25
                win_w = min(0.9, dm["w"] - 0.5)
                dcol = c_up if wl.get("upper") else c_low if wl["mat"] == "siding" else lin("#d9d4c8")
                da = wa(col=dcol, mlo=1, mup=1, spl=1e6, fl=-1e6, col2=dcol)
                hole = (
                    [
                        [
                            (dm["w"] / 2 - win_w / 2, hz0),
                            (dm["w"] / 2 + win_w / 2, hz0),
                            (dm["w"] / 2 + win_w / 2, hz0 + wh),
                            (dm["w"] / 2 - win_w / 2, hz0 + wh),
                        ]
                    ]
                    if wh > 0.4
                    else []
                )
                facade(
                    fr,
                    [(0, G + zb), (dm["w"], G + zb), (dm["w"], G + zt), (dm["w"] / 2, G + zr_), (0, G + zt)],
                    hole,
                    da,
                )
                if wh > 0.4:
                    opening(fr, dm["w"] / 2, win_w, hz0, wh, 0, rnd(), True, da)
                for e_ in (-1, 1):
                    sv = dm["s"] + e_ * dm["w"] / 2
                    nrm = (ax_[0] * e_, ax_[1] * e_, 0)
                    W.tri([P(sv, tf, zb), P(sv, tf, zt), P(sv, tt, zt)], nrm, da, [(tf, zb), (tf, zt), (tt, zt)])
                    ov = 0.12
                    q = [
                        P(sv + e_ * ov, tf + 0.15, zt - 0.06),
                        P(dm["s"], tf + 0.15, zr_),
                        P(dm["s"], tr, zr_),
                        P(sv + e_ * ov, tt - 0.05, zt - 0.06),
                    ]
                    nv = _cross(_sub(q[1], q[0]), _sub(q[3], q[0]))
                    if nv[2] < 0:
                        nv = (-nv[0], -nv[1], -nv[2])
                    R.quad(q, nv, RA, [(0, 0), (dm["w"] / 2, 0), (dm["w"] / 2, tf - tr), (0, tf - tt)])
                    fascia(q[0], q[1], out, 0.12)
                self.counts["dormers"] += 1

        # ---- chimney
        if s.get("chimney"):
            c = s["chimney"]
            f = ((c["at"][0] - ax_[0] * c["d"] / 2, c["at"][1] - ax_[1] * c["d"] / 2), tuple(ax_), v)
            z_low = G + (s["eave"] if form == "flat" else max(s["eave"], wall_top(s, c["at"]) - 0.6)) - 0.2
            z_top = G + c["top"]
            box(W, f, 0, c["d"], -c["w"] / 2, c["w"] / 2, z_low, z_top, A_BRICK, uvw())
            box(
                T,
                f,
                -0.05,
                c["d"] + 0.05,
                -c["w"] / 2 - 0.05,
                c["w"] / 2 + 0.05,
                z_top,
                z_top + 0.08,
                trim(lin("#6a655e")),
                bottom=True,
            )
            if near:
                box(
                    T, f, c["d"] / 2 - 0.1, c["d"] / 2 + 0.1, -0.1, 0.1, z_top + 0.08, z_top + 0.3, trim(lin("#4a3e36"))
                )
            self.counts["chimneys"] += 1

        # ---- porch
        if s.get("porch"):
            p = s["porch"]
            a, b = ring[p["edge"]], ring[(p["edge"] + 1) % n]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            d = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            f = (a, d, (d[1], -d[0]))
            deck, roof_z = G + p["deck"], G + p["roof"]
            gp = []
            for u in (p["u0"], (p["u0"] + p["u1"]) / 2, p["u1"]):
                q = at(f, u, p["depth"], 0)
                gp.append(float(H(q[0], q[1])))
            g_low = min(gp + [s["groundLow"] - z0]) - 0.3
            floor_c, lattice, col_c = lin("#8b857a"), lin("#575148"), trim_c
            box(T, f, p["u0"], p["u1"], 0, p["depth"], deck - 0.14, deck, trim(floor_c), bottom=True)
            box(
                T,
                f,
                p["u0"] + 0.05,
                p["u1"] - 0.05,
                0.02,
                p["depth"] - 0.06,
                g_low,
                deck - 0.14,
                trim(c_low if masonry else lattice),
            )
            cols = max(2, p["columns"])
            us = [p["u0"] + 0.16 + (p["u1"] - p["u0"] - 0.32) * k / (cols - 1) for k in range(cols)]
            thick = 0.34 if s.get("style") == "bungalow" else 0.2
            for u in us:
                box(
                    T,
                    f,
                    u - thick / 2,
                    u + thick / 2,
                    p["depth"] - 0.16 - thick / 2,
                    p["depth"] - 0.16 + thick / 2,
                    deck,
                    roof_z - 0.25,
                    trim(col_c),
                )
            box(
                T,
                f,
                p["u0"],
                p["u1"],
                p["depth"] - 0.32,
                p["depth"] - 0.02,
                roof_z - 0.3,
                roof_z - 0.05,
                trim(col_c),
                bottom=True,
            )
            su = p["stepsU"]
            for k in range(cols - 1):
                ua, ub = us[k] + thick / 2, us[k + 1] - thick / 2
                segs = [(ua, su - 0.7), (su + 0.7, ub)] if abs((ua + ub) / 2 - su) < 0.7 or ua < su < ub else [(ua, ub)]
                for x0, x1 in segs:
                    if x1 - x0 < 0.1:
                        continue
                    if masonry and wl["mat"] == "brick" and s.get("style") != "bungalow":
                        box(W, f, x0, x1, p["depth"] - 0.28, p["depth"] - 0.04, deck, deck + 0.85, A_WALL, uvw())
                        box(
                            T,
                            f,
                            x0 - 0.02,
                            x1 + 0.02,
                            p["depth"] - 0.3,
                            p["depth"] - 0.02,
                            deck + 0.85,
                            deck + 0.92,
                            trim(lin("#b0a898")),
                        )
                    else:
                        box(
                            T,
                            f,
                            x0,
                            x1,
                            p["depth"] - 0.2,
                            p["depth"] - 0.12,
                            deck + 0.84,
                            deck + 0.92,
                            trim(col_c),
                            bottom=True,
                        )
                        box(
                            T,
                            f,
                            x0,
                            x1,
                            p["depth"] - 0.19,
                            p["depth"] - 0.13,
                            deck + 0.08,
                            deck + 0.14,
                            trim(col_c),
                            bottom=True,
                        )
                        if near:
                            u = x0 + 0.12
                            while u < x1 - 0.05:
                                box(
                                    T,
                                    f,
                                    u - 0.02,
                                    u + 0.02,
                                    p["depth"] - 0.18,
                                    p["depth"] - 0.14,
                                    deck + 0.14,
                                    deck + 0.84,
                                    trim(col_c),
                                )
                                u += 0.14
            r0, r1 = roof_z + 0.3, roof_z - 0.02
            Dp = p["depth"] + 0.3
            q = [
                at(f, p["u0"] - 0.15, 0, r0),
                at(f, p["u0"] - 0.15, Dp, r1),
                at(f, p["u1"] + 0.15, Dp, r1),
                at(f, p["u1"] + 0.15, 0, r0),
            ]
            pm = float(ROOF_IDS["shingle"]) if rf["mat"] in ("slate", "tile") else rid
            R.quad(
                q,
                (f[2][0] * (r0 - r1), f[2][1] * (r0 - r1), Dp),
                {"col": roof_c, "rmat": pm},
                [(p["u0"], 0), (p["u0"], Dp), (p["u1"], Dp), (p["u1"], 0)],
            )
            T.quad(
                [
                    at(f, p["u0"] - 0.15, 0, r0 - 0.03),
                    at(f, p["u1"] + 0.15, 0, r0 - 0.03),
                    at(f, p["u1"] + 0.15, Dp, r1 - 0.03),
                    at(f, p["u0"] - 0.15, Dp, r1 - 0.03),
                ],
                (0, 0, -1),
                trim(col_c),
            )
            box(T, f, p["u0"] - 0.15, p["u1"] + 0.15, Dp - 0.04, Dp, r1 - 0.22, r1 + 0.02, trim(trim_c), bottom=True)
            q2 = at(f, su, p["depth"] + 0.6, 0)
            gd = float(H(q2[0], q2[1]))
            rise = deck - gd
            ns = max(1, min(14, round(rise / 0.18)))
            for k in range(ns - 1):
                box(
                    T,
                    f,
                    su - 0.6,
                    su + 0.6,
                    p["depth"] + k * 0.28,
                    p["depth"] + (k + 1) * 0.28,
                    gd - 0.2,
                    deck - rise * (k + 1) / ns,
                    trim(lin("#a39e95")),
                )
            self.counts["porches"] += 1

        # ---- bay window
        if s.get("bay"):
            by = s["bay"]
            a, b = ring[by["edge"]], ring[(by["edge"] + 1) % n]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            d = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            f = (a, d, (d[1], -d[0]))
            uA, uD = by["u"] - by["w"] / 2, by["u"] + by["w"] / 2
            plan = [(uA, 0), (uA + by["depth"], by["depth"]), (uD - by["depth"], by["depth"]), (uD, 0)]

            def PP(q):
                return (f[0][0] + f[1][0] * q[0] + f[2][0] * q[1], f[0][1] + f[1][1] * q[0] + f[2][1] * q[1])

            bz0, bz1 = G + by["z0"], G + by["z1"]
            urun = 0.0
            for k in range(3):
                p0, p1 = PP(plan[k]), PP(plan[k + 1])
                fl = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
                fd = ((p1[0] - p0[0]) / fl, (p1[1] - p0[1]) / fl)
                ff = (p0, fd, (fd[1], -fd[0]))
                ww = min(0.9 if k == 1 else 0.6, fl - 0.3)
                wins = by["windows"] if ww > 0.3 else []
                holes = [
                    [
                        (fl / 2 - ww / 2, G + wv["z"]),
                        (fl / 2 + ww / 2, G + wv["z"]),
                        (fl / 2 + ww / 2, G + wv["z"] + wv["h"]),
                        (fl / 2 - ww / 2, G + wv["z"] + wv["h"]),
                    ]
                    for wv in wins
                ]
                facade(ff, [(0, bz0), (fl, bz0), (fl, bz1), (0, bz1)], holes, A_WALL, urun)
                for wv in wins:
                    opening(ff, fl / 2, ww, G + wv["z"], wv["h"], 0, rnd(), True)
                box(T, ff, -0.02, fl + 0.02, -0.01, 0.05, bz1 - 0.28, bz1, trim(trim_c), bottom=True)
                urun += fl
            if by["z0"] > 0.2:
                qq = [(*PP(pp), bz0) for pp in plan]
                for t in tess([plan]):
                    T.tri([qq[i] for i in t], (0, 0, -1), trim(trim_c))
                box(T, f, uA + 0.15, uD - 0.15, 0, by["depth"] - 0.05, bz0 - 0.2, bz0, trim(trim_c), bottom=True)
            oh2, rise = 0.12, 0.55
            outp = [
                (uA - oh2, 0),
                (uA + by["depth"] - oh2 * 0.41, by["depth"] + oh2),
                (uD - by["depth"] + oh2 * 0.41, by["depth"] + oh2),
                (uD + oh2, 0),
            ]
            E = [(*PP(pp), bz1 + 0.02) for pp in outp]
            Wt = [(*PP((pp[0], 0)), bz1 + 0.02 + rise) for pp in (outp[1], outp[2])]
            pm = rid if rf["mat"] in ("slate", "tile", "metal") else float(ROOF_IDS["shingle"])
            BA = {"col": roof_c, "rmat": pm}

            def face(pts):
                nv = _cross(_sub(pts[1], pts[0]), _sub(pts[2], pts[0]))
                if nv[2] < 0:
                    nv = (-nv[0], -nv[1], -nv[2])
                uv = [(pp[0] - f[0][0], pp[1] - f[0][1]) for pp in pts]
                if len(pts) == 3:
                    R.tri(pts, nv, BA, uv)
                else:
                    R.quad(pts, nv, BA, uv)

            face([E[0], E[1], Wt[0]])
            face([E[1], E[2], Wt[1], Wt[0]])
            face([E[2], E[3], Wt[1]])
            for k in range(3):
                A_, B_ = E[k], E[k + 1]
                el = math.hypot(B_[0] - A_[0], B_[1] - A_[1])
                fascia(A_, B_, ((B_[1] - A_[1]) / el, -(B_[0] - A_[0]) / el), 0.14)
            self.counts["bays"] += 1

        # ---- stoop
        if s.get("stoop"):
            st_ = s["stoop"]
            a, b = ring[st_["edge"]], ring[(st_["edge"] + 1) % n]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            d = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            f = (a, d, (d[1], -d[0]))
            top = G + st_["top"]
            q = at(f, st_["u"], 1.0 + st_["steps"] * 0.28 * 0.5, 0)
            gd = min(float(H(q[0], q[1])), top - 0.1)
            sc = lin("#a7a29a")
            box(T, f, st_["u"] - st_["w"] / 2, st_["u"] + st_["w"] / 2, 0, 1.0, gd - 0.2, top - 0.02, trim(sc))
            re = (top - gd) / max(1, st_["steps"])
            for k in range(st_["steps"] - 1):
                box(
                    T,
                    f,
                    st_["u"] - st_["w"] / 2,
                    st_["u"] + st_["w"] / 2,
                    1.0 + k * 0.28,
                    1.0 + (k + 1) * 0.28,
                    gd - 0.2,
                    top - 0.02 - (k + 1) * re,
                    trim(sc),
                )
            self.counts["stoops"] += 1


# ------------------------------------------------------------------ materials (houseLook.ts in Cycles)
def materials(G):
    """Wall, roof, trim and glass materials. G is render_lot's shader-graph helper class."""

    def compare(g, a, b, eps=0.5):
        n = g.new("ShaderNodeMath", operation="COMPARE")
        g.put(n.inputs[0], a)
        g.put(n.inputs[1], b)
        n.inputs[2].default_value = eps
        return n.outputs[0]

    def mul(g, c, k):
        return g.mix(1.0, c, (k, k, k, 1), "MULTIPLY")

    def brick(g, vec, c1, c2, mortar, w, h, msize, off=0.5, freq=2, smooth=0.1, bias=0.0):
        br = g.new("ShaderNodeTexBrick", offset=off, offset_frequency=freq)
        g.put(br.inputs["Vector"], vec)
        g.put(br.inputs["Color1"], c1)
        g.put(br.inputs["Color2"], c2)
        g.put(br.inputs["Mortar"], mortar)
        br.inputs["Scale"].default_value = 1.0
        br.inputs["Mortar Size"].default_value = msize
        br.inputs["Mortar Smooth"].default_value = smooth
        br.inputs["Bias"].default_value = bias
        br.inputs["Brick Width"].default_value = w
        br.inputs["Row Height"].default_value = h
        return br.outputs["Color"], br.outputs["Fac"]

    # ---- walls
    m_wall = bpy.data.materials.new("house_wall")
    g = G(m_wall)
    _, c1 = g.attr("col")
    _, c2 = g.attr("col2")
    _, fcol = g.attr("fcol")
    mlo, _ = g.attr("mlo")
    mup, _ = g.attr("mup")
    split, _ = g.attr("split")
    floorz, _ = g.attr("floorz")
    rnd, _ = g.attr("rnd")
    geo = g.new("ShaderNodeNewGeometry")
    _, _, pz = g.xyz(geo.outputs["Position"])
    sel = g.math("GREATER_THAN", pz, split)
    base = g.mix(sel, c1, c2)
    mid = g.math("ADD", mlo, g.math("MULTIPLY", g.math("SUBTRACT", mup, mlo), sel))
    found = g.math("LESS_THAN", pz, g.math("SUBTRACT", floorz, 0.03))
    uvn = g.new("ShaderNodeUVMap", uv_map="wall")
    U, V, _ = g.xyz(uvn.outputs["UV"])
    Ur = g.math("ADD", U, g.math("MULTIPLY", rnd, 37.0))
    vec = g.comb(Ur, V, 0.0)
    pos = geo.outputs["Position"]
    # brick: running bond 0.215 x 0.0762 m courses
    bc, bm = brick(g, vec, mul(g, base, 0.8), mul(g, base, 1.12), lin("#a39b8e"), 0.215, 0.0762, 0.0095)
    clink = g.new("ShaderNodeTexWhiteNoise", noise_dimensions="3D")
    g.put(
        clink.inputs["Vector"],
        g.comb(
            g.math(
                "FLOOR",
                g.math(
                    "DIVIDE",
                    g.math("ADD", Ur, g.math("MULTIPLY", g.math("FLOOR", g.math("DIVIDE", V, 0.0762)), 0.1075)),
                    0.215,
                ),
            ),
            g.math("FLOOR", g.math("DIVIDE", V, 0.0762)),
            rnd,
        ),
    )
    bc = g.mix(g.math("MULTIPLY", g.math("GREATER_THAN", clink.outputs["Value"], 0.93), 0.6), bc, mul(g, base, 0.55))
    # siding (and log): laps with a shadow at the foot of each board
    expo = g.math("ADD", 0.178, g.math("MULTIPLY", compare(g, mid, 5.0), 0.082))
    lap = g.math("FRACT", g.math("DIVIDE", V, expo))
    shade = g.math("ADD", 0.68, g.math("MULTIPLY", g.smooth(0.0, 0.16, lap), 0.32))
    sc = g.mix(1.0, base, g.comb(shade, shade, shade), "MULTIPLY")
    # board and batten (designed cottages): a batten every 0.40 m
    bat = g.math("FRACT", g.math("DIVIDE", U, 0.40))
    batm = g.math("LESS_THAN", bat, 0.1625)
    bbc = g.mix(g.math("MULTIPLY", batm, 0.5), base, mul(g, base, 1.06))
    # stucco
    st = g.mix(
        1.0, base, g.comb(*([g.math("ADD", 0.88, g.math("MULTIPLY", g.noise(pos, 2.7, 3.0), 0.16))] * 3)), "MULTIPLY"
    )
    # coursed stone, and the foundation stone
    stc, stm = brick(
        g, vec, mul(g, base, 0.72), mul(g, base, 1.2), lin("#8a8478"), 0.55, 0.28, 0.018, off=0.37, freq=1, smooth=0.3
    )
    fdc, fdm = brick(
        g, vec, mul(g, fcol, 0.72), mul(g, fcol, 1.18), lin("#7d776c"), 0.5, 0.26, 0.016, off=0.41, freq=1, smooth=0.3
    )
    # concrete block
    blc, blm = brick(g, vec, mul(g, base, 0.95), mul(g, base, 1.03), mul(g, base, 0.78), 0.406, 0.2032, 0.008)
    isB, isS = compare(g, mid, 0.0), g.math("ADD", compare(g, mid, 1.0), compare(g, mid, 5.0))
    isSt, isBl, isBB = compare(g, mid, 3.0), compare(g, mid, 4.0), compare(g, mid, 6.0)
    col = st
    col = g.mix(isB, col, bc)
    col = g.mix(isS, col, sc)
    col = g.mix(isSt, col, stc)
    col = g.mix(isBl, col, blc)
    col = g.mix(isBB, col, bbc)
    col = g.mix(found, col, fdc)
    # height for the bump: mortar recessed, laps stepped, battens proud
    hb = g.math("MULTIPLY", isB, g.math("SUBTRACT", 1.0, bm))
    hs = g.math("MULTIPLY", isS, g.math("MULTIPLY", lap, 1.0))
    hst = g.math("MULTIPLY", isSt, g.math("SUBTRACT", 1.0, stm))
    hbl = g.math("MULTIPLY", isBl, g.math("SUBTRACT", 1.0, blm))
    hbb = g.math("MULTIPLY", isBB, batm)
    hgt = g.math("ADD", g.math("ADD", hb, hs), g.math("ADD", g.math("ADD", hst, hbl), hbb))
    hgt = g.mix(found, g.comb(hgt, hgt, hgt), g.comb(*([g.math("SUBTRACT", 1.0, fdm)] * 3)))
    lum = g.new("ShaderNodeRGBToBW")
    g.put(lum.inputs[0], hgt)
    # weathering: large patches, run-off streaks, dirt at the foot
    var = g.noise(pos, 0.3, 3.0)
    col = g.mix(g.math("MULTIPLY", var, 0.35), col, mul(g, col, 0.78))
    mp = g.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.4, 1.4, 0.07)
    g.put(mp.inputs["Vector"], pos)
    streak = g.smooth(0.5, 0.78, g.noise(mp.outputs[0], 1.0, 3.0))
    foot = g.math("SUBTRACT", 1.0, g.smooth(0.0, 1.1, V))
    dirt = g.math("ADD", g.math("MULTIPLY", foot, 0.35), g.math("MULTIPLY", streak, 0.12))
    col = g.mix(dirt, col, lin("#3b342c"))
    g.put(g.bsdf.inputs["Base Color"], col)
    g.put(g.bsdf.inputs["Roughness"], g.math("ADD", 0.82, g.math("MULTIPLY", isB, 0.08)))
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.32
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    bump.inputs["Distance"].default_value = 0.012
    g.put(bump.inputs["Height"], lum.outputs[0])
    g.put(g.bsdf.inputs["Normal"], bump.outputs[0])

    # ---- roofs
    m_roof = bpy.data.materials.new("house_roof")
    g = G(m_roof)
    _, c = g.attr("col")
    rm, _ = g.attr("rmat")
    uvn = g.new("ShaderNodeUVMap", uv_map="roof")
    U, V, _ = g.xyz(uvn.outputs["UV"])
    vec = g.comb(U, V, 0.0)
    tc = g.new("ShaderNodeTexCoord")
    pos = tc.outputs["Object"]
    shc, shm = brick(g, vec, mul(g, c, 0.82), mul(g, c, 1.1), mul(g, c, 0.55), 0.33, 0.143, 0.012, smooth=0.3)
    butt = g.math(
        "SUBTRACT", 1.0, g.math("MULTIPLY", g.smooth(0.8, 1.0, g.math("FRACT", g.math("DIVIDE", V, 0.143))), 0.36)
    )
    shc = g.mix(1.0, shc, g.comb(butt, butt, butt), "MULTIPLY")
    slc, slm = brick(g, vec, mul(g, c, 0.74), mul(g, c, 1.18), mul(g, c, 0.45), 0.24, 0.12, 0.014, smooth=0.2)
    butt2 = g.math(
        "SUBTRACT", 1.0, g.math("MULTIPLY", g.smooth(0.82, 1.0, g.math("FRACT", g.math("DIVIDE", V, 0.12))), 0.4)
    )
    slc = g.mix(1.0, slc, g.comb(butt2, butt2, butt2), "MULTIPLY")
    seam = g.math("FRACT", g.math("DIVIDE", U, 0.45))
    seam_hi = g.math("LESS_THAN", seam, 0.03)
    seam_sh = g.math("MULTIPLY", g.math("GREATER_THAN", seam, 0.03), g.math("LESS_THAN", seam, 0.07))
    mtc = g.mix(seam_hi, g.mix(seam_sh, c, mul(g, c, 0.75)), mul(g, c, 1.3))
    rlc = g.mix(
        1.0, c, g.comb(*([g.math("ADD", 0.86, g.math("MULTIPLY", g.noise(pos, 0.6, 3.0), 0.22))] * 3)), "MULTIPLY"
    )
    rlc = g.mix(g.math("MULTIPLY", g.smooth(0.6, 0.8, g.noise(pos, 0.25, 2.0)), 0.5), rlc, mul(g, rlc, 0.72))
    barrel = g.math(
        "ADD",
        0.75,
        g.math(
            "MULTIPLY", g.math("SINE", g.math("MULTIPLY", g.math("FRACT", g.math("DIVIDE", U, 0.24)), math.pi)), 0.35
        ),
    )
    tlc = g.mix(1.0, c, g.comb(barrel, barrel, barrel), "MULTIPLY")
    i_sl, i_mt, i_rl, i_tl = compare(g, rm, 1.0), compare(g, rm, 2.0), compare(g, rm, 3.0), compare(g, rm, 4.0)
    col = shc
    col = g.mix(i_sl, col, slc)
    col = g.mix(i_mt, col, mtc)
    col = g.mix(i_rl, col, rlc)
    col = g.mix(i_tl, col, tlc)
    patch = g.noise(pos, 0.35, 4.0, 0.6)
    col = g.mix(g.math("MULTIPLY", patch, 0.45), col, mul(g, col, 0.8))
    g.put(g.bsdf.inputs["Base Color"], col)
    g.put(g.bsdf.inputs["Roughness"], g.math("SUBTRACT", 0.82, g.math("MULTIPLY", i_mt, 0.42)))
    g.put(g.bsdf.inputs["Metallic"], g.math("MULTIPLY", i_mt, 0.55))
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.4
    h_ = g.math(
        "ADD",
        g.math(
            "MULTIPLY",
            g.math("SUBTRACT", 1.0, g.math("ADD", i_mt, g.math("ADD", i_rl, i_tl))),
            g.math(
                "ADD",
                g.math(
                    "MULTIPLY", g.math("SUBTRACT", 1.0, g.mix(i_sl, g.comb(shm, shm, shm), g.comb(slm, slm, slm))), 0.5
                ),
                0,
            ),
        ),
        g.math("ADD", g.math("MULTIPLY", i_mt, seam_hi), g.math("MULTIPLY", i_tl, barrel)),
    )
    hl_ = g.new("ShaderNodeRGBToBW")
    g.put(hl_.inputs[0], g.comb(h_, h_, h_))
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.4
    bump.inputs["Distance"].default_value = 0.01
    g.put(bump.inputs["Height"], hl_.outputs[0])
    g.put(g.bsdf.inputs["Normal"], bump.outputs[0])

    # ---- trim
    m_trim = bpy.data.materials.new("house_trim")
    g = G(m_trim)
    _, c = g.attr("col")
    tc = g.new("ShaderNodeTexCoord")
    c = g.mix(g.math("MULTIPLY", g.noise(tc.outputs["Object"], 1.5, 3.0), 0.25), c, mul(g, c, 0.85))
    g.put(g.bsdf.inputs["Base Color"], c)
    g.bsdf.inputs["Roughness"].default_value = 0.55
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.4

    # ---- glass, sashes and doors
    m_gl = bpy.data.materials.new("house_glass")
    g = G(m_gl)
    _, c = g.attr("col")
    kind, _ = g.attr("kind")
    r_, _ = g.attr("rnd")
    ow, _ = g.attr("ow")
    oh, _ = g.attr("oh")
    uvn = g.new("ShaderNodeUVMap", uv_map="op")
    X, Y, _ = g.xyz(uvn.outputs["UV"])
    isD, isG, isBs, is6, isP = (
        compare(g, kind, 1.0),
        compare(g, kind, 2.0),
        compare(g, kind, 3.0),
        compare(g, kind, 4.0),
        compare(g, kind, 5.0),
    )
    fr = g.math("SUBTRACT", 0.065, g.math("MULTIPLY", isBs, 0.025))
    fr = g.math("MULTIPLY", fr, g.math("SUBTRACT", 1.0, isP))
    edge = g.math(
        "MAXIMUM",
        g.math("MAXIMUM", g.math("LESS_THAN", X, fr), g.math("GREATER_THAN", X, g.math("SUBTRACT", ow, fr))),
        g.math("MAXIMUM", g.math("LESS_THAN", Y, fr), g.math("GREATER_THAN", Y, g.math("SUBTRACT", oh, fr))),
    )
    rail = g.math(
        "MULTIPLY",
        g.math("LESS_THAN", g.math("ABSOLUTE", g.math("SUBTRACT", Y, g.math("MULTIPLY", oh, 0.5))), 0.035),
        g.math("SUBTRACT", 1.0, g.math("MAXIMUM", isBs, isP)),
    )

    def bar(coord, at_, hw=0.013):
        return g.math("LESS_THAN", g.math("ABSOLUTE", g.math("SUBTRACT", coord, at_)), hw)

    munt = g.math(
        "MAXIMUM",
        g.math("MAXIMUM", bar(X, g.math("MULTIPLY", ow, 1 / 3)), bar(X, g.math("MULTIPLY", ow, 2 / 3))),
        g.math("MAXIMUM", bar(Y, g.math("MULTIPLY", oh, 0.25)), bar(Y, g.math("MULTIPLY", oh, 0.75))),
    )
    munt = g.math("MULTIPLY", munt, is6)
    paint_w = g.math("MAXIMUM", g.math("MAXIMUM", edge, rail), munt)
    # doors: all leaf, a lite in the top for about half of them
    lite = g.math(
        "MULTIPLY",
        g.math("MULTIPLY", g.math("GREATER_THAN", r_, 0.5), g.math("GREATER_THAN", Y, g.math("SUBTRACT", oh, 0.62))),
        g.math(
            "MULTIPLY",
            g.math("LESS_THAN", Y, g.math("SUBTRACT", oh, 0.14)),
            g.math("MULTIPLY", g.math("GREATER_THAN", X, 0.2), g.math("LESS_THAN", X, g.math("SUBTRACT", ow, 0.2))),
        ),
    )
    paint_d = g.math("SUBTRACT", 1.0, lite)
    paint = g.mix(g.math("MAXIMUM", isD, isG), g.comb(paint_w, paint_w, paint_w), g.comb(paint_d, paint_d, paint_d))
    pl = g.new("ShaderNodeRGBToBW")
    g.put(pl.inputs[0], paint)
    paint = pl.outputs[0]
    # door and garage panels as relief
    pan_d = g.math(
        "MULTIPLY",
        isD,
        g.math(
            "MULTIPLY",
            g.math("LESS_THAN", g.math("ABSOLUTE", g.math("SUBTRACT", X, g.math("MULTIPLY", ow, 0.5))), 0.04),
            1.0,
        ),
    )
    pan_g = g.math(
        "MULTIPLY", isG, g.math("LESS_THAN", g.math("FRACT", g.math("DIVIDE", Y, g.math("MULTIPLY", oh, 0.25))), 0.04)
    )
    relief = g.math("MAXIMUM", g.math("MAXIMUM", pan_d, pan_g), g.math("MULTIPLY", edge, g.math("MAXIMUM", isD, isG)))
    # paint BSDF
    pb = g.bsdf
    g.put(pb.inputs["Base Color"], c)
    pb.inputs["Roughness"].default_value = 0.42
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.5
    bump.inputs["Distance"].default_value = 0.01
    g.put(bump.inputs["Height"], g.math("SUBTRACT", 1.0, relief))
    g.put(pb.inputs["Normal"], bump.outputs[0])
    # glass: dark interior, some blinds and curtains, sky in the reflection
    gb = g.new("ShaderNodeBsdfPrincipled")
    wn = g.new("ShaderNodeTexWhiteNoise", noise_dimensions="1D")
    g.put(wn.inputs["W"], g.math("MULTIPLY", r_, 7.31))
    r2 = wn.outputs["Value"]
    interior = g.mix(r2, lin("#14181b"), lin("#3a3f42"))
    blind = g.math(
        "MULTIPLY",
        g.math("GREATER_THAN", r_, 0.6),
        g.math("GREATER_THAN", Y, g.math("MULTIPLY", oh, g.math("SUBTRACT", 1.0, g.math("MULTIPLY", r2, 0.55)))),
    )
    blind = g.math("MULTIPLY", blind, g.math("SUBTRACT", 1.0, isD))
    curtain = g.math(
        "MULTIPLY",
        g.math("LESS_THAN", r_, 0.22),
        g.math(
            "MAXIMUM",
            g.math("LESS_THAN", X, g.math("MULTIPLY", ow, 0.22)),
            g.math("GREATER_THAN", X, g.math("MULTIPLY", ow, 0.78)),
        ),
    )
    interior = g.mix(blind, interior, lin("#b8b0a2"))
    interior = g.mix(curtain, interior, g.mix(r2, lin("#8c7f6e"), lin("#d4cbbb")))
    g.put(gb.inputs["Base Color"], interior)
    g.put(gb.inputs["Roughness"], g.math("ADD", 0.03, g.math("MULTIPLY", g.math("MAXIMUM", blind, curtain), 0.5)))
    gb.inputs["IOR"].default_value = 1.52
    gb.inputs["Specular IOR Level"].default_value = 0.75
    mix = g.new("ShaderNodeMixShader")
    g.put(mix.inputs[0], paint)
    g.L.new(gb.outputs[0], mix.inputs[1])
    g.L.new(pb.outputs[0], mix.inputs[2])
    out = g.N["Material Output"]
    g.L.new(mix.outputs[0], out.inputs["Surface"])
    return {"walls": m_wall, "roofs": m_roof, "trim": m_trim, "glass": m_gl}


# ------------------------------------------------------------------ the designed cottage and the ghost
SIDING_TEX = {
    "brick": 0,
    "lap": 1,
    "shingle": 1,
    "clapboard": 1,
    "stucco": 2,
    "stone": 3,
    "block": 4,
    "board": 6,
    "panel": 2,
}
ROOF_TEX = {"shingle": 0, "asphalt": 0, "slate": 1, "seam": 2, "metal": 2, "membrane": 3, "tile": 4}
DESIGN_TO_MODEL = {
    "x": {"front": "front", "back": "back", "left": "left", "right": "right"},
    "y": {"front": "left", "back": "right", "right": "front", "left": "back"},
}


def ridge_along(ext):
    f = ext["roof"]["form"]
    if f == "hip":
        return "x" if ext["w"] >= ext["d"] else "y"
    if f == "flat":
        return "x"
    return ext["roof"]["ridgeAxis"]


def designed_cottage(ext, ring_xy, H, mats, coll_name="cottage", ghost=None):
    """The Design Studio cottage on its box (cottageMesh.ts with `exterior`). ring_xy: the box's corners in the still's
    frame, ordered front wall first (adu_box.mts exterior_ring). Returns (collection, facts). ghost: a material to
    draw everything in (a box that does not fit)."""
    PL, ROOF_T, CAP_H, FOOTING, WALK = 0.6 * FT, 0.17, 0.045, 0.25, 0.3
    coll = bpy.data.collections.new(coll_name)
    bpy.context.scene.collection.children.link(coll)
    O, P1, P3 = np.array(ring_xy[0]), np.array(ring_xy[1]), np.array(ring_xy[3])  # noqa: E741 (O: the origin corner)
    U, V = P1 - O, P3 - O
    lu, lv = float(np.hypot(*U)), float(np.hypot(*V))
    F, Dv, f0 = U, V, O
    if U[0] * V[1] - U[1] * V[0] < 0:
        f0, F, Dv = P1, -U, V
    if ridge_along(ext) == "x":
        A, B, L, Wd, base = F, Dv, lu, lv, f0
    else:
        A, B, L, Wd, base = Dv, -F, lv, lu, f0 + F
    A, B = A / np.hypot(*A), B / np.hypot(*B)
    form = ext["roof"]["form"]
    floor = PL
    OH = max(0.0, min(1.2, ext["roof"]["overhang"]))
    eave = floor + ext["eave"]
    k = 0.0 if form == "flat" else math.tan(math.radians(min(60, max(0, ext["roof"]["pitchDeg"]))))
    if form == "gable":
        ridge = eave + k * Wd / 2 + ROOF_T + CAP_H
    elif form == "hip":
        ridge = eave + k * min(L, Wd) / 2 + ROOF_T
    elif form == "shed":
        ridge = eave + k * (Wd + OH) + ROOF_T
    else:
        ridge = eave + ROOF_T

    def P2(a, b):
        return base + A * a + B * b

    ss = np.linspace(0, 1, 5)
    samp = [P2(s_ * L, t_ * Wd) for s_ in ss for t_ in ss]
    gv = H([p[0] for p in samp], [p[1] for p in samp])
    corners = [P2(0, 0), P2(L, 0), P2(L, Wd), P2(0, Wd)]
    gc = H([p[0] for p in corners], [p[1] for p in corners])
    grade = float(max(gv.max(), gc.max()))
    low = float(min(gv.min(), gc.min()))
    bottom = (low - grade) - FOOTING

    def W3(a, b, z):
        p = P2(a, b)
        return (float(p[0]), float(p[1]), grade + z)

    def dirw(a, b):
        v_ = A * a + B * b
        return (float(v_[0]), float(v_[1]), 0.0)

    def under(dd):
        return eave + k * dd

    def top(dd):
        return under(dd) + ROOF_T

    gable_top = under(Wd / 2)
    col = ext["colors"]
    sid = float(SIDING_TEX.get(col.get("sidingTex", "lap"), 1))
    rmat = float(ROOF_TEX.get(col.get("roofTex", "shingle"), 0))
    c_wall, c_roof, c_trim = lin(col["siding"]), lin(col["roof"]), lin(col["trim"])
    c_conc = lin("#b9b5ac")
    hs = Houses()
    Wb, Rb, Tb, Gb = hs.walls, hs.roofs, hs.trim, hs.glass
    WA = {
        "col": c_wall,
        "col2": c_wall,
        "mlo": sid,
        "mup": sid,
        "split": 1e6,
        "floorz": -1e6,
        "fcol": c_conc,
        "rnd": 0.37,
    }
    walls = {
        "front": (L, lambda s_, t_, d_: (s_, -d_, t_), (0, -1)),
        "back": (L, lambda s_, t_, d_: (L - s_, Wd + d_, t_), (0, 1)),
        "left": (Wd, lambda s_, t_, d_: (-d_, Wd - s_, t_), (-1, 0)),
        "right": (Wd, lambda s_, t_, d_: (L + d_, s_, t_), (1, 0)),
    }

    def b_of(wid, s_):
        return 0 if wid == "front" else Wd if wid == "back" else Wd - s_ if wid == "left" else s_

    def top_at(wid, s_):
        if form in ("hip", "flat"):
            return eave
        b_ = b_of(wid, s_)
        if form == "shed":
            return under(b_)
        return under(min(b_, Wd - b_)) if wid in ("left", "right") else eave

    def siding_at(a, b):
        g_ = float(H(*P2(a, b)[:2])) - grade
        return max(bottom, min(floor, g_ + WALK))

    # openings
    mp = DESIGN_TO_MODEL[ridge_along(ext)]
    ops = []
    main_idx = next(
        (
            i
            for i, q in enumerate(ext["openings"])
            if q["wall"] == "front" and q["kind"] != "window" and q["sill"] < 0.3
        ),
        0,
    )
    for i, q in enumerate(ext["openings"]):
        wid = mp[q["wall"]]
        ln = walls[wid][0]
        dlen = ext["w"] if q["wall"] in ("front", "back") else ext["d"]
        c_ = q["t"] * ln / dlen if dlen > 0 else q["t"]
        width = min(q["width"], ln - 0.24)
        if width < 0.2:
            continue
        s0 = min(ln - 0.12 - width, max(0.12, c_ - width / 2))
        door = q["kind"] != "window"
        t0 = floor + q["sill"] + (0.01 if door and q["sill"] < 0.05 else 0)
        t1 = floor + q["sill"] + q["height"]
        if not (t1 > t0 + 0.2 and t1 < min(top_at(wid, s0), top_at(wid, s0 + width)) - 0.06):
            continue
        ops.append(
            {
                "wall": wid,
                "s0": s0,
                "s1": s0 + width,
                "t0": t0,
                "t1": t1,
                "door": door,
                "type": q.get("type", ""),
                "main": door and i == main_idx,
            }
        )
    if not any(o["main"] for o in ops):
        for o in ops:
            if o["door"] and o["t0"] < floor + 0.3:
                o["main"] = True
                break

    # plinth
    def bx(buf, a0, a1, b0, b1, z0, z1, attrs, uv=False):
        f = ((float(base[0]), float(base[1])), (float(A[0]), float(A[1])), (float(B[0]), float(B[1])))
        # a frame with u = a, w = b (not a wall frame: w runs along B)
        o_ = f[0]

        def c(a, b, z):
            return (o_[0] + A[0] * a + B[0] * b, o_[1] + A[1] * a + B[1] * b, grade + z)

        fs = [
            ([c(a0, b0, z1), c(a1, b0, z1), c(a1, b1, z1), c(a0, b1, z1)], (0, 0, 1)),
            ([c(a0, b0, z0), c(a1, b0, z0), c(a1, b0, z1), c(a0, b0, z1)], dirw(0, -1)),
            ([c(a1, b1, z0), c(a0, b1, z0), c(a0, b1, z1), c(a1, b1, z1)], dirw(0, 1)),
            ([c(a0, b1, z0), c(a0, b0, z0), c(a0, b0, z1), c(a0, b1, z1)], dirw(-1, 0)),
            ([c(a1, b0, z0), c(a1, b1, z0), c(a1, b1, z1), c(a1, b0, z1)], dirw(1, 0)),
            ([c(a0, b0, z0), c(a0, b1, z0), c(a1, b1, z0), c(a1, b0, z0)], (0, 0, -1)),
        ]
        for p, n_ in fs:
            buf.quad(p, n_, attrs, [(q_[0], q_[2]) for q_ in p] if uv else None)

    CONC = {"col": c_conc}
    TR = {"col": c_trim}
    bx(Tb, 0.02, L - 0.02, 0.02, Wd - 0.02, bottom, floor, CONC)
    # walls
    for wid, (ln, mapf, out) in walls.items():
        a0_, b0_, _ = mapf(0, 0, 0)
        a1_, b1_, _ = mapf(ln, 0, 0)
        z0, z1 = siding_at(a0_, b0_), siding_at(a1_, b1_)
        if form == "gable" and wid in ("left", "right"):
            contour = [(0, z0), (Wd, z1), (Wd, eave), (Wd / 2, gable_top), (0, eave)]
        else:
            contour = [(0, z0), (ln, z1), (ln, top_at(wid, ln)), (0, top_at(wid, 0))]
        holes = [
            [(o["s0"], o["t0"]), (o["s1"], o["t0"]), (o["s1"], o["t1"]), (o["s0"], o["t1"])]
            for o in ops
            if o["wall"] == wid
        ]
        tris = tess([contour] + holes)
        allp = contour + [p for h in holes for p in h]
        nn = dirw(*out)
        for t in tris:
            Wb.tri(
                [W3(*mapf(allp[i][0], allp[i][1], 0)[:2], allp[i][1]) for i in t],
                nn,
                WA,
                [(allp[i][0], allp[i][1] - z0 * 0) for i in t],
            )
    # corner boards
    for a, b, sa, sb in ((0, 0, 1, 1), (L, 0, -1, 1), (L, Wd, -1, -1), (0, Wd, 1, -1)):
        ct = under(b) if form == "shed" else eave
        bx(
            Tb,
            min(a - sa * 0.035, a + sa * 0.11),
            max(a - sa * 0.035, a + sa * 0.11),
            min(b - sb * 0.035, b + sb * 0.11),
            max(b - sb * 0.035, b + sb * 0.11),
            siding_at(a, b),
            ct,
            TR,
        )
    # openings: trim frame, then glass / door set back
    fw, fo, fi, inset = 0.075, 0.045, -0.13, -0.085
    door_xy, door_out, stair_reach = None, None, 1.5
    for o in ops:
        ln, mapf, out = walls[o["wall"]]
        nn = dirw(*out)

        def P(s_, t_, d_, mapf=mapf):
            a, b, z = mapf(s_, t_, d_)
            return W3(a, b, z)

        def box_on(buf, s0, s1, t0, t1, d0, d1, attrs, mapf=mapf, out=out):
            pts = [
                P(s0, t0, d0),
                P(s1, t0, d0),
                P(s1, t0, d1),
                P(s0, t0, d1),
                P(s0, t1, d0),
                P(s1, t1, d0),
                P(s1, t1, d1),
                P(s0, t1, d1),
            ]
            alongv = dirw(*np.array(mapf(1, 0, 0)[:2]) - np.array(mapf(0, 0, 0)[:2]))
            fcs = [
                ((4, 5, 6, 7), (0, 0, 1)),
                ((0, 1, 2, 3), (0, 0, -1)),
                ((2, 3, 7, 6), dirw(*out)),
                ((0, 1, 5, 4), tuple(-x for x in dirw(*out))),
                ((1, 2, 6, 5), alongv),
                ((0, 3, 7, 4), tuple(-x for x in alongv)),
            ]
            for idx, n_ in fcs:
                buf.quad([pts[i] for i in idx], n_, attrs)

        mid = (o["s0"] + o["s1"]) / 2
        ww, wh = o["s1"] - o["s0"], o["t1"] - o["t0"]
        on_ground = o["door"] and o["t0"] < floor + 0.3
        box_on(Tb, o["s0"] - fw, o["s0"], o["t0"] - (0 if o["door"] else fw), o["t1"] + fw, fi, fo, TR)
        box_on(Tb, o["s1"], o["s1"] + fw, o["t0"] - (0 if o["door"] else fw), o["t1"] + fw, fi, fo, TR)
        box_on(Tb, o["s0"], o["s1"], o["t1"], o["t1"] + fw, fi, fo, TR)
        typ = o["type"] or ""
        glazed = o["door"] and (
            any(x in typ for x in ("slider", "french", "bifold", "glass", "double")) or not typ.startswith("door.")
        )
        if not o["door"]:
            box_on(Tb, o["s0"], o["s1"], o["t0"] - fw, o["t0"], fi, fo, TR)
            box_on(Tb, o["s0"] - fw - 0.04, o["s1"] + fw + 0.04, o["t0"] - fw - 0.045, o["t0"] - fw, fi, fo + 0.05, TR)
            kind = (
                4.0
                if typ == "window.grid"
                else 5.0
                if typ in ("window.picture", "window.casement", "window.awning", "window.slider")
                else 0.0
            )
            if typ in ("window.casement", "window.slider"):
                nb = max(1, round(ww / 0.9))
                for i in range(1, nb):
                    sx = o["s0"] + ww * i / nb
                    box_on(Tb, sx - 0.03, sx + 0.03, o["t0"], o["t1"], inset, inset + 0.03, TR)
            if typ == "window.awning":
                tz = o["t0"] + wh * 0.62
                box_on(Tb, o["s0"], o["s1"], tz - 0.025, tz + 0.025, inset, inset + 0.04, TR)
        elif glazed:
            kind = 5.0
            nb = max(2, round(ww / 0.8)) if "bifold" in typ else 2 if ww > 1.1 else 1
            for i in range(1, nb):
                sx = o["s0"] + ww * i / nb
                box_on(Tb, sx - 0.04, sx + 0.04, o["t0"], o["t1"], inset, inset + 0.03, TR)
            box_on(Tb, o["s0"], o["s1"], o["t0"], o["t0"] + 0.12, inset, inset + 0.04, TR)
        else:
            kind = 1.0
        gcol = c_trim if kind != 1.0 else lin("#3d4a52")
        q = [
            P(o["s0"], o["t0"], inset),
            P(o["s1"], o["t0"], inset),
            P(o["s1"], o["t1"], inset),
            P(o["s0"], o["t1"], inset),
        ]
        Gb.quad(
            q,
            nn,
            {"col": gcol, "kind": kind, "rnd": 0.55 if kind == 1.0 else (mid * 0.37) % 1, "ow": ww, "oh": wh},
            [(0, 0), (ww, 0), (ww, wh), (0, wh)],
        )
        # reveal faces in the wall material
        for s_, nd in ((o["s0"], 1), (o["s1"], -1)):
            Wb.quad(
                [P(s_, o["t0"], 0), P(s_, o["t0"], inset), P(s_, o["t1"], inset), P(s_, o["t1"], 0)],
                tuple(nd * x for x in dirw(*(np.array(mapf(1, 0, 0)[:2]) - np.array(mapf(0, 0, 0)[:2])))),
                WA,
                [(s_, o["t0"]), (s_ + 0.08, o["t0"]), (s_ + 0.08, o["t1"]), (s_, o["t1"])],
            )
        Wb.quad(
            [P(o["s0"], o["t1"], 0), P(o["s0"], o["t1"], inset), P(o["s1"], o["t1"], inset), P(o["s1"], o["t1"], 0)],
            (0, 0, -1),
            WA,
            [(o["s0"], o["t1"]), (o["s0"], o["t1"] + 0.08), (o["s1"], o["t1"] + 0.08), (o["s1"], o["t1"])],
        )
        if on_ground:
            sw = max(2.5 * FT, ww / 2 + 0.25)
            gfront = (
                float(
                    min(
                        H(
                            *[
                                np.array([P(mid + dx, 0, dd)[i] for dx in (-sw, 0, sw) for dd in (0.3, 1.0)])
                                for i in (0, 1)
                            ]
                        )
                    )
                )
                - grade
            )
            box_on(Tb, mid - sw, mid + sw, min(bottom, gfront - 0.2), floor - 0.03, 0.04, 0.04 + 3.5 * FT, CONC)
            # steps down to the ground in front, if it falls away
            zt, dd = floor - 0.03, 0.04 + 3.5 * FT
            for _ in range(12):
                p = P(mid, 0, dd + 0.14)
                g_ = float(H(p[0], p[1])) - grade
                if zt - 0.18 <= g_ + 0.06:
                    break
                zt -= 0.18
                box_on(Tb, mid - sw + 0.1, mid + sw - 0.1, g_ - 0.2, zt, dd, dd + 0.28, CONC)
                dd += 0.28
            if o["main"] or door_xy is None:
                pp = P(mid, 0, 0)
                door_xy, door_out = [pp[0], pp[1]], list(dirw(*out)[:2])
                stair_reach = dd
    # roof
    a0, a1 = -OH, L + OH
    RA = {"col": c_roof, "rmat": rmat}

    def slab(c8, roof_top=True):
        # c8: 8 (a, b, z) corners, bottom 0-3, top 4-7; top face roofing, the rest trim
        pts = [W3(*c_) for c_ in c8]
        nt = _cross(_sub(pts[5], pts[4]), _sub(pts[7], pts[4]))
        if nt[2] < 0:
            nt = (-nt[0], -nt[1], -nt[2])
        Rb.quad([pts[4], pts[5], pts[6], pts[7]], nt, RA, [(c8[i][0], c8[i][1]) for i in (4, 5, 6, 7)])
        cen = np.mean(np.array(pts), axis=0)
        for idx in ((0, 1, 2, 3), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            fp = [pts[i] for i in idx]
            fc = np.mean(np.array(fp), axis=0)
            n_ = tuple(fc - cen)
            Tb.quad(fp, n_, TR)

    if form == "gable":
        for side in (0, 1):

            def bat(dd, side=side):
                return dd if side == 0 else Wd - dd

            slab(
                [
                    (a0, bat(-OH), under(-OH)),
                    (a1, bat(-OH), under(-OH)),
                    (a1, bat(Wd / 2), under(Wd / 2)),
                    (a0, bat(Wd / 2), under(Wd / 2)),
                    (a0, bat(-OH), top(-OH)),
                    (a1, bat(-OH), top(-OH)),
                    (a1, bat(Wd / 2), top(Wd / 2)),
                    (a0, bat(Wd / 2), top(Wd / 2)),
                ]
            )
        cw = 0.11
        ce = top(Wd / 2 - cw)
        sec = [
            (Wd / 2 - cw, ce - 0.01),
            (Wd / 2 - cw, ce + 0.02),
            (Wd / 2, ridge),
            (Wd / 2 + cw, ce + 0.02),
            (Wd / 2 + cw, ce - 0.01),
        ]
        for i in range(len(sec) - 1):
            (b0, z0), (b1, z1) = sec[i], sec[i + 1]
            Rb.quad(
                [W3(a0, b0, z0), W3(a1, b0, z0), W3(a1, b1, z1), W3(a0, b1, z1)],
                (*dirw(0, (b0 + b1) / 2 - Wd / 2)[:2], (z0 + z1) / 2 - ce),
                RA,
            )
    elif form == "shed":
        b0, b1 = -OH, Wd + OH
        slab(
            [
                (a0, b0, under(b0)),
                (a1, b0, under(b0)),
                (a1, b1, under(b1)),
                (a0, b1, under(b1)),
                (a0, b0, top(b0)),
                (a1, b0, top(b0)),
                (a1, b1, top(b1)),
                (a0, b1, top(b1)),
            ]
        )
    elif form == "hip":
        h = min(L, Wd) / 2
        zo, zr = top(-OH), top(h)
        c0, c1, c2, c3 = (a0, -OH), (a1, -OH), (a1, Wd + OH), (a0, Wd + OH)
        r0 = (h, Wd / 2) if Wd <= L else (L / 2, h)
        r1 = (L - h, Wd / 2) if Wd <= L else (L / 2, Wd - h)
        fl = (
            [[c0, c1, r1, r0], [c1, c2, r1], [c2, c3, r0, r1], [c3, c0, r0]]
            if Wd <= L
            else [[c0, c1, r0], [c1, c2, r1, r0], [c2, c3, r1], [c3, c0, r0, r1]]
        )
        for fpts in fl:
            pts = [W3(p[0], p[1], zo if p in (c0, c1, c2, c3) else zr) for p in fpts]
            nt = _cross(_sub(pts[1], pts[0]), _sub(pts[2], pts[0]))
            if nt[2] < 0:
                nt = (-nt[0], -nt[1], -nt[2])
            uv = [(p[0], p[1]) for p in fpts]
            if len(pts) == 3:
                Rb.tri(pts, nt, RA, uv)
                Tb.tri([(p[0], p[1], p[2] - ROOF_T) for p in pts], (0, 0, -1), TR)
            else:
                Rb.quad(pts, nt, RA, uv)
                Tb.quad([(p[0], p[1], p[2] - ROOF_T) for p in pts], (0, 0, -1), TR)
        rr = [c0, c1, c2, c3]
        for i in range(4):
            p, q = rr[i], rr[(i + 1) % 4]
            out = [(0, -1), (1, 0), (0, 1), (-1, 0)][i]
            Tb.quad([W3(*p, zo - ROOF_T), W3(*q, zo - ROOF_T), W3(*q, zo), W3(*p, zo)], dirw(*out), TR)
    else:
        zt = eave + ROOF_T
        slab(
            [
                (a0, -OH, eave),
                (a1, -OH, eave),
                (a1, Wd + OH, eave),
                (a0, Wd + OH, eave),
                (a0, -OH, zt),
                (a1, -OH, zt),
                (a1, Wd + OH, zt),
                (a0, Wd + OH, zt),
            ]
        )
    hmats = mats if ghost is None else {k: ghost for k in mats}
    objs = hs.objects(coll, hmats)
    if door_xy is None:
        pp = W3(L / 2, 0, 0)
        door_xy, door_out, stair_reach = [pp[0], pp[1]], list(dirw(0, -1)[:2]), 1.5
    cen = P2(L / 2, Wd / 2)
    facts = {
        "length_m": L,
        "width_m": Wd,
        "grade_m": grade,
        "low_m": low,
        "drop_m": grade - low,
        "eave_m": eave,
        "ridge_m": ridge,
        "floor_m": floor,
        "corners": [[float(c[0]), float(c[1])] for c in corners],
        "centre": [float(cen[0]), float(cen[1])],
        "door_xy": door_xy,
        "out": door_out,
        "A": [float(A[0]), float(A[1])],
        "stair_reach_m": stair_reach,
        "designed": True,
        "roof_form": form,
        "openings": len(ops),
    }
    return coll, facts, objs


def ghost_material():
    """A unit that does not fit: see-through red (siteLayers SITE_MISS #b54a4a), as the live view's ghost."""
    m = bpy.data.materials.new("miss_ghost")
    m.use_nodes = True
    t = m.node_tree
    b = t.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin("#b54a4a"), 1)
    b.inputs["Roughness"].default_value = 0.5
    b.inputs["Alpha"].default_value = 0.42
    b.inputs["Emission Color"].default_value = (*lin("#e11d48"), 1)
    b.inputs["Emission Strength"].default_value = 0.15
    return m


def ghost_edges(ring_xy, grade, eave, ridge, gable_long=True, coll=None, width=0.05):
    """Solid red edges of the ghost box (outline on the ground, corners, eaves, gable rakes), so the miss reads from
    far away."""
    m = bpy.data.materials.new("miss_edge")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin("#e11d48"), 1)
    b.inputs["Emission Color"].default_value = (*lin("#e11d48"), 1)
    b.inputs["Emission Strength"].default_value = 0.6
    buf = Buf(("col",))
    r = [np.array(p, float) for p in ring_xy[:4]]
    segs = []
    for i in range(4):
        p, q = r[i], r[(i + 1) % 4]
        segs.append(((*p, grade + 0.03), (*q, grade + 0.03)))
        segs.append(((*p, grade + eave), (*q, grade + eave)))
        segs.append(((*p, grade), (*p, grade + eave)))
    # ridge along the long side
    e01, e12 = np.hypot(*(r[1] - r[0])), np.hypot(*(r[2] - r[1]))
    if e01 >= e12:
        m0, m1 = (r[0] + r[3]) / 2, (r[1] + r[2]) / 2
        gab = [(r[0], m0, r[3]), (r[1], m1, r[2])]
    else:
        m0, m1 = (r[0] + r[1]) / 2, (r[3] + r[2]) / 2
        gab = [(r[0], m0, r[1]), (r[3], m1, r[2])]
    segs.append(((*m0, grade + ridge), (*m1, grade + ridge)))
    for a_, mm, b_ in gab:
        segs.append(((*a_, grade + eave), (*mm, grade + ridge)))
        segs.append(((*mm, grade + ridge), (*b_, grade + eave)))
    for p, q in segs:
        p, q = np.array(p), np.array(q)
        d = q - p
        Ln = np.linalg.norm(d)
        if Ln < 1e-6:
            continue
        d /= Ln
        u = np.cross(d, [0, 0, 1]) if abs(d[2]) < 0.9 else np.cross(d, [1, 0, 0])
        u /= np.linalg.norm(u)
        w = np.cross(d, u)
        hw = width / 2
        cs = [p + (u * su + w * sw) * hw for su, sw in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        ce = [c + d * Ln for c in cs]
        for i in range(4):
            j = (i + 1) % 4
            nrm = tuple((cs[i] + cs[j]) / 2 - p)
            buf.quad([tuple(cs[i]), tuple(cs[j]), tuple(ce[j]), tuple(ce[i])], nrm, {"col": (1, 0, 0)})
    ob = buf.obj("miss_edges", m, coll or bpy.context.scene.collection)
    return ob


def ghost_cottage(unit_ring_xy, H, height_ft, eave_ft):
    """The tested box as a see-through red massing (walls to the eave, a gable along the long side), no finished
    cottage: the still shows where the app's honest miss box stands and that it does not fit."""
    coll = bpy.data.collections.new("cottage")
    bpy.context.scene.collection.children.link(coll)
    r = [np.array(p, float) for p in unit_ring_xy[:4]]
    gv = H([p[0] for p in r], [p[1] for p in r])
    grade, low = float(gv.max()), float(gv.min())
    eave, ridge = eave_ft * FT, height_ft * FT
    gm = ghost_material()
    buf = Buf(("col",))
    c = np.mean(np.array(r), axis=0)
    e01, e12 = np.hypot(*(r[1] - r[0])), np.hypot(*(r[2] - r[1]))
    if e01 >= e12:
        m0, m1 = (r[0] + r[3]) / 2, (r[1] + r[2]) / 2
    else:
        m0, m1 = (r[0] + r[1]) / 2, (r[3] + r[2]) / 2
    zb = low - grade - 0.05
    for i in range(4):
        p, q = r[i], r[(i + 1) % 4]
        n_ = tuple(((p + q) / 2 - c).tolist()) + (0.0,)
        pts = [(*p, grade + zb), (*q, grade + zb), (*q, grade + eave), (*p, grade + eave)]
        buf.quad(pts, n_, {"col": (1, 0, 0)})
        # gable triangles on the short ends
        mm = m0 if np.hypot(*((p + q) / 2 - m0)) < 1e-3 else m1 if np.hypot(*((p + q) / 2 - m1)) < 1e-3 else None
        if mm is not None:
            buf.tri([(*p, grade + eave), (*q, grade + eave), (*mm, grade + ridge)], n_, {"col": (1, 0, 0)})
    long_pairs = [(r[0], r[1]), (r[2], r[3])] if e01 >= e12 else [(r[1], r[2]), (r[3], r[0])]
    for p, q in long_pairs:
        mp_ = m0 if np.hypot(*(p - m0)) < np.hypot(*(p - m1)) else m1
        mq_ = m1 if mp_ is m0 else m0
        n_ = tuple(((p + q) / 2 - c).tolist()) + (1.0,)
        buf.quad(
            [(*p, grade + eave), (*q, grade + eave), (*mq_, grade + ridge), (*mp_, grade + ridge)],
            n_,
            {"col": (1, 0, 0)},
        )
    ob = buf.obj("miss_ghost", gm, coll)
    ob.visible_shadow = False
    edges = ghost_edges([tuple(p) for p in r], grade, eave, ridge, coll=coll)
    edges.visible_shadow = False
    corners = [[float(p[0]), float(p[1])] for p in r]
    la = (r[1] - r[0]) if e01 >= e12 else (r[2] - r[1])
    la = la / np.hypot(*la)
    facts = {
        "length_m": float(max(e01, e12)),
        "width_m": float(min(e01, e12)),
        "grade_m": grade,
        "low_m": low,
        "drop_m": grade - low,
        "eave_m": eave,
        "ridge_m": ridge,
        "floor_m": 0.0,
        "corners": corners,
        "centre": [float(c[0]), float(c[1])],
        "door_xy": [float(c[0]), float(c[1])],
        "out": [float(-la[1]), float(la[0])],
        "A": [float(la[0]), float(la[1])],
        "stair_reach_m": 0.0,
        "ghost": True,
    }
    return coll, facts
