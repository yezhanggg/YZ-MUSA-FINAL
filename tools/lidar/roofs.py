"""Roof shape of every building the 3D view draws, from the USGS 3DEP airborne LiDAR point cloud.

The 3D view draws the buildings of the loaded lot records (app/src/tool/render/buildings.ts footprintsOf /
neighbourBuildings, key `<lot id>/<building id>:<polygon part>:<x>,<y>`), so this reads the same records
(<lots>/<place>/detail/<tract>.json.gz, its .pN chunks and its .geom file) and writes one roof record per building
id (part 0) and `<building id>:<part>` for further parts of a MultiPolygon.

Per building: the LiDAR points inside the footprint (pulled in by INSET m) above the ground; the ground is the
median of the ground-class points in a ring around it. PA_17County_D24 (2024) has no building class: its points
are 1 (unclassified) and 2 (ground), so the roof points are the unclassified single / last returns over the
footprint, at least MIN_ABOVE m above the ground. Roof planes are found one at a time (locally sampled RANSAC,
points kept only where their own local normal agrees with the plane, largest connected patch), then the roof form
is read from the planes (classify()).

Record (shared schema, no-push plan; read by app/src/tool/render/roofs.ts):
  { "form": "gable|hip|flat|gambrel|mansard|shed|complex", "ridge_az_deg": 0..180 (clockwise from north),
    "eave_m": m above ground, "ridge_m": m above ground, "ground_m": NAVD88 m, "planes": [[a,b,c,d,area_m2], ...],
    "pts": n, "source": "usgs-3dep <project>",
    "origin": [lon, lat], "ridge": [[x,y],[x,y]] | absent, "slope_deg": n, "fit": 0..1 }
Planes are a x + b y + c z + d = 0 with (a,b,c) a unit normal (c > 0) in metres: x east and y north from `origin`
(the footprint centroid; the app's equirectangular plan metres, ground.ts mPerDeg), z above ground_m. area_m2 is the
sloped area. Largest plane first.

Stages (all resumable, state in <lidar>/progress_<place>.json):
  plan     tiles each building needs (UTM 1 km cells) -> <lidar>/plan_<place>.json
  run      per tile: download LAZ (fetch.py), keep ground + roof-candidate points as a .npz cache, then every
           building whose centroid lies in the tile -> roofs/<tract>.json (merged), progress file updated
  index    roofs/index.json (coverage, form counts, source, date)
  check    a top-down picture per lot (points coloured by plane, ridge, footprints) for --lots

    python -I tools/lidar/roofs.py plan  --place pittsburgh [--tracts 42003141300,...]
    python -I tools/lidar/roofs.py run   --place pittsburgh [--tracts ...] [--workers 4]
    python -I tools/lidar/roofs.py index --place pittsburgh
    python -I tools/lidar/roofs.py check --place pittsburgh --lots 42003-0086N00208000000,...
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import math
import os
import sys
import time
import traceback
import zlib
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch  # noqa: E402

LOTS = Path(os.path.expanduser("~/musa-drive/lots"))
LIDAR = fetch.LIDAR_ROOT
UTM = "EPSG:6346"  # NAD83(2011) / UTM 17N, the LAZ CRS
INSET = 0.4  # m: roof points from inside the footprint pulled in this far (walls, eaves of the next house)
MIN_ABOVE = 1.8  # m above ground for a roof point
MARGIN = 30.0  # m of neighbour tiles kept around a tile
CELL = 10.0  # m grid of the point index
DL_FILES, DL_CONNS = 2, 6  # rockyweb gives ~120 KB/s a connection and answers 429 when pushed (seen at 40)


# --------------------------------------------------------------------------------------------- lot records
def _load_json_gz(p: Path):
    with gzip.open(p, "rt") as fh:
        return json.load(fh)


def tracts_of(place: str) -> list[str]:
    d = LOTS / place / "detail"
    return sorted(p.name.split(".")[0] for p in d.glob("*.json.gz") if p.name.count(".") == 2)


def buildings_of_tract(place: str, tract: str) -> list[dict]:
    """Buildings of one tract's lot records as the app reads them (head + chunks, geometry joined)."""
    d = LOTS / place / "detail"
    head = _load_json_gz(d / f"{tract}.json.gz")
    if head.get("pack") is not None:
        raise SystemExit(f"{tract}: packed bundle ({head['pack']}); run on the unpacked lot data")
    lots = list(head["lots"])
    for name in head.get("more") or []:
        lots += _load_json_gz(d / name)["lots"]
    geoms = {}
    if head.get("geometry") and head["geometry"] != "inline":
        geoms = {g["id"]: g for g in _load_json_gz(d / head["geometry"])["lots"]}
    out = []
    for rec in lots:
        lid = rec["lot"]["id"]
        g = geoms.get(lid)
        for i, b in enumerate(rec.get("buildings") or []):
            poly = (g["buildings"][i] if g and i < len(g["buildings"]) else None) or b.get("polygon")
            if not poly:
                continue
            parts = [poly["coordinates"]] if poly["type"] == "Polygon" else poly["coordinates"]
            for pi, rings in enumerate(parts):
                if not rings or len(rings[0]) < 4:
                    continue
                out.append(
                    {
                        "key": b.get("id", str(i)) if pi == 0 else f"{b.get('id', str(i))}:{pi}",
                        "lot": lid,
                        "tract": tract,
                        "rings": rings,
                        "height_ft": b.get("height_ft"),
                        "role": b.get("role"),
                    }
                )
    return out


# --------------------------------------------------------------------------------------------- geometry helpers
_tf = {}


def transformer(a: str, b: str):
    from pyproj import Transformer

    k = (a, b)
    if k not in _tf:
        _tf[k] = Transformer.from_crs(a, b, always_xy=True)
    return _tf[k]


def m_per_deg(lat: float) -> tuple[float, float]:
    """As app/src/tool/render/ground.ts mPerDeg."""
    return 111320 * math.cos(math.radians(lat)), 110540.0


def tile_of(x: float, y: float) -> str:
    return f"17TNE{int(x // 1000)}{int(y // 1000) % 1000:03d}"


def tile_origin(name: str) -> tuple[float, float]:
    s = name[5:]
    return float(int(s[:3]) * 1000), float(4000_000 + int(s[3:]) * 1000)


# --------------------------------------------------------------------------------------------- plan
def plan(place: str, tracts: list[str] | None) -> dict:
    tracts = tracts or tracts_of(place)
    fwd = transformer("EPSG:4326", UTM)
    tiles: dict[str, list[str]] = defaultdict(list)  # tile -> tracts with a building centroid in it
    need: set[str] = set()
    n = 0
    seen_geo = set()
    for t in tracts:
        for b in buildings_of_tract(place, t):
            ring = np.asarray(b["rings"][0], float)
            xs, ys = fwd.transform(ring[:, 0], ring[:, 1])
            cx, cy = float(np.mean(xs)), float(np.mean(ys))
            tl = tile_of(cx, cy)
            if t not in tiles[tl]:
                tiles[tl].append(t)
            for x in (min(xs) - MARGIN, max(xs) + MARGIN):
                for y in (min(ys) - MARGIN, max(ys) + MARGIN):
                    need.add(tile_of(x, y))
            need.add(tl)
            seen_geo.add((round(cx), round(cy)))
            n += 1
    return {
        "place": place,
        "tracts": tracts,
        "buildings": n,
        "tiles": dict(sorted(tiles.items())),
        "need": sorted(need | set(tiles)),
    }


# --------------------------------------------------------------------------------------------- point cache
def cache_path(tile: str, project: str) -> Path:
    return LIDAR / "cache" / project / f"{tile}.npz"


def ensure_cache(tile: str, idx: dict, conns: int = 16) -> Path | None:
    """LAZ (downloaded when missing) -> npz of x, y, z (float64 UTM / NAVD88 m) and k (2 ground, 1 roof candidate)."""
    e = idx["tiles"].get(tile)
    if not e:
        return None
    cp = cache_path(tile, e["project"])
    if cp.exists():
        return cp
    laz = fetch.local_path(tile, e)
    if not laz.exists():
        fetch.download(e["url"], laz, conns, quiet=True)
    import laspy

    x0, y0 = tile_origin(tile)
    xs, ys, zs, ks = [], [], [], []
    # streamed in chunks: a 1 km tile is ~18 M points, read whole it costs ~2 GB
    with laspy.open(laz) as fh:
        for ch in fh.chunk_iterator(2_000_000):
            cls = np.asarray(ch.classification)
            rn = np.asarray(ch.return_number)
            nr = np.asarray(ch.number_of_returns)
            ground = cls == 2
            cand = ((cls == 1) | (cls == 6)) & (rn == nr)  # single or last return: roofs, not the inside of a crown
            keep = ground | cand
            xs.append((np.asarray(ch.x)[keep] - x0).astype(np.float32))
            ys.append((np.asarray(ch.y)[keep] - y0).astype(np.float32))
            zs.append(np.asarray(ch.z)[keep].astype(np.float32))
            ks.append(np.where(ground[keep], 2, 1).astype(np.uint8))
            del ch, cls, rn, nr, ground, cand, keep
    cp.parent.mkdir(parents=True, exist_ok=True)
    tmp = cp.with_name(f"{tile}.{os.getpid()}.tmp.npz")
    np.savez(
        tmp,
        x=np.concatenate(xs),
        y=np.concatenate(ys),
        z=np.concatenate(zs),
        k=np.concatenate(ks),
        o=np.array([x0, y0]),
    )
    del xs, ys, zs, ks
    os.replace(tmp, cp)
    return cp


class Points:
    """Ground and roof-candidate points of a tile and a MARGIN m border, with a CELL m grid index."""

    def __init__(self, tile: str, idx: dict, fetch_missing: bool = True):
        x0, y0 = tile_origin(tile)
        xs, ys, zs, ks = [], [], [], []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                t = tile_of(x0 + dx * 1000 + 1, y0 + dy * 1000 + 1)
                e = idx["tiles"].get(t)
                if (
                    not fetch_missing
                    and e
                    and not fetch.local_path(t, e).exists()
                    and not cache_path(t, e["project"]).exists()
                ):
                    continue
                cp = ensure_cache(t, idx)
                if not cp:
                    continue
                with np.load(cp) as d:
                    # float32 tile-local metres (cm precision), masked before anything is copied: lean on memory
                    sx, sy = np.float32(d["o"][0] - x0), np.float32(d["o"][1] - y0)
                    x = d["x"]
                    x += sx
                    y = d["y"]
                    y += sy
                    m = (x > -MARGIN) & (x < 1000 + MARGIN) & (y > -MARGIN) & (y < 1000 + MARGIN)
                    xs.append(x[m])
                    ys.append(y[m])
                    del x, y
                    zs.append(d["z"][m])
                    ks.append(d["k"][m])
                    del m
        self.o = (x0, y0)
        x, y = np.concatenate(xs), np.concatenate(ys)
        del xs, ys
        n = int((1000 + 2 * MARGIN) // CELL) + 1
        self.n = n
        cid = np.floor((x + MARGIN) / CELL).astype(np.int32) * n + np.floor((y + MARGIN) / CELL).astype(np.int32)
        order = np.argsort(cid, kind="stable")
        self.x, self.y = x[order], y[order]
        del x, y
        z = np.concatenate(zs)
        del zs
        self.z = z[order]
        del z
        k = np.concatenate(ks)
        del ks
        self.k = k[order]
        del k
        cid = cid[order]
        del order
        self.start = np.searchsorted(cid, np.arange(n * n))
        self.end = np.searchsorted(cid, np.arange(n * n), side="right")
        del cid

    def box(self, xmin, ymin, xmax, ymax):
        """Indices of points in a box (tile-local UTM m)."""
        i0, i1 = int((xmin + MARGIN) // CELL), int((xmax + MARGIN) // CELL)
        j0, j1 = int((ymin + MARGIN) // CELL), int((ymax + MARGIN) // CELL)
        i0, j0 = max(i0, 0), max(j0, 0)
        i1, j1 = min(i1, self.n - 1), min(j1, self.n - 1)
        parts = [np.arange(self.start[i * self.n + j0], self.end[i * self.n + j1]) for i in range(i0, i1 + 1)]
        return np.concatenate(parts) if parts else np.zeros(0, np.int64)


# --------------------------------------------------------------------------------------------- planes
def local_normals(p: np.ndarray, tree, k: int = 10) -> tuple[np.ndarray, np.ndarray]:
    """Unit normal (z up) and a flatness residual per point from its k nearest neighbours."""
    k = min(k, len(p))
    _, nb = tree.query(p, k=k)
    q = p[nb] - p[nb].mean(axis=1, keepdims=True)
    cov = np.einsum("nki,nkj->nij", q, q) / k
    w, v = np.linalg.eigh(cov)
    nrm = v[:, :, 0]
    nrm[nrm[:, 2] < 0] *= -1
    return nrm, np.sqrt(np.maximum(w[:, 0], 0))


def fit_plane(p: np.ndarray) -> np.ndarray:
    c = p.mean(axis=0)
    _, _, vt = np.linalg.svd(p - c, full_matrices=False)
    n = vt[2]
    if n[2] < 0:
        n = -n
    return np.array([n[0], n[1], n[2], -n @ c])


def segment(p: np.ndarray, rng: np.random.Generator, thr: float = 0.15, max_planes: int = 14):
    """Roof planes by locally sampled RANSAC: list of (plane [a,b,c,d], point indices). Unassigned points left out."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree

    n = len(p)
    tree = cKDTree(p)
    nrm, rough = local_normals(p, tree)
    free = np.ones(n, bool)
    planes = []
    min_pts = max(12, int(0.025 * n))
    fails = 0
    while free.sum() >= min_pts and len(planes) < max_planes and fails < 4:
        fi = np.flatnonzero(free & (rough < 0.08))
        if len(fi) < min_pts:
            break
        best, best_cnt = None, 0
        for _ in range(80):
            s = fi[rng.integers(len(fi))]
            nb = tree.query_ball_point(p[s], 1.6)
            nb = [j for j in nb if free[j]]
            if len(nb) < 6:
                continue
            pl = fit_plane(p[nb])
            cand = free & (np.abs(p @ pl[:3] + pl[3]) < thr) & (np.abs(nrm @ pl[:3]) > 0.94)
            cnt = int(cand.sum())
            if cnt > best_cnt:
                best, best_cnt = pl, cnt
        if best is None or best_cnt < min_pts:
            fails += 1
            continue
        pl = best
        for _ in range(2):
            ins = np.flatnonzero(free & (np.abs(p @ pl[:3] + pl[3]) < thr) & (np.abs(nrm @ pl[:3]) > 0.94))
            pl = fit_plane(p[ins])
        ins = np.flatnonzero(free & (np.abs(p @ pl[:3] + pl[3]) < thr) & (np.abs(nrm @ pl[:3]) > 0.9))
        # largest connected patch (1.2 m links in plan)
        pairs = cKDTree(p[ins, :2]).query_pairs(1.2, output_type="ndarray")
        if len(pairs):
            g = coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(len(ins), len(ins)))
            _, lab = connected_components(g, directed=False)
            ins = ins[lab == np.bincount(lab).argmax()]
        if len(ins) < min_pts:
            fails += 1
            free[ins] = False if len(ins) < 4 else free[ins]
            continue
        pl = fit_plane(p[ins])
        free[ins] = False
        planes.append((pl, ins))
        fails = 0
    return planes


def merge_planes(p: np.ndarray, planes: list, angle: float = 7.0, gap: float = 0.25):
    """Join planes that are one surface split by noise: normals within `angle` degrees, each one's points within
    `gap` m of the other's plane on average, and touching (points within 1.2 m)."""
    from scipy.spatial import cKDTree

    planes = list(planes)
    cos = math.cos(math.radians(angle))
    changed = True
    while changed and len(planes) > 1:
        changed = False
        for i in range(len(planes)):
            for j in range(i + 1, len(planes)):
                (a, ia), (b, ib) = planes[i], planes[j]
                if a[:3] @ b[:3] < cos:
                    continue
                if np.mean(np.abs(p[ib] @ a[:3] + a[3])) > gap or np.mean(np.abs(p[ia] @ b[:3] + b[3])) > gap:
                    continue
                if not cKDTree(p[ia, :2]).query(p[ib, :2], distance_upper_bound=1.2)[0].min() < 1.2:
                    continue
                idx = np.r_[ia, ib]
                planes[i] = (fit_plane(p[idx]), idx)
                del planes[j]
                changed = True
                break
            if changed:
                break
    return planes


# --------------------------------------------------------------------------------------------- form
def _az(a: float, b: float) -> float:
    """Downhill direction of a plane with normal (a, b, .), degrees clockwise from north."""
    return math.degrees(math.atan2(a, b)) % 360


def _adiff(a: float, b: float) -> float:
    d = abs(a - b) % 360
    return min(d, 360 - d)


def ridge_line(a: dict, b: dict, reach: float = 1.0) -> dict:
    """Where two planes meet: azimuth (0..180), the segment over the points of both within `reach` m of the line
    (None when they do not meet there), its median height and how many points of each lie near it."""
    na, nb = a["pl"][:3], b["pl"][:3]
    d = np.cross(na, nb)
    out = {"az": math.degrees(math.atan2(d[0], d[1])) % 180, "seg": None, "z": 0.0, "near": (0, 0)}
    h = math.hypot(d[0], d[1])
    if h < 1e-6:
        return out
    dh = np.array([d[0], d[1]]) / h
    try:
        p0 = np.linalg.solve(np.array([na, nb, d]), np.array([-a["pl"][3], -b["pl"][3], 0.0]))
    except np.linalg.LinAlgError:
        return out
    perp_dir = np.array([-dh[1], dh[0]])
    na_ = int((np.abs((a["q"][:, :2] - p0[:2]) @ perp_dir) < reach).sum())
    nb_ = int((np.abs((b["q"][:, :2] - p0[:2]) @ perp_dir) < reach).sum())
    out["near"] = (na_, nb_)
    # a ridge, not a valley: each plane falls away from the line
    ha, hb = np.array(na[:2]), np.array(nb[:2])
    if float(np.mean((a["q"][:, :2] - p0[:2]) @ ha)) <= 0 or float(np.mean((b["q"][:, :2] - p0[:2]) @ hb)) <= 0:
        return out
    q = np.r_[a["q"], b["q"]]
    off = q[:, :2] - p0[:2]
    near = np.abs(off @ perp_dir) < reach
    if na_ >= 4 and nb_ >= 4:
        along = off[near] @ dh
        t0, t1 = np.percentile(along, [2, 98])
        out["seg"] = [p0[:2] + dh * t0, p0[:2] + dh * t1]
        out["z"] = float(np.median(q[near, 2]))
    return out


def classify(planes: list[dict], fp_area: float) -> tuple[str, dict | None]:
    """Roof form from the planes [{n, slope, az, area_h, idx}] (largest first). Returns (form, main opposing pair)."""
    tot = sum(p["area_h"] for p in planes)
    if not planes or tot < 0.25 * fp_area:
        return "complex", None
    major = [p for p in planes if p["area_h"] >= max(3.0, 0.06 * tot)]
    flat = [p for p in major if p["slope"] < 9]
    steep = [p for p in major if p["slope"] >= 9]
    flat_a = sum(p["area_h"] for p in flat)
    steep_a = sum(p["area_h"] for p in steep)
    pair = None
    best = 0.0
    for i, a in enumerate(steep):
        for b in steep[i + 1 :]:
            if _adiff(a["az"], b["az"]) > 150 and abs(a["slope"] - b["slope"]) < 15:
                rl = ridge_line(a, b)
                if rl["seg"] is None:  # the two do not meet: not a ridge
                    continue
                s = min(a["area_h"], b["area_h"])
                if s > best:
                    best, pair = s, (a, b)
    # mansard: steep sides (>= 45) facing three or four ways round a flat or low top
    very = [p for p in steep if p["slope"] >= 45]
    if (
        flat_a >= 0.15 * tot
        and len({int(((p["az"] + 45) % 360) // 90) for p in very}) >= 3
        and sum(p["area_h"] for p in very) >= 0.3 * tot
    ):
        top = np.median(np.concatenate([p["q"][:, 2] for p in flat])) if "q" in flat[0] else 1e9
        sides = np.median(np.concatenate([p["q"][:, 2] for p in very])) if "q" in very[0] else 0
        if top > sides + 0.5:  # the flat part is the top, not a porch or a low wing
            return "mansard", pair
    if flat_a >= 0.6 * tot:
        return "flat", None
    if not steep:
        return "flat", None
    axis = steep[0]["az"] if pair is None else pair[0]["az"]
    side = lambda p: int(((p["az"] - axis + 45) % 360) // 90)  # 0 axis, 1 right, 2 opposite, 3 left
    sides = defaultdict(list)
    for p in steep:
        sides[side(p)].append(p)
    side_a = {s: sum(p["area_h"] for p in v) for s, v in sides.items()}

    # gambrel: on both long sides a steep lower and a shallow upper plane facing the same way
    def lower_steeper(a, b):  # the steeper plane lies below the shallower one (a broken slope, not two strips)
        lo, hi = (a, b) if a["slope"] > b["slope"] else (b, a)
        return "q" not in lo or np.median(lo["q"][:, 2]) < np.median(hi["q"][:, 2]) - 0.8

    def broken(ps):
        return any(
            _adiff(a["az"], b["az"]) < 20
            and abs(a["slope"] - b["slope"]) >= 15
            and min(a["area_h"], b["area_h"]) >= 0.08 * tot
            and lower_steeper(a, b)
            for i, a in enumerate(ps)
            for b in ps[i + 1 :]
        )

    if pair and broken(sides[0]) and broken(sides[2]):
        return "gambrel", pair
    if len(steep) == 1 or (side_a.get(0, 0) >= 0.75 * steep_a and steep_a >= 0.6 * tot):
        return ("shed", None) if steep_a >= 0.6 * tot else ("complex", None)
    ends = side_a.get(1, 0) + side_a.get(3, 0)
    if pair and side_a.get(0, 0) + side_a.get(2, 0) >= 0.6 * tot and ends < 0.08 * tot:
        return "gable", pair
    if (
        pair
        and min(side_a.get(1, 0), side_a.get(3, 0)) >= 0.05 * tot
        and side_a.get(0, 0) + side_a.get(2, 0) + ends >= 0.7 * tot
        and len(steep) <= 6
    ):
        return "hip", pair
    if pair and side_a.get(0, 0) + side_a.get(2, 0) >= 0.6 * tot and ends < 0.2 * tot:
        return "gable", pair  # a gable with a dormer or a small cross wing
    if (
        pair
        and max(side_a.get(1, 0), side_a.get(3, 0)) >= 0.05 * tot
        and side_a.get(0, 0) + side_a.get(2, 0) >= 0.45 * tot
        and side_a.get(0, 0) + side_a.get(2, 0) + ends >= 0.7 * tot
        and len(steep) <= 7
    ):
        return "hip", pair  # one hipped end: half of a semi-detached pair's hipped roof, or a hip with a dormer
    return "complex", pair


def roof_of(b: dict, pts: Points, rng: np.random.Generator) -> dict | None:
    import shapely
    from shapely.geometry import Polygon

    fwd = transformer("EPSG:4326", UTM)
    rings = []
    for r in b["rings"]:
        r = np.asarray(r, float)
        xs, ys = fwd.transform(r[:, 0], r[:, 1])
        rings.append(np.c_[np.asarray(xs) - pts.o[0], np.asarray(ys) - pts.o[1]])
    poly = Polygon(rings[0], rings[1:]).buffer(0)
    if poly.is_empty or poly.area < 4:
        return None
    inner = poly.buffer(-INSET)
    if inner.is_empty or inner.area < 0.35 * poly.area:
        inner = poly.buffer(-0.1)
    xmin, ymin, xmax, ymax = poly.bounds
    ii = pts.box(xmin - 15, ymin - 15, xmax + 15, ymax + 15)
    x, y, z, k = pts.x[ii].astype(np.float64), pts.y[ii].astype(np.float64), pts.z[ii].astype(np.float64), pts.k[ii]
    # ground: ring 0.8..6 m round the footprint, wider when sparse
    gm = k == 2
    ground = None
    for r in (6.0, 12.0, 15.0):
        ringp = poly.buffer(r).difference(poly.buffer(0.8))
        sel = gm & shapely.contains_xy(ringp, x, y)
        if sel.sum() >= 15:
            ground = float(np.median(z[sel]))
            break
    if ground is None:
        return {"_skip": "no_ground"}
    inside = (k == 1) & shapely.contains_xy(inner, x, y) & (z > ground + MIN_ABOVE)
    if inside.sum() < 15:
        return {"_skip": "no_points", "ground_m": round(ground, 2)}
    # local frame: footprint centroid as lon/lat, the app's plan metres from it (ground.ts mPerDeg)
    c = poly.centroid
    inv = transformer(UTM, "EPSG:4326")
    lon0, lat0 = inv.transform(c.x + pts.o[0], c.y + pts.o[1])
    mx, my = m_per_deg(lat0)
    lo, la = inv.transform(x[inside] + pts.o[0], y[inside] + pts.o[1])
    pz = np.c_[(np.asarray(lo) - lon0) * mx, (np.asarray(la) - lat0) * my, z[inside] - ground]
    if len(pz) > 9000:
        pz = pz[rng.choice(len(pz), 9000, replace=False)]
    planes = merge_planes(pz, segment(pz, rng))
    dens = len(pz) / max(inner.area, 1)
    infos = []
    for pl, idx in planes:
        cells = np.unique(np.c_[np.floor(pz[idx, 0] / 0.5), np.floor(pz[idx, 1] / 0.5)], axis=0)
        area_h = min(len(cells) * 0.25, len(idx) / max(dens, 1e-6) * 1.15)
        slope = math.degrees(math.acos(min(1.0, abs(pl[2]))))
        infos.append({"pl": pl, "q": pz[idx], "idx": idx, "slope": slope, "az": _az(pl[0], pl[1]), "area_h": area_h})
    infos.sort(key=lambda p: -p["area_h"])
    form, pair = classify(infos, inner.area)

    out_planes = [
        [round(float(v), 4) for v in p["pl"][:4]] + [round(p["area_h"] / max(abs(p["pl"][2]), 0.2), 1)] for p in infos
    ]
    allz = pz[:, 2]
    assigned = np.concatenate([p["idx"] for p in infos]) if infos else np.zeros(0, int)
    rz = pz[assigned, 2] if len(assigned) else allz
    ridge_m = float(np.percentile(rz, 98))
    eave_m = float(np.percentile(rz, 3))
    # eave of the main roof: the low edge of the big sloped planes that reach up to the ridge, so a porch roof or a
    # low rear ell does not pull the eave down to its own height
    tot_a = sum(p["area_h"] for p in infos)
    body = [
        p
        for p in infos
        if p["slope"] >= 9 and p["area_h"] >= 0.06 * tot_a and float(np.percentile(p["q"][:, 2], 95)) >= ridge_m - 1.5
    ]
    if body:
        eave_m = float(np.percentile(np.concatenate([p["q"][:, 2] for p in body]), 4))
    rec: dict = {"form": form}
    ridge_seg = None
    if pair is not None:
        rl = ridge_line(*pair)
        rec["ridge_az_deg"] = round(rl["az"], 1)
        if rl["seg"] is not None:
            ridge_seg = [[round(float(v), 2) for v in e] for e in rl["seg"]]
            if form in ("gable", "hip", "gambrel"):
                ridge_m = max(min(ridge_m, rl["z"] + 0.6), rl["z"])
    elif form == "shed" and infos:
        rec["ridge_az_deg"] = round((infos[0]["az"] + 90) % 180, 1)
    else:
        mr = poly.minimum_rotated_rectangle
        cs = np.asarray(mr.exterior.coords)[:4]
        e = [cs[1] - cs[0], cs[2] - cs[1]]
        v = max(e, key=lambda w: math.hypot(*w))
        rec["ridge_az_deg"] = round(math.degrees(math.atan2(v[0], v[1])) % 180, 1)
    if form == "flat":
        fl = [p["q"][:, 2] for p in infos if p["slope"] < 9]
        fz = np.concatenate(fl) if fl else rz
        eave_m = float(np.percentile(fz, 10))
        ridge_m = float(np.percentile(fz, 90))
    tot = sum(i["area_h"] for i in infos)
    steep = [p for p in infos if p["slope"] >= 9 and p["area_h"] >= 0.06 * tot]
    rec.update(
        {
            "eave_m": round(min(eave_m, ridge_m), 2),
            "ridge_m": round(ridge_m, 2),
            "ground_m": round(ground, 2),
            "planes": out_planes[:12],
            "pts": int(len(pz)),
            "source": f"usgs-3dep {pts.project}",
            "origin": [round(lon0, 7), round(lat0, 7)],
        }
    )
    if ridge_seg:
        # clipped to the footprint (the same plan frame as the points): a ridge never runs past the walls
        from shapely.geometry import LineString

        flo, fla = inv.transform(
            np.asarray(poly.exterior.coords)[:, 0] + pts.o[0], np.asarray(poly.exterior.coords)[:, 1] + pts.o[1]
        )
        fp = Polygon(np.c_[(np.asarray(flo) - lon0) * mx, (np.asarray(fla) - lat0) * my]).buffer(0)
        cut = LineString(ridge_seg).intersection(fp)
        parts = [g for g in getattr(cut, "geoms", [cut]) if g.geom_type == "LineString" and not g.is_empty]
        if parts:
            g = max(parts, key=lambda g: g.length)
            if g.length >= 1.0:
                rec["ridge"] = [[round(float(v), 2) for v in c] for c in list(g.coords)[:: max(1, len(g.coords) - 1)]][
                    :2
                ]
    if steep:
        rec["slope_deg"] = round(
            float(np.average([p["slope"] for p in steep], weights=[p["area_h"] for p in steep])), 1
        )
    rec["fit"] = round(len(assigned) / max(len(pz), 1), 2)
    rec["top_m"] = round(float(np.percentile(allz, 99)), 2)
    return rec


# --------------------------------------------------------------------------------------------- run
def rss_mb() -> float:
    import resource

    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6  # macOS: bytes (peak)


def roofs_dir(place: str) -> Path:
    return LOTS / place / "roofs"


def progress_path(place: str) -> Path:
    return LIDAR / f"progress_{place}.json"


def tile_job(place: str, tile: str, tracts: list[str], idx: dict) -> dict:
    """All buildings of `tracts` whose centroid lies in `tile` -> partial roof records {tract: {key: rec}}."""
    t0 = time.time()
    fwd = transformer("EPSG:4326", UTM)
    rng = np.random.default_rng(zlib.crc32(tile.encode()))
    if tile not in idx["tiles"]:
        return {"tile": tile, "out": {}, "skips": {"no_tile": 1}, "secs": 0}
    pts = Points(tile, idx)
    pts.project = idx["tiles"][tile]["project"]
    out: dict[str, dict] = defaultdict(dict)
    skips = Counter()
    done_geo: dict[tuple, dict] = {}
    for t in tracts:
        for b in buildings_of_tract(place, t):
            ring = np.asarray(b["rings"][0], float)
            xs, ys = fwd.transform(ring[:, 0], ring[:, 1])
            cx, cy = float(np.mean(xs)), float(np.mean(ys))
            if tile_of(cx, cy) != tile:
                continue
            g = (round(cx * 2), round(cy * 2), len(ring))
            if g in done_geo:  # the same footprint on two lot records
                rec = done_geo[g]
            else:
                try:
                    rec = roof_of(b, pts, rng)
                except Exception as e:  # noqa: BLE001 - one bad building must not stop a tile
                    rec = {"_skip": f"error {type(e).__name__}"}
                done_geo[g] = rec
            if rec is None:
                skips["tiny"] += 1
            elif "_skip" in rec:
                skips[rec["_skip"]] += 1
            else:
                if b.get("height_ft"):
                    rec = {**rec}
                out[t][b["key"]] = rec
    return {"tile": tile, "out": out, "skips": dict(skips), "secs": round(time.time() - t0, 1)}


def merge_out(place: str, out: dict[str, dict]) -> None:
    d = roofs_dir(place)
    d.mkdir(parents=True, exist_ok=True)
    for tract, recs in out.items():
        p = d / f"{tract}.json"
        cur = json.loads(p.read_text()) if p.exists() else {}
        cur.update(recs)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(cur, separators=(",", ":")))
        os.replace(tmp, p)


def run(place: str, tracts: list[str] | None, workers: int, first: list[str] | None = None) -> None:
    idx = json.loads((LIDAR / f"tiles_{place}.json").read_text())
    pl = plan(place, tracts)
    prog_p = progress_path(place)
    prog = (
        json.loads(prog_p.read_text())
        if prog_p.exists()
        else {"done": {}, "started": dt.datetime.now().isoformat(timespec="seconds")}
    )
    todo = []
    for tile, trs in pl["tiles"].items():
        dn = prog["done"].get(tile, {}).get("tracts", [])
        rest = [t for t in trs if t not in dn]
        if rest:
            todo.append((tile, rest))
    # order: along rows, so neighbouring tiles share their downloads early
    todo.sort(key=lambda t: (t[0][8:], t[0][5:8]))
    if first:  # tiles with buildings of these tracts first
        todo.sort(key=lambda t: not any(x in first for x in t[1]))
    print(f"{len(todo)} tiles to do ({pl['buildings']} buildings in {len(pl['tracts'])} tracts)", flush=True)
    # downloads run ahead of the workers in a thread
    from concurrent.futures import ThreadPoolExecutor

    need_order = []
    for tile, _ in todo:
        x0, y0 = tile_origin(tile)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                t = tile_of(x0 + dx * 1000 + 1, y0 + dy * 1000 + 1)
                if t not in need_order and t in idx["tiles"]:
                    need_order.append(t)

    def fetch_hard(t):
        e = idx["tiles"][t]
        while not fetch.local_path(t, e).exists():
            try:
                fetch.download(e["url"], fetch.local_path(t, e), DL_CONNS, True)
            except Exception as ex:  # noqa: BLE001 - keep trying; the server limits clients (429)
                print(f"  download {t} failed ({ex}); again in 60 s", flush=True)
                time.sleep(60)

    dl = ThreadPoolExecutor(DL_FILES)
    for t in need_order:
        e = idx["tiles"][t]
        if not fetch.local_path(t, e).exists() and not cache_path(t, e["project"]).exists():
            dl.submit(fetch_hard, t)

    def ready(tile):
        x0, y0 = tile_origin(tile)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                t = tile_of(x0 + dx * 1000 + 1, y0 + dy * 1000 + 1)
                e = idx["tiles"].get(t)
                if e and not fetch.local_path(t, e).exists() and not cache_path(t, e["project"]).exists():
                    return False
        return True

    def record(tile, trs, r):
        merge_out(place, r["out"])
        n = sum(len(v) for v in r["out"].values())
        ent = prog["done"].setdefault(tile, {"tracts": [], "roofs": 0, "skips": {}})
        ent["tracts"] = sorted(set(ent["tracts"]) | set(trs))
        ent["roofs"] += n
        for k2, v in r["skips"].items():
            ent["skips"][k2] = ent["skips"].get(k2, 0) + v
        ent["secs"] = r["secs"]
        prog["updated"] = dt.datetime.now().isoformat(timespec="seconds")
        prog["tiles_total"] = len(pl["tiles"]) if tracts is None else prog.get("tiles_total", len(pl["tiles"]))
        tmp = prog_p.with_suffix(".tmp")
        tmp.write_text(json.dumps(prog, indent=1))
        os.replace(tmp, prog_p)
        write_index(place)  # tract_files kept current after every tile
        return n

    t_start = time.time()
    pending = list(todo)
    if workers <= 1:
        # one tile at a time in this process (memory: ~1.5 GB peak); waits for its 3x3 block of downloads
        import gc

        while pending:
            item = next((it for it in pending if ready(it[0])), None)
            if item is None:
                time.sleep(10)
                continue
            pending.remove(item)
            tile, trs = item
            try:
                r = tile_job(place, tile, trs, idx)
            except Exception:  # noqa: BLE001
                print(f"{tile} FAILED\n{traceback.format_exc()}", flush=True)
                continue
            n = record(tile, trs, r)
            r_sk, r_secs = r["skips"], r["secs"]
            del r
            gc.collect()
            el = time.time() - t_start
            print(
                f"{dt.datetime.now():%H:%M:%S} {tile}: {n} roofs, skips {r_sk}, {r_secs}s; {len(pending)} left, {el / 60:.0f} min, rss {rss_mb():.0f} MB",
                flush=True,
            )
    else:
        running = {}
        with ProcessPoolExecutor(workers, max_tasks_per_child=1) as ex:
            while pending or running:
                for item in list(pending):
                    if len(running) >= workers:
                        break
                    if ready(item[0]):
                        pending.remove(item)
                        running[ex.submit(tile_job, place, item[0], item[1], idx)] = item
                if not running:
                    time.sleep(5)
                    continue
                fin = [f for f in running if f.done()]
                if not fin:
                    time.sleep(2)
                    continue
                for f in fin:
                    tile, trs = running.pop(f)
                    try:
                        r = f.result()
                    except Exception:  # noqa: BLE001
                        print(f"{tile} FAILED\n{traceback.format_exc()}", flush=True)
                        continue
                    n = record(tile, trs, r)
                    el = time.time() - t_start
                    print(
                        f"{dt.datetime.now():%H:%M:%S} {tile}: {n} roofs, skips {r['skips']}, {r['secs']}s; "
                        f"{len(pending) + len(running)} left, {el / 60:.0f} min",
                        flush=True,
                    )
    if not pending and tracts is None:
        prog["complete"] = True
        prog_p.write_text(json.dumps(prog, indent=1))
    dl.shutdown()
    write_index(place)


def write_index(place: str) -> dict:
    """roofs/index.json. `tract_files` lists every tract file: the app fetches only those (no 404s)."""
    d = roofs_dir(place)
    forms, srcs = Counter(), Counter()
    n = 0
    tract_files = []
    for p in sorted(d.glob("4*.json")):
        try:
            recs = json.loads(p.read_text())
        except ValueError:
            continue
        tract_files.append(p.stem)
        for r in recs.values():
            n += 1
            forms[r["form"]] += 1
            srcs[r["source"]] += 1
    plan_p = LIDAR / f"plan_{place}.json"
    if plan_p.exists():
        total = json.loads(plan_p.read_text())["buildings"]
    else:
        total = sum(len(buildings_of_tract(place, t)) for t in tracts_of(place))
    prog_p = progress_path(place)
    prog = json.loads(prog_p.read_text()) if prog_p.exists() else {}
    idx = {
        "place": place,
        "built": dt.date.today().isoformat(),
        "tracts": len(tract_files),
        "tract_files": tract_files,
        "buildings": n,
        "buildings_in_lots": total,
        "coverage": round(n / max(total, 1), 3),
        "tiles_done": len(prog.get("done", {})),
        "tiles_total": prog.get("tiles_total"),
        "complete": bool(prog.get("complete")),
        "forms": dict(forms.most_common()),
        "sources": dict(srcs),
        "source": "USGS 3DEP lidar point cloud (TNM), project PA_17County_D24 (2024); tools/lidar/roofs.py",
        "schema": "form, ridge_az_deg, eave_m, ridge_m, ground_m, planes [a,b,c,d,area_m2] (x east, y north m from origin [lon,lat], z m above ground_m), pts, source, origin, ridge, slope_deg, fit, top_m",
        "note": "A tract file can be partial while the city run is going (tracts spanning tiles fill in tile by tile).",
    }
    tmp = d / "index.json.tmp"
    tmp.write_text(json.dumps(idx, indent=1))
    os.replace(tmp, d / "index.json")
    return idx


# --------------------------------------------------------------------------------------------- check pictures
def check(place: str, lot_ids: list[str], out_dir: Path) -> None:
    from PIL import Image, ImageDraw

    lt = json.loads((LOTS / place / "lot_tract.json").read_text())
    idx = json.loads((LIDAR / f"tiles_{place}.json").read_text())
    fwd = transformer("EPSG:4326", UTM)
    out_dir.mkdir(parents=True, exist_ok=True)
    pts_cache: dict[str, Points] = {}
    rows = []
    for lid in lot_ids:
        tract = lt[lid]
        blds = buildings_of_tract(place, tract)
        mine = [b for b in blds if b["lot"] == lid]
        if not mine:
            print(f"{lid}: no buildings")
            continue
        ring = np.asarray(mine[0]["rings"][0], float)
        xs, ys = fwd.transform(ring[:, 0], ring[:, 1])
        cx, cy = float(np.mean(xs)), float(np.mean(ys))
        tile = tile_of(cx, cy)
        e = idx["tiles"].get(tile)
        if not e or not (fetch.local_path(tile, e).exists() or cache_path(tile, e["project"]).exists()):
            print(f"{lid}: tile {tile} not downloaded yet", flush=True)
            continue
        if tile not in pts_cache:
            pts_cache.clear()
            p = Points(tile, idx, fetch_missing=False)
            p.project = idx["tiles"][tile]["project"]
            pts_cache[tile] = p
        pts = pts_cache[tile]
        lcx, lcy = cx - pts.o[0], cy - pts.o[1]
        R, S = 32.0, 22  # half width m, px per m
        W = int(2 * R * S)
        img = Image.new("RGB", (W * 2, W), (24, 24, 28))
        dr = ImageDraw.Draw(img)
        to_px = lambda x, y, off=0: (off + (x - lcx + R) * S, (R - (y - lcy)) * S)
        ii = pts.box(lcx - R, lcy - R, lcx + R, lcy + R)
        # left: heights of all points; right: planes per building
        # left: a surface model (highest point per 0.25 m cell), hillshaded and tinted by height above the ground
        cs = 1.0 / 8
        nx = int(2 * R / cs)
        gi = np.floor((pts.x[ii] - (lcx - R)) / cs).astype(int)
        gj = np.floor((lcy + R - pts.y[ii]) / cs).astype(int)
        okk = (gi >= 0) & (gi < nx) & (gj >= 0) & (gj < nx)
        dsm = np.full((nx, nx), np.nan)
        np.fmax.at(dsm, (gj[okk], gi[okk]), pts.z[ii][okk])
        from scipy.ndimage import distance_transform_edt

        holes = np.isnan(dsm)
        if holes.any() and (~holes).any():
            _, (rj, ri) = distance_transform_edt(holes, return_indices=True)
            dsm = dsm[rj, ri]
        gz = pts.z[ii][(pts.k[ii] == 2)]
        g0 = float(np.median(gz)) if len(gz) else float(np.nanmin(dsm))
        dy_, dx_ = np.gradient(dsm, cs)
        sh = np.clip((-dx_ * 0.6 + dy_ * 0.6 + 1) / np.sqrt(1 + dx_**2 + dy_**2), 0, 1.4) / 1.4
        h = np.clip((dsm - g0) / 14, 0, 1)
        rgb = np.stack([sh * (90 + 165 * h), sh * (90 + 120 * h), sh * (110 + 40 * (1 - h))], -1)
        im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).resize((W, W), Image.BILINEAR)
        img.paste(im, (0, 0))
        near = []
        for b in blds:
            r2 = np.asarray(b["rings"][0], float)
            bx, by = fwd.transform(r2[:, 0], r2[:, 1])
            if abs(np.mean(bx) - cx) < R + 10 and abs(np.mean(by) - cy) < R + 10:
                near.append((b, np.asarray(bx) - pts.o[0], np.asarray(by) - pts.o[1]))
        pal = [
            (230, 25, 75),
            (60, 180, 75),
            (255, 225, 25),
            (0, 130, 200),
            (245, 130, 48),
            (145, 30, 180),
            (70, 240, 240),
            (240, 50, 230),
            (210, 245, 60),
            (250, 190, 212),
            (0, 128, 128),
            (220, 190, 255),
            (170, 110, 40),
            (255, 250, 200),
        ]
        rng = np.random.default_rng(1)
        recs = []
        for b, bx, by in near:
            rec = roof_of(b, pts, rng)
            seg_pts = getattr(roof_of, "_last", None)
            if rec and "_skip" not in rec:
                # redraw coloured planes: reproject planes' points (recompute for display)
                recs.append((b, rec))
                # draw points of this footprint by nearest plane
                import shapely
                from shapely.geometry import Polygon

                poly = Polygon(np.c_[bx, by]).buffer(-INSET)
                jj = pts.box(*poly.bounds) if not poly.is_empty else np.zeros(0, int)
                inside = (
                    jj[
                        (pts.k[jj] == 1)
                        & shapely.contains_xy(poly, pts.x[jj], pts.y[jj])
                        & (pts.z[jj] > rec["ground_m"] + MIN_ABOVE)
                    ]
                    if len(jj)
                    else jj
                )
                if len(inside):
                    inv = transformer(UTM, "EPSG:4326")
                    lo, la = inv.transform(
                        pts.x[inside].astype(np.float64) + pts.o[0], pts.y[inside].astype(np.float64) + pts.o[1]
                    )
                    mx, my = m_per_deg(rec["origin"][1])
                    q = np.c_[
                        (np.asarray(lo) - rec["origin"][0]) * mx,
                        (np.asarray(la) - rec["origin"][1]) * my,
                        pts.z[inside].astype(np.float64) - rec["ground_m"],
                    ]
                    P = np.asarray([p[:4] for p in rec["planes"]]) if rec["planes"] else np.zeros((0, 4))
                    if len(P):
                        res = np.abs(q @ P[:, :3].T + P[:, 3])
                        best = res.argmin(axis=1)
                        ok = res[np.arange(len(q)), best] < 0.2
                    for j, (x, y) in enumerate(zip(pts.x[inside], pts.y[inside])):
                        px, py = to_px(x, y, W)
                        if px < W + 2:
                            continue
                        col = pal[best[j] % len(pal)] if len(P) and ok[j] else (90, 90, 90)
                        dr.rectangle((px - 1, py - 1, px + 1, py + 1), fill=col)
                if rec.get("ridge"):
                    inv = transformer(UTM, "EPSG:4326")
                    mx, my = m_per_deg(rec["origin"][1])
                    e = []
                    for ex, ey in rec["ridge"]:
                        lon, lat = rec["origin"][0] + ex / mx, rec["origin"][1] + ey / my
                        ux, uy = fwd.transform(lon, lat)
                        e.append(to_px(ux - pts.o[0], uy - pts.o[1], W))
                    dr.line(e, fill=(255, 255, 255), width=4)
                    dr.line(e, fill=(255, 0, 0), width=2)
        for b, bx, by in near:
            own = b["lot"] == lid
            for off in (0, W):
                if off and min(to_px(x, y, W)[0] for x, y in zip(bx, by)) < W:
                    continue
                dr.line(
                    [to_px(x, y, off) for x, y in zip(bx, by)],
                    fill=(0, 255, 255) if own else (255, 160, 0),
                    width=2 if own else 1,
                )
        for b, rec in recs:
            r2 = np.asarray(b["rings"][0], float)
            bx, by = fwd.transform(r2[:, 0], r2[:, 1])
            px, py = to_px(np.mean(bx) - pts.o[0], np.mean(by) - pts.o[1], W)
            dr.text((px - 20, py - 6), f"{rec['form'][:4]} {rec['ridge_m']:.1f}", fill=(255, 255, 255))
            hf = b.get("height_ft")
            if b["lot"] == lid:
                rows.append(
                    {
                        "lot": lid,
                        "key": b["key"],
                        "form": rec["form"],
                        "ridge_m": rec["ridge_m"],
                        "eave_m": rec["eave_m"],
                        "height_m": round(hf * 0.3048, 2) if hf else None,
                        "az": rec.get("ridge_az_deg"),
                        "pts": rec["pts"],
                        "planes": len(rec["planes"]),
                        "slope": rec.get("slope_deg"),
                        "fit": rec.get("fit"),
                    }
                )
        dr.text((8, 8), f"{lid}  LiDAR heights (grey) ground (green)", fill=(255, 255, 255))
        dr.text((W + 8, 8), "planes coloured, ridge red, own footprint cyan", fill=(255, 255, 255))
        img.save(out_dir / f"{lid}.png")
        print(f"{lid}: {[r for r in rows if r['lot'] == lid]}", flush=True)
    (out_dir / "check.json").write_text(json.dumps(rows, indent=1))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["plan", "run", "index", "check", "status"])
    ap.add_argument("--place", default="pittsburgh")
    ap.add_argument("--tracts")
    ap.add_argument("--lots")
    ap.add_argument("--first", help="tracts whose tiles go first")
    ap.add_argument("--workers", type=int, default=1, help="1: one tile at a time in-process (memory); at most 2")
    ap.add_argument("--out", default="test-results/render-compare/lidar")
    a = ap.parse_args()
    tracts = a.tracts.split(",") if a.tracts else None
    if a.cmd == "plan":
        pl = plan(a.place, tracts)
        p = LIDAR / f"plan_{a.place}.json"
        p.write_text(json.dumps(pl, indent=1))
        print(
            f"{pl['buildings']} buildings, {len(pl['tiles'])} tiles with centroids, {len(pl['need'])} tiles needed -> {p}"
        )
    elif a.cmd == "run":
        run(a.place, tracts, a.workers, a.first.split(",") if a.first else None)
    elif a.cmd == "status":
        pp = progress_path(a.place)
        pr = json.loads(pp.read_text()) if pp.exists() else {"done": {}}
        plan_p = LIDAR / f"plan_{a.place}.json"
        total = len(json.loads(plan_p.read_text())["tiles"]) if plan_p.exists() else pr.get("tiles_total", 0)
        n = sum(v["roofs"] for v in pr["done"].values())
        laz = len(list((LIDAR / "PA_17County_D24").glob("*.laz")))
        print(f"tiles done {len(pr['done'])}/{total}, roofs {n}, LAZ on disk {laz}, updated {pr.get('updated')}")
    elif a.cmd == "index":
        print(json.dumps(write_index(a.place), indent=1))
    else:
        check(a.place, a.lots.split(","), Path(a.out))


if __name__ == "__main__":
    main()
