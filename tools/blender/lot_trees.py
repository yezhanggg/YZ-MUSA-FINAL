"""Tree positions for render_lot.py, from the pipeline's own land cover model (tree class, 0.6 m, NAIP imagery).

Runs in the system Python (rasterio, pyproj, scipy, geopandas), not in Blender:
  python3 tools/blender/lot_trees.py <in.json> <out.json>

in.json:  {"lon0", "lat0", "half_m", "cover": <tiles.vrt>, "streets": <streets.parquet>,
           "exclude": [[[x, y], ...], ...]  (local metres: buildings, the cottage box, the buildable area)}
out.json: {"trees": [{"x", "y", "crown_r", "height"}], "method": "..."}

Web list (the live 3D view): `python3 tools/blender/lot_trees.py --web <renders dir> <lot id> ...` (render_lot.py
calls the same `export_web` after each still) writes <renders dir>/<lot>.trees.json from the cached tree list and the
still's sidecar JSON: {"version": 1, "lot_id", "trees": [{"lon", "lat", "height", "crown_r", "variant", "rot"}]},
every rule applied except the camera's sight line (the browser applies its own camera's), and lists it in the
folder's index.json ("trees": {"<lot>": "<lot>.trees.json"}).

Method: take the tree class inside the square, open it by one pixel, remove the exclusion polygons and a 3 m band
along every street centreline, then place trunks greedily at the deepest canopy points (distance to the canopy
edge), largest first, keeping crowns apart. Crown radius = distance to the edge + 1.5 m (2.5 to 7 m); height
= about 2.2 x crown radius (8 to 18 m). Positions are approximate: the model maps canopy, not stems.
"""

from __future__ import annotations

import contextlib
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lot_data as D  # noqa: E402

TREE = 2  # 5-class cover model: other, building, tree, open, hard (pipeline/vision/labels.py)


N_WEB_VARIANTS = 4  # leaf-off variants of the live view (app/src/tool/render/trees.ts)
CACHE = Path.home() / "musa-drive" / "cache" / "render_trees"


MIN_DEPTH = 1.2  # metres to the canopy edge for a trunk
REACH = 0.75 * (7.0 + 7.0)  # the farthest two trunks can clash (crowns 7 m at most)


def crown_of(depth: float) -> float:
    """Crown radius (m) from the depth (m to the canopy edge) at the trunk."""
    return float(min(max(depth + 1.5, 2.5), 7.0))


def greedy_trunks(depth, X, Y, allow=None, cap=None, min_depth=MIN_DEPTH) -> list[tuple[float, float, float, float]]:
    """Trunks at the deepest canopy points, largest first, crowns kept apart (two trunks no closer than 0.75 x the sum
    of their crown radii). `depth`, `X`, `Y`: same-shape arrays (metres to the canopy edge, pixel centre in metres);
    `allow`: pixels that may take a trunk (others are passed over). Returns [(x, y, crown_r, depth)]."""
    d = depth.ravel()
    cand = np.argsort(-d)  # the same order as the first per-lot version (ties included), so its lists stay the same
    cand = cand[d[cand] >= min_depth]
    if allow is not None:
        cand = cand[allow.ravel()[cand]]
    xs, ys, ds = X.ravel()[cand].tolist(), Y.ravel()[cand].tolist(), d[cand].tolist()
    grid: dict[tuple[int, int], list] = {}
    out = []
    for x, y, dp in zip(xs, ys, ds, strict=False):
        r = min(max(dp + 1.5, 2.5), 7.0)
        cx, cy = int(x // REACH), int(y // REACH)
        hit = False
        for gx in (cx - 1, cx, cx + 1):
            for gy in (cy - 1, cy, cy + 1):
                for px_, py_, pr in grid.get((gx, gy), ()):
                    lim = 0.75 * (r + pr)
                    if (x - px_) ** 2 + (y - py_) ** 2 < lim * lim:
                        hit = True
                        break
                if hit:
                    break
            if hit:
                break
        if hit:
            continue
        grid.setdefault((cx, cy), []).append((x, y, r))
        out.append((x, y, r, dp))
        if cap and len(out) >= cap:
            break
    return out


def keep_off_cottage(trees: list[dict], ring: list[tuple[float, float]], margin: float = 2.5) -> list[dict]:
    """Trees whose trunk is at least crown radius + `margin` from the cottage box (`ring`: its 4 corners, local m)."""
    if len(ring) < 4:
        return list(trees)
    c = np.array(ring[:4], float)
    cen = c.mean(axis=0)
    e1, e2 = c[1] - c[0], c[2] - c[1]
    a_ = e1 if np.hypot(*e1) >= np.hypot(*e2) else e2
    hl, hw = max(np.hypot(*e1), np.hypot(*e2)) / 2, min(np.hypot(*e1), np.hypot(*e2)) / 2
    A = a_ / np.hypot(*a_)
    B = np.array([-A[1], A[0]])
    out = []
    for t in trees:
        v = np.array([t["x"], t["y"]]) - cen
        dx = max(abs(v @ A) - hl, 0.0)
        dy = max(abs(v @ B) - hw, 0.0)
        if math.hypot(dx, dy) >= t["crown_r"] + margin:
            out.append(t)
    return out


def export_web(trees: list[dict], lon0: float, lat0: float, unit_ring_ll, lot_id: str, out: Path) -> int:
    """Write the live view's tree list (lon/lat) for one lot: the cottage rule applied, not the camera's. Returns the
    number of trees written."""
    frame = D.Frame(lon0, lat0)
    ring = frame.ring(unit_ring_ll) if unit_ring_ll else []
    keep = keep_off_cottage(trees, ring)
    rng = np.random.default_rng(5)
    rows = []
    for i, t in enumerate(keep):
        mx, my = frame.merc_of_local(t["x"], t["y"])
        lon = math.degrees(mx / D.R_EARTH)
        lat = math.degrees(2 * math.atan(math.exp(my / D.R_EARTH)) - math.pi / 2)
        rows.append(
            {
                "lon": round(lon, 7),
                "lat": round(lat, 7),
                "height": t["height"],
                "crown_r": t["crown_r"],
                "variant": i % N_WEB_VARIANTS,
                "rot": round(float(rng.uniform(0, 2 * math.pi)), 3),
            }
        )
    out.write_text(json.dumps({"version": 1, "lot_id": lot_id, "trees": rows}, separators=(",", ":")))
    return len(rows)


def web_from_cache(web_dir: Path, lot_id: str) -> int:
    """export_web from the cached tree list and the still's sidecar JSON (no Blender run)."""
    side = json.loads((web_dir / f"{lot_id}.json").read_text())
    info = json.loads((CACHE / f"{lot_id}.json").read_text())
    lon0, lat0 = side["frame"]["origin_lonlat"]
    return export_web(
        info["trees"], lon0, lat0, (side.get("adu") or {}).get("ring_lonlat"), lot_id, web_dir / f"{lot_id}.trees.json"
    )


def main(inp: str, outp: str) -> None:
    import geopandas as gpd
    import rasterio
    from matplotlib.path import Path as MPath
    from pyproj import Transformer
    from rasterio.windows import from_bounds
    from scipy import ndimage

    a = json.loads(Path(inp).read_text())
    frame = D.Frame(a["lon0"], a["lat0"])
    half = a["half_m"]
    src = rasterio.open(a["cover"])
    to_src = Transformer.from_crs(4326, src.crs, always_xy=True)
    # lon/lat of the local square corners -> raster window
    corners = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            mx, my = frame.merc_of_local(sx * half, sy * half)
            lon = math.degrees(mx / D.R_EARTH)
            lat = math.degrees(2 * math.atan(math.exp(my / D.R_EARTH)) - math.pi / 2)
            corners.append(to_src.transform(lon, lat))
    xs, ys = [c[0] for c in corners], [c[1] for c in corners]
    win = from_bounds(min(xs), min(ys), max(xs), max(ys), src.transform)
    cls = src.read(1, window=win, boundless=True, fill_value=255)
    wt = src.window_transform(win)
    h, w = cls.shape
    tree = cls == TREE
    tree = ndimage.binary_opening(tree, iterations=1)
    # pixel centres -> local metres
    cols, rows = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
    ex, ey = wt * (cols.ravel(), rows.ravel())
    to_ll = Transformer.from_crs(src.crs, 4326, always_xy=True)
    lon, lat = to_ll.transform(ex, ey)
    k = frame.k
    mx = D.R_EARTH * np.radians(lon)
    my = D.R_EARTH * np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))
    lx = ((mx - frame.mx0) * k).reshape(h, w)
    ly = ((my - frame.my0) * k).reshape(h, w)
    pts = np.column_stack([lx.ravel(), ly.ravel()])
    blocked = np.zeros(h * w, bool)
    for poly in a["exclude"]:
        if len(poly) >= 3:
            blocked |= MPath(np.array(poly)).contains_points(pts)
    # streets: 3 m either side of the centreline
    st = gpd.read_parquet(a["streets"]).to_crs(4326)
    lon_c, lat_c = frame.lon0, frame.lat0
    dl = (half + 50) / 111000.0
    st = st.cx[lon_c - dl * 1.4 : lon_c + dl * 1.4, lat_c - dl : lat_c + dl]
    road = np.zeros(h * w, bool)
    for geom in st.geometry:
        c = np.array([frame.xy(x, y) for x, y in geom.coords])
        for p, q in zip(c[:-1], c[1:], strict=False):
            d = q - p
            L2 = float(d @ d) or 1e-9
            t = np.clip(((pts - p) @ d) / L2, 0, 1)
            near = np.hypot(*(pts - (p + t[:, None] * d)).T) < 3.0
            road |= near
    ok = tree & ~(blocked | road).reshape(h, w)
    px = abs(wt.a)
    depth = ndimage.distance_transform_edt(ok) * px  # metres to the canopy edge
    placed = greedy_trunks(depth, lx, ly, allow=(np.abs(lx) <= half) & (np.abs(ly) <= half), cap=901)
    rng = np.random.default_rng(11)
    trees = [
        {
            "x": round(x, 2),
            "y": round(y, 2),
            "crown_r": round(r, 2),
            "height": round(float(np.clip(2.2 * r + rng.normal(0, 1.0), 8.0, 18.0)), 2),
        }
        for x, y, r, _ in placed
    ]
    Path(outp).write_text(json.dumps({"trees": trees, "method": __doc__.split("Method: ")[1].strip()}))
    print(f"{len(trees)} trees")


# ------------------------------------------------------------------ the whole place, in tiles
TILE_Z = 16
TILE_MAGIC = b"BHT1"
TILE_REC = struct.Struct("<HHBBBB")  # x, y in the tile (1/65536, from the west and the north), height 0.1 m,
# crown radius 0.05 m, variant, turn (1/256 of a full turn)
DRIVE = Path.home() / "musa-drive"
COVER = DRIVE / "processed" / "{place}" / "cover_work" / "div7_3m_tta" / "tiles.vrt"  # Pittsburgh (render_lot.py)
STREETS = DRIVE / "processed" / "{place}" / "streets.parquet"
CHUNK = 1024  # pixels: one tile of the cover model
MARGIN = 64  # pixels read around a chunk, so the canopy depth and the spacing are right at its edges
_W: dict = {}  # worker state (fork)
# The cover each place's tree tiles read: the same source as its lot-level land cover
# (pipeline/vision/cover_lookup.py `source_for`). A model run is processed/<place>/cover_work/<run>/tiles.vrt
# (classes of pipeline/vision/labels.py, tree = 2, 255 = no data); Philadelphia reads the city's 2018 land cover
# raster (tree canopy = 1; 0 and 255 = no data), as its lot cover does: the NAIP model reads tree poorly there
# (docs/MODEL_CARD_landcover.md, "Philadelphia: a negative result").
PLACE_RUNS = {"pittsburgh": "div7_3m_tta"}
DEFAULT_RUN = "r34_c5_s0"
RASTERS = {"philadelphia": ("raw/landcover/philadelphia/landcover_2018.tif", 1, (0, 255), "landcover_2018")}


def cover_source(place: str, run: str | None = None, drive: Path = DRIVE) -> dict:
    """The cover a place's trees come from: {"path", "tree" (class value), "nodata" (values), "name", "tiles" (the
    model's per-tile folder, or None for a single raster)}. `run` picks a model run (cover_work/<run>) over the
    place's default."""
    if run is None and place in RASTERS:
        rel, tree, nodata, name = RASTERS[place]
        return {"path": str(drive / rel), "tree": tree, "nodata": tuple(nodata), "name": name, "tiles": None}
    run = run or PLACE_RUNS.get(place, DEFAULT_RUN)
    work = drive / "processed" / place / "cover_work" / run
    return {
        "path": str(work / "tiles.vrt"),
        "tree": TREE,
        "nodata": (255,),
        "name": f"model:{run}",
        "tiles": str(work / "tiles"),
    }


def chunk_grid(width: int, height: int, tiles_dir: Path | None = None) -> list[tuple[int, int]]:
    """The (row, col) chunks to do: the model's own tiles (r<row>_c<col>.tif) where it has a tile folder, else every
    CHUNK x CHUNK window of the raster (empty ones cost one read)."""
    if tiles_dir is not None and Path(tiles_dir).is_dir():
        got = sorted({tuple(int(v[1:]) for v in p.stem.split("_")) for p in Path(tiles_dir).glob("r*_c*.tif")})
        if got:
            return got
    return [(r, c) for r in range(-(-height // CHUNK)) for c in range(-(-width // CHUNK))]


def _merc_tile(lon, lat, z=TILE_Z):
    """Fractional web-mercator tile coordinates (x east, y south) at zoom z."""
    n = 1 << z
    x = (np.asarray(lon, float) + 180.0) / 360.0 * n
    la = np.radians(np.asarray(lat, float))
    y = (1.0 - np.log(np.tan(la) + 1.0 / np.cos(la)) / math.pi) / 2.0 * n
    return x, y


def _tile_lonlat(x, y, z=TILE_Z):
    n = 1 << z
    lon = np.asarray(x, float) / n * 360.0 - 180.0
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * np.asarray(y, float) / n))))
    return lon, lat


def place_buildings(place_dir: Path):
    """Every building outline of the place's lot records (lon/lat shapely polygons)."""
    import glob
    import os

    from shapely.geometry import shape

    out = []
    for head in sorted(glob.glob(str(place_dir / "detail" / "*.json.gz"))):
        name = os.path.basename(head)
        if name.count(".") != 2:  # .geom / .p2 chunks; heads are <GEOID>.json.gz
            continue
        for r in D._records_of_tract(place_dir, name.split(".")[0]):
            for b in r.get("buildings") or []:
                g = b.get("polygon")
                if g and g.get("type") in ("Polygon", "MultiPolygon"):
                    with contextlib.suppress(Exception):
                        out.append(shape(g))
    return out


def _chunk(rc):
    """Trunks of one chunk of the cover model: the place-wide rules (buildings, 3 m either side of streets), then
    greedy_trunks over the chunk and its margin; the trunks inside the chunk itself are returned."""
    from rasterio import features
    from rasterio.windows import Window
    from scipy import ndimage

    r, c = rc
    import rasterio

    if "src" not in _W:  # each worker opens the raster itself (no GDAL handle across the fork)
        _W["src"] = rasterio.open(_W["path"])
    src, bld, st = _W["src"], _W["bld"], _W["streets"]
    tv, nodata, unit = _W["tree"], _W["nodata"], _W["unit"]  # unit: metres per CRS unit
    win = Window(c * CHUNK - MARGIN, r * CHUNK - MARGIN, CHUNK + 2 * MARGIN, CHUNK + 2 * MARGIN)
    cls = src.read(1, window=win, boundless=True, fill_value=nodata[-1])
    core = cls[MARGIN:-MARGIN, MARGIN:-MARGIN]
    stats = (int((~np.isin(core, nodata)).sum()), int((core == tv).sum()))
    if not stats[1]:
        return np.zeros((0, 4)), stats
    wt = src.window_transform(win)
    tree = ndimage.binary_opening(cls == tv, iterations=1)
    x0, y1 = wt * (0, 0)
    x1, y0 = wt * (cls.shape[1], cls.shape[0])
    shapes = []
    for tree_idx, geoms in ((bld[0], bld[1]), (st[0], st[1])):
        for k in tree_idx.query(_W["box"](x0, y0, x1, y1)):
            shapes.append((geoms[k], 1))
    if shapes:
        tree &= features.rasterize(shapes, out_shape=cls.shape, transform=wt, fill=0, dtype="uint8") == 0
    depth = ndimage.distance_transform_edt(tree) * abs(wt.a) * unit
    cols, rows = np.meshgrid(np.arange(cls.shape[1]) + 0.5, np.arange(cls.shape[0]) + 0.5)
    X, Y = wt * (cols, rows)
    got = greedy_trunks(depth, X * unit, Y * unit)
    if not got:
        return np.zeros((0, 4)), stats
    a = np.array(got)  # metres (CRS x unit)
    cx0, cy1 = (v * unit for v in wt * (MARGIN, MARGIN))
    cx1, cy0 = (v * unit for v in wt * (MARGIN + CHUNK, MARGIN + CHUNK))
    inside = (a[:, 0] >= cx0) & (a[:, 0] < cx1) & (a[:, 1] > cy0) & (a[:, 1] <= cy1)
    return a[inside], stats


def _settle(a: np.ndarray) -> np.ndarray:
    """Across chunk edges: two trunks closer than 0.75 x their crowns -> keep the deeper (the same greedy order)."""
    from scipy.spatial import cKDTree

    order = np.argsort(-a[:, 3], kind="stable")
    a = a[order]
    pairs = cKDTree(a[:, :2]).query_pairs(REACH, output_type="ndarray")
    if not len(pairs):
        return a
    i, j = pairs[:, 0], pairs[:, 1]
    d = np.hypot(*(a[i, :2] - a[j, :2]).T)
    clash = d < 0.75 * (a[i, 2] + a[j, 2])
    i, j = np.minimum(i, j)[clash], np.maximum(i, j)[clash]
    later: dict[int, list[int]] = {}
    for p, q in zip(i.tolist(), j.tolist(), strict=False):
        later.setdefault(p, []).append(q)
    gone = np.zeros(len(a), bool)
    for p in sorted(later):
        if not gone[p]:
            gone[later[p]] = True
    return a[~gone]


def place_trees(
    place: str, lots_dir: Path, workers: int = 8, out_dir: Path | None = None, run: str | None = None
) -> dict:
    """Trees for a whole place, written as tiles: <lots_dir>/<place>/trees/{z}/{x}/{y}.bin plus index.json. Rules
    applied: the place-wide ones (off every building of the place's lot records, 3 m either side of every street
    centreline). The lot's own rules (the cottage box and a band, the buildable area) are the reader's: the browser
    (app/src/tool/render/trees.ts) and render_lot.py apply them for the open lot."""
    import multiprocessing as mp
    import time

    import geopandas as gpd
    import rasterio
    from shapely import STRtree, box

    t0 = time.time()
    place_dir = lots_dir / place
    cov = cover_source(place, run)
    if not Path(cov["path"]).exists():
        raise SystemExit(f"no land cover for {place}: {cov['path']} (pick a run with --run)")
    src = rasterio.open(cov["path"])
    unit = float(src.crs.linear_units_factor[1])  # metres per CRS unit (US feet in EPSG:2272)
    print(f"cover {cov['name']}: {src.width} x {src.height} px of {abs(src.transform.a) * unit:.2f} m")
    blds = gpd.GeoSeries(place_buildings(place_dir), crs=4326).to_crs(src.crs)
    blds = blds.make_valid()
    st = gpd.read_parquet(str(STREETS).format(place=place)).to_crs(src.crs).geometry.buffer(3.0 / unit)
    print(f"{len(blds)} buildings, {len(st)} streets ({time.time() - t0:.0f} s)")
    bg, sg = list(blds.values), list(st.values)
    _W.update(
        path=cov["path"],
        bld=(STRtree(bg), bg),
        streets=(STRtree(sg), sg),
        box=box,
        tree=cov["tree"],
        nodata=cov["nodata"],
        unit=unit,
    )
    chunks = chunk_grid(src.width, src.height, Path(cov["tiles"]) if cov["tiles"] else None)
    with mp.get_context("fork").Pool(workers) as pool:
        res = pool.map(_chunk, chunks, chunksize=1)
    _W.clear()
    a = np.concatenate([r[0] for r in res if len(r[0])]) if any(len(r[0]) for r in res) else np.zeros((0, 4))
    n_raw = len(a)
    a = _settle(a)
    valid = sum(r[1][0] for r in res)
    print(f"{n_raw} trunks, {len(a)} after the chunk edges ({time.time() - t0:.0f} s)")
    from pyproj import Transformer

    lon, lat = Transformer.from_crs(src.crs, 4326, always_xy=True).transform(a[:, 0] / unit, a[:, 1] / unit)
    rng = np.random.default_rng(23)
    r_ = a[:, 2]
    height = np.clip(2.2 * r_ + rng.normal(0, 1.0, len(a)), 8.0, 18.0)
    variant = rng.integers(0, N_WEB_VARIANTS, len(a))
    rot = rng.integers(0, 256, len(a))
    out = out_dir or (place_dir / "trees")
    info = write_tiles(
        out,
        lon,
        lat,
        height,
        r_,
        variant,
        rot,
        meta={"place": place, "cover": cov["name"], "cover_pixels": int(valid), "seconds": round(time.time() - t0)},
    )
    print(
        f"{info['count']} trees in {len(info['tiles'])} tiles, {info['bytes'] / 1e6:.1f} MB ({time.time() - t0:.0f} s)"
    )
    return info


def write_tiles(out: Path, lon, lat, height, crown_r, variant, rot, meta: dict | None = None) -> dict:
    """Write the tree tiles and index.json (old tiles removed). Returns the index."""
    import shutil

    fx, fy = _merc_tile(lon, lat)
    tx, ty = np.floor(fx).astype(np.int64), np.floor(fy).astype(np.int64)
    qx = np.clip(np.floor((fx - tx) * 65536), 0, 65535).astype(np.uint16)
    qy = np.clip(np.floor((fy - ty) * 65536), 0, 65535).astype(np.uint16)
    qh = np.clip(np.round(np.asarray(height) * 10), 0, 255).astype(np.uint8)
    qr = np.clip(np.round(np.asarray(crown_r) * 20), 0, 255).astype(np.uint8)
    rec = np.zeros(len(qx), dtype=[("x", "<u2"), ("y", "<u2"), ("h", "u1"), ("r", "u1"), ("v", "u1"), ("t", "u1")])
    rec["x"], rec["y"], rec["h"], rec["r"] = qx, qy, qh, qr
    rec["v"], rec["t"] = np.asarray(variant, np.uint8), np.asarray(rot, np.uint8)
    if (out / str(TILE_Z)).exists():
        shutil.rmtree(out / str(TILE_Z))
    key = tx * (1 << 24) + ty
    order = np.argsort(key, kind="stable")
    key, rec, tx, ty = key[order], rec[order], tx[order], ty[order]
    starts = np.flatnonzero(np.r_[True, key[1:] != key[:-1]])
    ends = np.r_[starts[1:], len(key)]
    tiles, total = {}, 0
    for s0, s1 in zip(starts, ends, strict=False):
        x, y = int(tx[s0]), int(ty[s0])
        f = out / str(TILE_Z) / str(x) / f"{y}.bin"
        f.parent.mkdir(parents=True, exist_ok=True)
        body = TILE_MAGIC + struct.pack("<I", s1 - s0) + rec[s0:s1].tobytes()
        f.write_bytes(body)
        tiles[f"{x}/{y}"] = int(s1 - s0)
        total += len(body)
    lon_a, lat_a = np.asarray(lon), np.asarray(lat)
    index = {
        "version": 1,
        "format": "BHT1",
        "z": TILE_Z,
        "count": int(len(qx)),
        "bytes": total,
        "bbox": [
            round(float(lon_a.min()), 5),
            round(float(lat_a.min()), 5),
            round(float(lon_a.max()), 5),
            round(float(lat_a.max()), 5),
        ]
        if len(qx)
        else None,
        "record": "8-byte header 'BHT1' + uint32 count, then per tree (little-endian): uint16 x, uint16 y (position in the "
        "tile, 1/65536 of its width from the west and from the north edge), uint8 height (0.1 m), uint8 crown "
        "radius (0.05 m), uint8 variant, uint8 turn (1/256 of a full turn)",
        "rules": "off every building of the place's lot records and 3 m either side of every street centreline; the lot's own "
        "rules (the tested cottage and a band, the buildable area) are applied by the reader",
        "method": __doc__.split("Method: ")[1].strip(),
        **(meta or {}),
        "tiles": tiles,
    }
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    return index


def read_tiles(trees_dir: Path, west: float, south: float, east: float, north: float) -> list[dict]:
    """The trees of the tiles covering a lon/lat box (from the index; none when there is no index):
    [{"lon", "lat", "height", "crown_r", "variant", "rot"}]."""
    ix_path = trees_dir / "index.json"
    if not ix_path.exists():
        return []
    ix = json.loads(ix_path.read_text())
    z = ix.get("z", TILE_Z)
    x0, y0 = _merc_tile(west, north, z)
    x1, y1 = _merc_tile(east, south, z)
    out = []
    for x in range(int(x0), int(x1) + 1):
        for y in range(int(y0), int(y1) + 1):
            if f"{x}/{y}" not in ix["tiles"]:
                continue
            b = (trees_dir / str(z) / str(x) / f"{y}.bin").read_bytes()
            if b[:4] != TILE_MAGIC:
                continue
            n = struct.unpack("<I", b[4:8])[0]
            for i in range(n):
                qx, qy, qh, qr, v, t = TILE_REC.unpack_from(b, 8 + i * TILE_REC.size)
                lo, la = _tile_lonlat(x + (qx + 0.5) / 65536, y + (qy + 0.5) / 65536, z)
                out.append(
                    {
                        "lon": float(lo),
                        "lat": float(la),
                        "height": qh / 10,
                        "crown_r": qr / 20,
                        "variant": v,
                        "rot": t / 256 * 2 * math.pi,
                    }
                )
    return out


if __name__ == "__main__":
    if sys.argv[1] == "--place":
        import argparse

        ap = argparse.ArgumentParser(prog="lot_trees.py --place")
        ap.add_argument("place")
        ap.add_argument("--lots-dir", default=str(DRIVE / "lots"))
        ap.add_argument("--workers", type=int, default=8)
        ap.add_argument("--out", default=None, help="tile folder (default <lots-dir>/<place>/trees)")
        ap.add_argument(
            "--run", default=None, help="land cover model run (cover_work/<run>) instead of the place's own"
        )
        o = ap.parse_args(sys.argv[2:])
        place_trees(o.place, Path(o.lots_dir), o.workers, Path(o.out) if o.out else None, o.run)
    elif sys.argv[1] == "--web":
        wd = Path(sys.argv[2])
        for lot in sys.argv[3:]:
            print(lot, web_from_cache(wd, lot), "trees")
        D.write_render_index(wd)
    else:
        main(sys.argv[1], sys.argv[2])
