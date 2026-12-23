"""Context buildings: the footprints that stand on no lot record (churches, shops, schools, apartment blocks, garages
on parcels that are not homes), so the stills and the live 3D view build them instead of leaving flat photo.

The lot records carry only the buildings of the lots the tool tests (homes). Across the street from a home there is
often a church or a corner store: its parcel is not a lot, so its building was never in the scene (4101 Franklin Rd,
still #13: the big building across Franklin Rd is parcel 162-R-313, use 685, not a lot).

Build (system Python, geopandas), once per place, after the lot records:
  python3 tools/blender/context_buildings.py pittsburgh

reads  ~/musa-drive/raw/<place>/footprints_county.gpkg  (county footprints with PIN, CLASS, status)
       ~/musa-drive/raw/<place>/buildings_elevation.gpkg (the city's footprints with a height in ft, when present)
       ~/musa-drive/raw/<place>/footprints_msft.gpkg     (Microsoft footprints with height_m, when present)
       ~/musa-drive/lots/<place>/lot_tract.json         (the lot ids: a footprint whose PIN is a lot is left out)
       ~/musa-drive/processed/<place>/buildings.parquet (a footprint whose centre lies in a lot building is left out)
writes ~/musa-drive/lots/<place>/context/index.json and <z>/<x>/<y>.json:
  index: {"version": 1, "z": 16, "count", "tiles": ["<x>/<y>", ...], "source", "record"}
  tile:  {"b": [{"id": "<PIN>:<n>", "cls": "C", "h": <height ft, 0 = none on file>, "r": [[lon, lat], ...]}]}
         each footprint in the tile of its centre; rings open (no repeated first point), 6 decimals.

Read by lot_data.neighbour_buildings (Blender) and app/src/tool/render/contextBuildings.ts (live view). The pure parts
(tiles, selection) need only the standard library, so Blender can import this module.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

Z = 16
DRIVE = Path.home() / "musa-drive"
# Height when a context footprint has none on file (ft), by county class: commercial and other one or two storeys.
DEFAULT_FT = {"R": 26.0, "C": 22.0, "I": 24.0, "G": 22.0, "U": 18.0, "O": 20.0}
DEFAULT_OTHER_FT = 20.0


# ------------------------------------------------------------------ pure: tiles and selection
def tile_of(lon: float, lat: float, z: int = Z) -> tuple[int, int]:
    """Web-mercator tile (x east, y south) holding a point."""
    n = 1 << z
    x = (lon + 180.0) / 360.0 * n
    la = math.radians(lat)
    y = (1.0 - math.log(math.tan(la) + 1.0 / math.cos(la)) / math.pi) / 2.0 * n
    return int(math.floor(x)), int(math.floor(y))


def tiles_in_box(west: float, south: float, east: float, north: float, z: int = Z) -> list[str]:
    """Keys "<x>/<y>" of every tile touching a lon/lat box (as trees.ts tilesInBox)."""
    x0, y0 = tile_of(west, north, z)
    x1, y1 = tile_of(east, south, z)
    return [f"{x}/{y}" for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]


def box_around(lon: float, lat: float, radius_m: float) -> tuple[float, float, float, float]:
    """Lon/lat box of a square `radius_m` either side of a point."""
    dlat = radius_m / 110540.0
    dlon = radius_m / (111320.0 * math.cos(math.radians(lat)))
    return lon - dlon, lat - dlat, lon + dlon, lat + dlat


def centre(ring) -> tuple[float, float]:
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def select_near(records: list[dict], lon: float, lat: float, radius_m: float) -> list[dict]:
    """The context footprints whose centre lies within the square `radius_m` either side of (lon, lat), without
    repeats (a footprint in two tiles' files)."""
    w, s, e, n = box_around(lon, lat, radius_m)
    seen, out = set(), []
    for b in records:
        r = b.get("r") or []
        if len(r) < 3 or b.get("id") in seen:
            continue
        cx, cy = centre(r)
        if w <= cx <= e and s <= cy <= n:
            seen.add(b.get("id"))
            out.append(b)
    return out


def height_ft(b: dict) -> float:
    """The footprint's height on file, else the class default."""
    h = b.get("h")
    if isinstance(h, (int, float)) and 6 <= h <= 400:
        return float(h)
    return DEFAULT_FT.get(b.get("cls") or "", DEFAULT_OTHER_FT)


def as_neighbour(b: dict) -> dict:
    """A context footprint as a lot_data.neighbour_buildings entry (no lot; drawn as a plain building)."""
    ring = [list(p) for p in b["r"]]
    if ring[0] != ring[-1]:
        ring.append(list(ring[0]))
    role = "main" if b.get("cls") == "R" else "other"  # non-residential: flat roof when large (render_lot.buildings)
    return {
        "lot_id": None,
        "id": f"ctx:{b['id']}",
        "role": role,
        "source": "context",
        "cls": b.get("cls"),
        "height_ft": height_ft(b),
        "height_source": "record" if b.get("h") else "class_default",
        "ring": ring,
    }


def scene_tracts(nb: list[dict], tract_of: dict, own_tract: str) -> list[str]:
    """The other tracts whose lots have buildings in the scene (render_lot.py's house specs): every tract a
    neighbour building's lot belongs to, the lot's own left out. Context buildings (no lot) add none."""
    return sorted({tract_of[b["lot_id"]] for b in nb if b.get("lot_id") in tract_of} - {own_tract})


def load_near(place_dir: Path, lon: float, lat: float, radius_m: float) -> list[dict]:
    """Context footprints near a point from <place>/context (quietly [] when the place has none)."""
    root = place_dir / "context"
    try:
        ix = json.loads((root / "index.json").read_text())
    except (OSError, ValueError):
        return []
    z = int(ix.get("z", Z))
    have = set(ix.get("tiles") or [])
    recs: list[dict] = []
    for k in tiles_in_box(*box_around(lon, lat, radius_m + 60), z):
        if k not in have:
            continue
        try:
            recs += json.loads((root / str(z) / f"{k}.json").read_text()).get("b") or []
        except (OSError, ValueError):
            continue
    return select_near(recs, lon, lat, radius_m)


# ------------------------------------------------------------------ build (system Python)
def build(place: str, drive: Path = DRIVE, z: int = Z) -> dict:
    import geopandas as gpd
    import pandas as pd
    import pyarrow.parquet as pq
    from shapely import wkb

    raw = drive / "raw" / place
    lots = drive / "lots" / place
    fc = gpd.read_file(raw / "footprints_county.gpkg").to_crs(4326)
    fc = fc[fc["status"].fillna("") != "demolished"]
    fc = fc[fc.geometry.notna() & ~fc.geometry.is_empty]
    tract_of = json.loads((lots / "lot_tract.json").read_text())
    pins = {k.split("-", 1)[1] for k in tract_of}
    ctx = fc[~fc["PIN"].astype(str).isin(pins)].copy()
    n0 = len(ctx)
    # explode multipolygons, keep the outer rings
    ctx = ctx.explode(index_parts=False).reset_index(drop=True)
    ctx = ctx[ctx.geometry.geom_type == "Polygon"]
    ctx["cen"] = ctx.geometry.representative_point()

    # leave out what a lot record already draws (a footprint matched to a lot building under another PIN)
    pb = drive / "processed" / place / "buildings.parquet"
    if pb.exists():
        t = pq.read_table(pb, columns=["geometry"]).to_pandas()
        lb = gpd.GeoDataFrame(geometry=[wkb.loads(g) for g in t["geometry"]], crs=4326)
        hit = gpd.sjoin(gpd.GeoDataFrame(geometry=ctx["cen"], crs=4326), lb, predicate="within", how="inner")
        ctx = ctx.drop(index=hit.index.unique())

    # heights: the city's elevation footprints (ft), else Microsoft (m), by largest overlap of at least 30 %
    m = ctx.to_crs(2272)
    m["a"] = m.geometry.area
    h = pd.Series(0.0, index=m.index)

    def join_height(path: Path, col_ft) -> None:
        if not path.exists():
            return
        src = gpd.read_file(path).to_crs(2272)
        src["hft"] = col_ft(src)
        src = src[src["hft"].notna() & (src["hft"] > 0)][["hft", "geometry"]]
        todo = m[h == 0]
        inter = gpd.overlay(todo[["a", "geometry"]].reset_index(), src, how="intersection", keep_geom_type=True)
        inter["share"] = inter.geometry.area / inter["a"]
        inter = inter[inter["share"] >= 0.3].sort_values("share").drop_duplicates("index", keep="last")
        h.loc[inter["index"].values] = inter["hft"].values

    def city_ft(s):
        new = pd.to_numeric(s.get("bldg_heigh_new"), errors="coerce") if "bldg_heigh_new" in s else None
        old = pd.to_numeric(s.get("bldg_heigh"), errors="coerce")
        return new.where(new > 0, old) if new is not None else old

    join_height(raw / "buildings_elevation.gpkg", city_ft)
    join_height(raw / "footprints_msft.gpkg", lambda s: pd.to_numeric(s["height_m"], errors="coerce") * 3.28084)

    out_dir = lots / "context"
    tiles: dict[str, list] = {}
    count = {}
    for i, row in ctx.iterrows():
        ring = [[round(x, 6), round(y, 6)] for x, y in row.geometry.exterior.coords]
        if len(ring) > 1 and ring[0] == ring[-1]:
            ring = ring[:-1]
        if len(ring) < 3:
            continue
        pin = str(row["PIN"])
        count[pin] = count.get(pin, 0) + 1
        hv = float(h.get(i, 0.0))
        rec = {
            "id": f"{pin}:{count[pin] - 1}",
            "cls": (row.get("CLASS") or "").strip(),
            "h": round(hv, 1) if hv > 0 else 0,
            "r": ring,
        }
        x, y = tile_of(row["cen"].x, row["cen"].y, z)
        tiles.setdefault(f"{x}/{y}", []).append(rec)
    for k, recs in tiles.items():
        p = out_dir / str(z) / f"{k}.json"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"b": recs}, separators=(",", ":")))
    n = sum(len(v) for v in tiles.values())
    ix = {
        "version": 1,
        "z": z,
        "count": n,
        "tiles": sorted(tiles),
        "source": f"raw/{place}/footprints_county.gpkg (PIN not a lot, not demolished); heights buildings_elevation, footprints_msft",
        "record": "tile {b: [{id: '<PIN>:<n>', cls: county class, h: height ft (0 = none on file), r: [[lon, lat], ...] open ring}]}, by centre",
    }
    (out_dir / "index.json").write_text(json.dumps(ix, indent=1))
    with_h = sum(1 for v in tiles.values() for b in v if b["h"])
    print(
        f"{place}: {n0} footprints on no lot -> {n} context buildings in {len(tiles)} tiles, {with_h} with a height on file"
    )
    return ix


if __name__ == "__main__":
    for pl in sys.argv[1:] or ["pittsburgh"]:
        build(pl)
