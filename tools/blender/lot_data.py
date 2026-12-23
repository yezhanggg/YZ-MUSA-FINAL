"""Lot inputs for render_lot.py: the lot record, its neighbours' buildings, the tested cottage box, terrain heights and
the aerial photo mosaics. Standard library + numpy; image decoding goes through a callback so this also runs in
Blender (bpy images) without Pillow.

Local frame: web-mercator metres scaled by cos(latitude of the origin), so x = east, y = north in true metres (error
under 0.01 % over a kilometre) and the aerial tiles map onto it linearly.
"""

from __future__ import annotations

import glob
import gzip
import json
import math
import os
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

R_EARTH = 6378137.0
FT = 0.3048
HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent

PEMA = "https://imagery.pasda.psu.edu/arcgis/rest/services/PEMAImagery2021_2023cache/MapServer/tile/{z}/{y}/{x}"
ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
UA = "lot-render/1.0 (static research renders)"

# Height when the record has none, by building role (ft).
DEFAULT_HEIGHT_FT = {"main": 26.0, "garage": 11.0, "shed": 8.0}


# ------------------------------------------------------------------ projection
def merc(lon: float, lat: float) -> tuple[float, float]:
    return R_EARTH * math.radians(lon), R_EARTH * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


class Frame:
    """lon/lat <-> local metres around an origin."""

    def __init__(self, lon0: float, lat0: float):
        self.lon0, self.lat0 = lon0, lat0
        self.k = math.cos(math.radians(lat0))
        self.mx0, self.my0 = merc(lon0, lat0)

    def xy(self, lon: float, lat: float) -> tuple[float, float]:
        mx, my = merc(lon, lat)
        return (mx - self.mx0) * self.k, (my - self.my0) * self.k

    def ring(self, coords) -> list[tuple[float, float]]:
        pts = [self.xy(c[0], c[1]) for c in coords]
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts = pts[:-1]
        return pts

    def merc_of_local(self, x: float, y: float) -> tuple[float, float]:
        return self.mx0 + x / self.k, self.my0 + y / self.k


def write_render_index(web_dir: Path) -> None:
    """renders/index.json: the lots that have a still (and a tree list for the live view) in this folder, so the app
    asks once per place instead of probing each lot (app/src/tool/render/still.ts)."""
    lots = sorted(p.stem for p in web_dir.glob("*.webp"))
    trees = sorted(p.name[: -len(".trees.json")] for p in web_dir.glob("*.trees.json"))
    (web_dir / "index.json").write_text(
        json.dumps(
            {"version": 1, "stills": {k: f"{k}.webp" for k in lots}, "trees": {k: f"{k}.trees.json" for k in trees}},
            indent=2,
        )
    )


# ------------------------------------------------------------------ lot records
def _gz(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def _records_of_tract(place_dir: Path, tract: str) -> list[dict]:
    """Every lot record of a tract with its geometry joined (the same steps as load.ts, minus citations)."""
    head = _gz(place_dir / "detail" / f"{tract}.json.gz")
    lots = list(head["lots"])
    for f in head.get("more") or []:
        lots += _gz(place_dir / "detail" / f)["lots"]
    if head.get("geometry") and head["geometry"] != "inline":
        geo = {g["id"]: g for g in _gz(place_dir / "detail" / head["geometry"])["lots"]}
        for r in lots:
            g = geo.get(r["lot"]["id"])
            if not g:
                continue
            r["lot"].update(g["lot"])
            r["buildable_geom"] = g.get("buildable")
            for i, b in enumerate(r["buildings"]):
                if i < len(g["buildings"]) and g["buildings"][i]:
                    b["polygon"] = g["buildings"][i]
    return lots


def lot_record(place_dir: Path, lot_id: str) -> dict:
    tracts = json.loads((place_dir / "lot_tract.json").read_text())
    tract = tracts[lot_id]
    for r in _records_of_tract(place_dir, tract):
        if r["lot"]["id"] == lot_id:
            return r
    raise KeyError(f"{lot_id} not in tract {tract}")


def _outer(poly) -> list:
    """Outer ring of a Polygon / MultiPolygon geometry (largest part)."""
    if not poly:
        return []
    if poly["type"] == "Polygon":
        return poly["coordinates"][0]
    parts = [p[0] for p in poly["coordinates"]]
    return max(parts, key=len) if parts else []


def building_height_ft(b: dict) -> float:
    h = b.get("height_ft")
    if isinstance(h, (int, float)) and 6 <= h <= 200:
        return float(h)
    return DEFAULT_HEIGHT_FT.get(b.get("role") or "main", 20.0)


def neighbour_buildings(place_dir: Path, lon: float, lat: float, radius_m: float, cache: Path) -> list[dict]:
    """Buildings of every lot of the place within radius_m of a point: {lot_id, id, role, height_ft, ring (lon,lat)},
    whatever tract the lot is in, then the context buildings (footprints on no lot record: churches, shops, schools;
    lot_id None, source "context", context_buildings.py) within the same square.
    Scans every tract file once per point and caches the lots' part (about 30 s the first time)."""
    import context_buildings as CB

    ctx = [CB.as_neighbour(b) for b in CB.load_near(place_dir, lon, lat, radius_m)]
    key = cache / f"{place_dir.name}_{lon:.5f}_{lat:.5f}_{int(radius_m)}.json"
    if key.exists():
        return json.loads(key.read_text()) + ctx
    dlat = radius_m / 110540.0
    dlon = radius_m / (111320.0 * math.cos(math.radians(lat)))
    out = []
    for head_path in sorted(glob.glob(str(place_dir / "detail" / "*.json.gz"))):
        name = os.path.basename(head_path)
        if name.count(".") != 2:  # skip .geom / .p2 chunks; heads are <GEOID>.json.gz
            continue
        tract = name.split(".")[0]
        try:
            recs = _records_of_tract(place_dir, tract)
        except Exception as e:  # noqa: BLE001
            print("  skip tract", tract, e)
            continue
        for r in recs:
            ring = _outer(r["lot"].get("polygon"))
            if not ring:
                continue
            lo, la = ring[0][0], ring[0][1]
            if abs(lo - lon) > dlon * 1.3 or abs(la - lat) > dlat * 1.3:
                continue
            for b in r["buildings"]:
                br = _outer(b.get("polygon"))
                if len(br) < 4:
                    continue
                out.append(
                    {
                        "lot_id": r["lot"]["id"],
                        "id": b.get("id"),
                        "role": b.get("role"),
                        "source": b.get("source"),
                        "height_ft": building_height_ft(b),
                        "height_source": b.get("height_source"),
                        "ring": br,
                    }
                )
    cache.mkdir(parents=True, exist_ok=True)
    key.write_text(json.dumps(out))
    return out + ctx


def adu_box(place_dir: Path, lot_id: str, design: str | None = None) -> dict:
    """The tested cottage of the lot, from the app's own code (tools/blender/adu_box.mts); with a Design Studio file,
    also its exterior (exterior, exterior_ring, exterior_own_size, exterior_fits)."""
    node = shutil.which("node") or next(
        (p for p in glob.glob(os.path.expanduser("~/.nvm/versions/node/*/bin/node"))), None
    )
    if not node:
        raise RuntimeError("node not found: needed to run tools/blender/adu_box.mts")
    cmd = [
        node,
        "--experimental-transform-types",
        "--no-warnings",
        "--import",
        str(HERE / "ts_register.mjs"),
        str(HERE / "adu_box.mts"),
        str(place_dir),
        lot_id,
    ] + ([str(design)] if design else [])
    res = subprocess.run(cmd, cwd=str(REPO), capture_output=True, text=True, timeout=180)
    if res.returncode != 0:
        raise RuntimeError(f"adu_box.mts failed: {res.stderr[-2000:]}")
    return json.loads(res.stdout.strip().splitlines()[-1])


# ------------------------------------------------------------------ geometry helpers
def hull(pts):
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def min_area_rect(pts):
    """Minimum-area bounding rectangle: (centre, long unit vector, half long, half short)."""
    h = hull(pts)
    best = None
    for i in range(len(h)):
        ax, ay = h[(i + 1) % len(h)][0] - h[i][0], h[(i + 1) % len(h)][1] - h[i][1]
        n = math.hypot(ax, ay)
        if n < 1e-6:
            continue
        ux, uy = ax / n, ay / n
        s = [p[0] * ux + p[1] * uy for p in h]
        t = [-p[0] * uy + p[1] * ux for p in h]
        area = (max(s) - min(s)) * (max(t) - min(t))
        if best is None or area < best[0]:
            best = (area, ux, uy, min(s), max(s), min(t), max(t))
    _, ux, uy, s0, s1, t0, t1 = best
    cs, ct = (s0 + s1) / 2, (t0 + t1) / 2
    centre = (cs * ux - ct * uy, cs * uy + ct * ux)
    hs, ht = (s1 - s0) / 2, (t1 - t0) / 2
    if hs >= ht:
        return centre, (ux, uy), hs, ht
    return centre, (-uy, ux), ht, hs


# ------------------------------------------------------------------ tiles
def tile_range(frame: Frame, half: float, z: int):
    """Tiles at zoom z covering the local square [-half, half]^2; returns (x0, x1, y0, y1) inclusive."""
    T = 2 * math.pi * R_EARTH / (1 << z)
    mxa, mya = frame.merc_of_local(-half, -half)
    mxb, myb = frame.merc_of_local(half, half)
    tx0 = int((mxa + math.pi * R_EARTH) // T)
    tx1 = int((mxb + math.pi * R_EARTH) // T)
    ty0 = int((math.pi * R_EARTH - myb) // T)
    ty1 = int((math.pi * R_EARTH - mya) // T)
    return tx0, tx1, ty0, ty1


def tiles_local_bounds(frame: Frame, z: int, tx0: int, tx1: int, ty0: int, ty1: int):
    """Local (x0, x1, y0, y1) of a block of tiles (outer edges)."""
    T = 2 * math.pi * R_EARTH / (1 << z)
    mx0 = tx0 * T - math.pi * R_EARTH
    mx1 = (tx1 + 1) * T - math.pi * R_EARTH
    my1 = math.pi * R_EARTH - ty0 * T
    my0 = math.pi * R_EARTH - (ty1 + 1) * T
    return (
        (mx0 - frame.mx0) * frame.k,
        (mx1 - frame.mx0) * frame.k,
        (my0 - frame.my0) * frame.k,
        (my1 - frame.my0) * frame.k,
    )


def _fetch(url: str, dest: Path) -> bool:
    tmp = dest.with_suffix(".part")
    r = subprocess.run(["curl", "-sfL", "-m", "40", "--retry", "2", "-A", UA, "-o", str(tmp), url], capture_output=True)
    if r.returncode != 0 or not tmp.exists() or tmp.stat().st_size < 200:
        tmp.unlink(missing_ok=True)
        return False
    head = tmp.read_bytes()[:4]
    if not (head[:3] == b"\xff\xd8\xff" or head == b"\x89PNG"):
        tmp.unlink(missing_ok=True)
        return False
    tmp.rename(dest)
    return True


# One source per ring (as the live view, app/src/tool/render/aerialPolicy.ts): every PEMA tile is tried with
# retries; if more than MIX_LIMIT of a ring's tiles still fail, the whole ring comes from Esri, so a mosaic is never
# a patchwork of leaf-off PEMA and summer Esri tiles. A PEMA ring's few gaps get the ring's mean colour.
MIX_LIMIT = 0.15
RETRY_DELAYS = (0.4, 1.2)


def _fetch_retry(url: str, dest: Path) -> bool:
    for i in range(len(RETRY_DELAYS) + 1):
        if _fetch(url, dest):
            return True
        if i < len(RETRY_DELAYS):
            time.sleep(RETRY_DELAYS[i])
    return False


def _fetch_source(src: str, url: str, z: int, tiles: list[tuple[int, int]], cache: Path, workers: int) -> dict:
    def one(xy):
        x, y = xy
        p = cache / src / str(z) / str(x) / f"{y}.img"
        if p.exists() and p.stat().st_size > 200:
            return xy, p
        p.parent.mkdir(parents=True, exist_ok=True)
        return xy, (p if _fetch_retry(url.format(z=z, x=x, y=y), p) else None)

    with ThreadPoolExecutor(max_workers=workers) as ex:
        return dict(ex.map(one, tiles))


def fetch_tiles(z: int, tiles: list[tuple[int, int]], cache: Path, workers: int = 4) -> dict:
    """Aerial tiles of one ring, one source: PEMA, or Esri World Imagery for all of them when more than MIX_LIMIT
    of the PEMA tiles fail. Cached as files. Returns {(x, y): (path or None, source or None)}."""
    pema = _fetch_source("pema", PEMA, z, tiles, cache, workers)
    failed = sum(p is None for p in pema.values())
    if failed <= MIX_LIMIT * len(tiles):
        return {xy: (p, "pema" if p else None) for xy, p in pema.items()}
    print(f"  aerial z{z}: {failed} of {len(tiles)} PEMA tiles failed, the whole ring from Esri")
    esri = _fetch_source("esri", ESRI, z, tiles, cache, workers)
    return {xy: (p, "esri" if p else None) for xy, p in esri.items()}


# Esri's summer photo toward PEMA's leaf-off look (the live view's LEAF_OFF): less saturation, less green, warmer.
LEAF_OFF = dict(sat=0.6, gain=(1.03, 0.95, 0.93), offset=(6, 3, 0))


def leaf_off(img: np.ndarray) -> np.ndarray:
    a = img.astype(np.float32)
    y = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    a = y[..., None] + LEAF_OFF["sat"] * (a - y[..., None])
    a = a * np.array(LEAF_OFF["gain"], np.float32) + np.array(LEAF_OFF["offset"], np.float32)
    return np.clip(a + 0.5, 0, 255).astype(np.uint8)


# Shade lift (as the live view's shadeLift, app/src/tool/render/aerialPolicy.ts): a leaf-off wood seen straight down
# is mostly trunks, branches and their long winter shadows, so its photo averages a third darker than open ground
# (local luma about 70 against 110 on Beacon St). Draped as the ground's colour and lit again by the sun, that reads
# as a dark mush. Where the photo's local mean (a WINDOW_M box) is below TARGET, every pixel there is scaled up by
# (TARGET / mean) ** POWER, at most MAX: a smooth multiplier, so the photo's own detail, hue and contrast stay; open
# ground, roofs and paving (local mean above TARGET) are untouched. Values are sRGB levels (0-255).
LIFT = dict(target=100.0, power=0.6, max=1.35, window_m=5.0)


def _box1d(a: np.ndarray, r: int, axis: int) -> np.ndarray:
    """Mean over a 2r+1 window along one axis (edges clamped), by running sums."""
    n = a.shape[axis]
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return (hi - lo) / (2 * r + 1)


def lift_gain(luma: np.ndarray, px_m: float) -> np.ndarray:
    """The shade lift's multiplier for a luma image (sRGB levels) of px_m metres a pixel."""
    r = max(1, int(round(LIFT["window_m"] / px_m / 2)))
    m = _box1d(_box1d(luma.astype(np.float64), r, 0), r, 1)
    return np.clip((LIFT["target"] / np.maximum(m, 1.0)) ** LIFT["power"], 1.0, LIFT["max"])


def shade_lift(img: np.ndarray, px_m: float) -> np.ndarray:
    """img (uint8 HxWx3) with the shade lift applied."""
    a = img[..., :3].astype(np.float32)
    g = lift_gain(a @ np.array([0.2126, 0.7152, 0.0722], np.float32), px_m)
    return np.clip(a * g[..., None].astype(np.float32) + 0.5, 0, 255).astype(np.uint8)


def tile_px_m(frame: Frame, z: int, tile_px: int = 256) -> float:
    """Ground size of one photo pixel at zoom z (local metres)."""
    return 2 * math.pi * R_EARTH / (1 << z) / tile_px * frame.k


def mosaic(frame: Frame, half: float, z: int, cache: Path, decode, tile_px: int = 256):
    """Aerial mosaic of the square [-half, half]^2 at zoom z: (uint8 HxWx3 array, north row first; local bounds;
    sources used). decode(path) -> uint8 HxWx3 array, north row first."""
    tx0, tx1, ty0, ty1 = tile_range(frame, half, z)
    tiles = [(x, y) for y in range(ty0, ty1 + 1) for x in range(tx0, tx1 + 1)]
    got = fetch_tiles(z, tiles, cache)
    W, H = (tx1 - tx0 + 1) * tile_px, (ty1 - ty0 + 1) * tile_px
    img = np.zeros((H, W, 3), np.uint8)
    have = np.zeros((H, W), bool)
    srcs = set()
    for (x, y), (p, src) in got.items():
        if p is None:
            continue
        a = decode(p)
        if a.shape[0] != tile_px:
            continue
        r0, c0 = (y - ty0) * tile_px, (x - tx0) * tile_px
        img[r0 : r0 + tile_px, c0 : c0 + tile_px] = a[..., :3]
        have[r0 : r0 + tile_px, c0 : c0 + tile_px] = True
        srcs.add(src)
    if "esri" in srcs:  # a display adjustment, recorded in the sources
        img = leaf_off(img)
        srcs.add("leaf-off colour adjusted")
    if have.any() and not have.all():
        img[~have] = img[have].mean(axis=0).astype(np.uint8)
    return img, tiles_local_bounds(frame, z, tx0, tx1, ty0, ty1), sorted(srcs), len(tiles)


# ------------------------------------------------------------------ terrain
def terrain_grid(pm, frame: Frame, half: float, z: int, decode_png):
    """Heights (m, above sea level) of the Terrarium tiles covering [-half, half]^2: (array, south row first, local
    bounds of the pixel centres)."""
    tx0, tx1, ty0, ty1 = tile_range(frame, half, z)
    n = 256
    H = np.full(((ty1 - ty0 + 1) * n, (tx1 - tx0 + 1) * n), np.nan, np.float64)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            b = pm.get(z, tx, ty)
            if not b:
                continue
            a = decode_png(b).astype(np.float64)
            h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
            H[(ty - ty0) * n : (ty - ty0 + 1) * n, (tx - tx0) * n : (tx - tx0 + 1) * n] = h
    if np.isnan(H).all():
        raise RuntimeError("no terrain tiles here")
    if np.isnan(H).any():  # fill holes with the mean (outside the city's DEM)
        H[np.isnan(H)] = np.nanmean(H)
    x0, x1, y0, y1 = tiles_local_bounds(frame, z, tx0, tx1, ty0, ty1)
    px = (x1 - x0) / H.shape[1]
    py = (y1 - y0) / H.shape[0]
    H = H[::-1].copy()  # south row first
    return H, (x0 + px / 2, x1 - px / 2, y0 + py / 2, y1 - py / 2)


class Heights:
    """Bicubic (Catmull-Rom) sampling of a height grid, after a light smoothing that removes the 0.1 m steps."""

    def __init__(self, grid: np.ndarray, bounds):
        g = grid
        k = np.array([1, 4, 6, 4, 1], float) / 16  # binomial blur, ~1 pixel
        g = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 2, mode="edge"), k, mode="valid"), 1, g)
        g = np.apply_along_axis(lambda c: np.convolve(np.pad(c, 2, mode="edge"), k, mode="valid"), 0, g)
        self.g = g
        self.x0, self.x1, self.y0, self.y1 = bounds
        self.ny, self.nx = g.shape
        self.dx = (self.x1 - self.x0) / (self.nx - 1)
        self.dy = (self.y1 - self.y0) / (self.ny - 1)

    def __call__(self, x, y):
        x = np.asarray(x, float)
        y = np.asarray(y, float)
        fx = np.clip((x - self.x0) / self.dx, 1, self.nx - 3)
        fy = np.clip((y - self.y0) / self.dy, 1, self.ny - 3)
        ix = np.floor(fx).astype(int)
        iy = np.floor(fy).astype(int)
        tx = fx - ix
        ty = fy - iy

        def w(t):
            t2, t3 = t * t, t * t * t
            return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2]

        wx, wy = w(tx), w(ty)
        out = np.zeros_like(fx)
        for j in range(4):
            row = np.zeros_like(fx)
            for i in range(4):
                row += wx[i] * self.g[iy + j - 1, ix + i - 1]
            out += wy[j] * row
        return out
