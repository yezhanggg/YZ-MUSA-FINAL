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

import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lot_data as D  # noqa: E402

TREE = 2  # 5-class cover model: other, building, tree, open, hard (pipeline/vision/labels.py)


N_WEB_VARIANTS = 4  # leaf-off variants of the live view (app/src/tool/render/trees.ts)
CACHE = Path.home() / "musa-drive" / "cache" / "render_trees"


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
        rows.append({"lon": round(lon, 7), "lat": round(lat, 7), "height": t["height"], "crown_r": t["crown_r"],
                     "variant": i % N_WEB_VARIANTS, "rot": round(float(rng.uniform(0, 2 * math.pi)), 3)})
    out.write_text(json.dumps({"version": 1, "lot_id": lot_id, "trees": rows}, separators=(",", ":")))
    return len(rows)


def web_from_cache(web_dir: Path, lot_id: str) -> int:
    """export_web from the cached tree list and the still's sidecar JSON (no Blender run)."""
    side = json.loads((web_dir / f"{lot_id}.json").read_text())
    info = json.loads((CACHE / f"{lot_id}.json").read_text())
    lon0, lat0 = side["frame"]["origin_lonlat"]
    return export_web(info["trees"], lon0, lat0, (side.get("adu") or {}).get("ring_lonlat"), lot_id, web_dir / f"{lot_id}.trees.json")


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
    st = st.cx[lon_c - dl * 1.4:lon_c + dl * 1.4, lat_c - dl:lat_c + dl]
    road = np.zeros(h * w, bool)
    for geom in st.geometry:
        c = np.array([frame.xy(x, y) for x, y in geom.coords])
        for p, q in zip(c[:-1], c[1:]):
            d = q - p
            L2 = float(d @ d) or 1e-9
            t = np.clip(((pts - p) @ d) / L2, 0, 1)
            near = np.hypot(*(pts - (p + t[:, None] * d)).T) < 3.0
            road |= near
    ok = tree & ~(blocked | road).reshape(h, w)
    px = abs(wt.a)
    depth = ndimage.distance_transform_edt(ok) * px  # metres to the canopy edge
    order = np.argsort(-depth.ravel())
    placed: list[tuple[float, float, float]] = []
    rng = np.random.default_rng(11)
    for idx in order:
        dpt = depth.ravel()[idx]
        if dpt < 1.2:
            break
        x, y = float(lx.ravel()[idx]), float(ly.ravel()[idx])
        if abs(x) > half or abs(y) > half:
            continue
        r = float(np.clip(dpt + 1.5, 2.5, 7.0))
        if any(math.hypot(x - px_, y - py_) < 0.75 * (r + pr) for px_, py_, pr in placed):
            continue
        placed.append((x, y, r))
        if len(placed) > 900:
            break
    trees = [{"x": round(x, 2), "y": round(y, 2), "crown_r": round(r, 2),
              "height": round(float(np.clip(2.2 * r + rng.normal(0, 1.0), 8.0, 18.0)), 2)} for x, y, r in placed]
    Path(outp).write_text(json.dumps({"trees": trees, "method": __doc__.split("Method: ")[1].strip()}))
    print(f"{len(trees)} trees")


if __name__ == "__main__":
    if sys.argv[1] == "--web":
        wd = Path(sys.argv[2])
        for lot in sys.argv[3:]:
            print(lot, web_from_cache(wd, lot), "trees")
        D.write_render_index(wd)
    else:
        main(sys.argv[1], sys.argv[2])
