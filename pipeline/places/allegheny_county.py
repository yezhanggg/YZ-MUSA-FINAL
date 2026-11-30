"""Allegheny County suburbs lot data: download, build and check, for the towns with a verified rule file.

One place (`allegheny_county`, county FIPS 42003) holds the lots of several suburban towns. It sits beside
`pittsburgh` (the city, wards 101 to 132), which is its own place and is not rebuilt here. Lot ids use the same
form (42003-<parcel id>), and the city's parcel ids never appear here. The app sends a tract of 42003 to
`pittsburgh` when the tract is one of the city's and to this place otherwise (COUNTY_SPLITS in
app/src/lib/lot/load.ts): no city tract holds a suburban lot.

Each lot carries its town's rule file in `rule_file`, and pipeline/build_lots.py resolves the rules per lot with
it. A town joins when its rule file is verified in towns_index.json and a public zoning layer of its own names
its districts as the rule file does (TOWNS, checked 2026-11-29). Lots in a district the town's rule file does not
name are left out (drop_unmapped), and so are lots whose only path is a conditional use (Monroeville R-2 to R-4).

    python -m pipeline.places.allegheny_county download   # fetch each layer once
    python -m pipeline.places.allegheny_county build      # lots, buildings, streets
    python -m pipeline.places.allegheny_county check      # join test on 1,000 random lots

Towns (six): Penn Hills, Bethel Park, Mount Lebanon, Monroeville, Moon and Pine. With an ADU path: Monroeville
(dependent dwelling, family only, special exception in R-1, S, C-3 and BLVD). With no ADU text in the code (a use
variance today, HB 2186 would allow one): Penn Hills, Bethel Park, Mount Lebanon and Moon. Pine: its code
conflicts on the forms (types_in_conflict), read as a use variance (build_lots STATUS_AS_PATH). Left out: LEFT_OUT.

Sources:

- Parcels, building outlines, street centerlines, municipal boundaries and landslide prone areas: Allegheny County
  on PASDA (mapservices.pasda.psu.edu, the 2026-11-23 parcel and building sets), as pipeline/places/pittsburgh.py
  reads them, here filtered to the towns' municipality codes.
- Assessments: the WPRDC county assessment table (CC0), the towns' rows only, owner and mailing columns dropped at
  ingest. Living area, year built, stories, use and style per parcel (pittsburgh.classify_housing).
- Zoning: one layer per town, each from the town's own ArcGIS Online (Moon, Penn Hills, Bethel Park, Mount Lebanon,
  Monroeville) or its planning consultant's (Pine, OHM Advisors). ZONING_FIELDS.
- Microsoft outlines the county set misses. No public building height outside the city: heights stay empty
  (Microsoft's own estimate is kept as height_msft_ft, not used).
- Flood: FEMA NFHL.
"""

from __future__ import annotations

import argparse
import json
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd

from pipeline.paths import processed_dir, raw_dir
from pipeline.places import chester_county as chester
from pipeline.places import common
from pipeline.places import pittsburgh as pgh
from pipeline.places.common import (
    LONLAT,
    add_geometry_columns,
    coverage_share,
    largest_overlap,
    names_at_points,
    publish_parquet,
    publish_tables,
    read_sources,
    write_gpkg,
)
from pipeline.places.common import cut_buildings_to_lots as assign_buildings

PLACE = "allegheny_county"
COUNTY_FIPS = pgh.COUNTY_FIPS  # 42003
# NAD83 / Pennsylvania South (ftUS), as Pittsburgh: the county lies in the South zone, and every source layer
# here is served in it.
WORK_CRS = pgh.WORK_CRS

PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/AlleghenyCounty/MapServer"
NFHL = pgh.NFHL
MSFT_INDEX = pgh.MSFT_INDEX
ASSESSMENTS_CSV = pgh.ASSESSMENTS_CSV

LIC_COUNTY = pgh.LIC_COUNTY
LIC_TOWN = "{who} ArcGIS Online, public item. No license stated on the layer"
LIC_FEMA = "FEMA NFHL, US federal government data (public domain)"
LIC_MSFT = "ODbL (Microsoft Global ML Building Footprints)"
LIC_WPRDC = "CC0 (WPRDC, Allegheny County Office of Property Assessments)"


@dataclass(frozen=True)
class Town:
    key: str
    municode: int  # MUNICODE in the county parcels and assessments
    boundary: str  # NAME in the county municipal boundaries
    street_muni: str  # LMUNI / RMUNI in the county street centerlines
    name: str  # Census name
    geoid: str
    rule_file: str


# Verified rule files (towns_index.json, read 2026-11-29) whose town publishes a zoning layer that names its
# districts as the file does. By population.
TOWNS: tuple[Town, ...] = (
    Town(
        "penn_hills",
        934,
        "PENN HILLS",
        "PENN HILLS MUNICIPALITY",
        "Penn Hills township",
        "4200359032",
        "pa_allegheny_penn_hills",
    ),
    Town(
        "mount_lebanon",
        926,
        "MOUNT LEBANON",
        "MOUNT LEBANON MUNICIPALITY",
        "Mount Lebanon township",
        "4200351696",
        "pa_allegheny_mount_lebanon",
    ),
    Town(
        "bethel_park",
        876,
        "BETHEL PARK",
        "BETHEL PARK MUNICIPALITY",
        "Bethel Park municipality",
        "4200306064",
        "pa_allegheny_bethel_park",
    ),
    Town(
        "monroeville",
        879,
        "MONROEVILLE",
        "MONROEVILLE MUNICIPALITY",
        "Monroeville municipality",
        "4200350528",
        "pa_allegheny_monroeville",
    ),
    Town("moon", 925, "MOON", "MOON TOWNSHIP", "Moon township", "4200350784", "pa_allegheny_moon"),
    # Pine: in since 2026-11-29, once build_lots read a lot-level in_conflict path as a use variance.
    Town("pine", 935, "PINE", "PINE TOWNSHIP", "Pine township", "4200360272", "pa_allegheny_pine"),
)
# Verified Allegheny rule files left out, and why (checked 2026-11-29). Towns with no public zoning layer found
# on ArcGIS Online are listed together.
NO_LAYER = "no public zoning layer of the town found (ArcGIS Online search, 2026-11-29)"
LEFT_OUT: dict[str, str] = {
    "pa_allegheny_mccandless": "the only layer with the 2023 districts (R-VL, R-L ...) is a consultant's (Michael "
    "Baker, data edited 2023-04-06, before Ord. 1540 of 2023-06-26 and the map amendments Ord. 1568 and 1574); the "
    "town's own MFS_Public_View/23 still draws the repealed R-1 to R-6. Not confirmed as the adopted map",
    "pa_allegheny_harrison": "the town's zoning layer asks for a token (not public)",
    **{
        f"pa_allegheny_{k}": NO_LAYER
        for k in (
            "ross",
            "shaler",
            "plum",
            "south_fayette",
            "robinson",
            "south_park",
            "elizabeth",
            "marshall",
            "ohara",
            "pleasant_hills",
        )
    },
}
MUNI_SQL = ",".join(str(t.municode) for t in TOWNS)
STREET_SQL = ",".join(f"'{t.street_muni}'" for t in TOWNS)
# Lon/lat box around the towns (Moon in the west to Monroeville in the east, Pine in the north), rounded out.
TOWNS_BBOX = (-80.32, 40.27, -79.70, 40.66)


@dataclass(frozen=True)
class Layer:
    key: str
    url: str
    license: str
    fields: str
    where: str = "1=1"
    bbox: tuple[float, float, float, float] | None = None
    note: str = ""
    page: int = 1000


# Zoning layer per town: (layer key, code field, name field or ""). Each town's lots take only its own layer.
ZONING_FIELDS: dict[str, tuple[str, str, str]] = {
    "penn_hills": ("zoning_penn_hills", "ZONING", "ZONING_DES"),
    "mount_lebanon": ("zoning_mount_lebanon", "ZONECLASS", ""),
    "bethel_park": ("zoning_bethel_park", "ZONING", ""),
    "monroeville": ("zoning_monroeville", "ZONE", ""),
    "moon": ("zoning_moon", "Zoning", ""),
    "pine": ("zoning_pine", "Zone", "Descriptio"),
}

LAYERS: tuple[Layer, ...] = (
    Layer(
        "town_boundaries",
        f"{PASDA}/21",
        LIC_COUNTY,
        "NAME,LABEL,MUNICODE",
        where=f"MUNICODE in ({','.join(repr(str(t.municode)) for t in TOWNS)})",
        note="County municipal boundaries (202607), the towns only",
    ),
    Layer(
        "parcels",
        f"{PASDA}/25",
        LIC_COUNTY,
        "PIN,MAPBLOCKLO,MUNICODE,CALCACREAG",
        where=f"MUNICODE in ({MUNI_SQL})",
        note="County parcels (20261123) of the towns' municipality codes",
    ),
    Layer(
        "footprints_county",
        f"{PASDA}/11",
        LIC_COUNTY,
        "PIN,CLASS,area,MUNICODE,USECODE,status",
        where=f"MUNICODE in ({MUNI_SQL})",
        note="County roof outlines (20261123). Nothing under about 400 sq ft. No height",
    ),
    Layer(
        "streets",
        f"{PASDA}/7",
        LIC_COUNTY,
        "FULL_NAME,ST_NAME,ST_TYPE,FCC,ONEWAY,LMUNI,RMUNI",
        where=f"LMUNI in ({STREET_SQL}) OR RMUNI in ({STREET_SQL})",
        note="County street centerlines (20261123). FCC A73 is an alley",
    ),
    Layer(
        "landslide_prone",
        f"{PASDA}/37",
        LIC_COUNTY,
        "code,landslidep",
        bbox=TOWNS_BBOX,
        note="County landslide prone areas (202509)",
    ),
    Layer(
        "zoning_penn_hills",
        "https://services5.arcgis.com/DllnbBENKfts6TQD/arcgis/rest/services/Zoning/FeatureServer/1",
        LIC_TOWN.format(who="Penn Hills (PHGateway)"),
        "ZONING,ZONING_DES,ZONING_TYP",
        note="Penn Hills zoning districts (the layer Pittsburgh Regional Transit lists as Penn Hills GIS)",
    ),
    Layer(
        "zoning_bethel_park",
        "https://services7.arcgis.com/ptmAvweveinujaUS/arcgis/rest/services/"
        "Public_View___Zoning_and_Parcels_and_Addresses/FeatureServer/4",
        LIC_TOWN.format(who="Bethel Park (llambros_bpm)"),
        "ZONING",
        note="Bethel Park public zoning map layer",
    ),
    Layer(
        "zoning_mount_lebanon",
        "https://services8.arcgis.com/4sXEsxQJTWBlSKA1/arcgis/rest/services/BasemapFeatureService_ReadOnl/"
        "FeatureServer/9",
        LIC_TOWN.format(who="Mt. Lebanon (mmeseck_lebo)"),
        "ZONECLASS",
        note="Mt. Lebanon zoning districts (ZONECLASS R1 ... R7, C1, C2, CBD ...)",
    ),
    Layer(
        "zoning_monroeville",
        "https://services9.arcgis.com/8FOQ9nDvQJjqML1o/arcgis/rest/services/Monroeville_Zoning_view/FeatureServer/0",
        LIC_TOWN.format(who="Municipality of Monroeville"),
        "ZONE",
        note="Monroeville zoning view",
    ),
    Layer(
        "zoning_moon",
        "https://services8.arcgis.com/g8yM34Z7IOCI3L3m/arcgis/rest/services/Zoning/FeatureServer/2",
        LIC_TOWN.format(who="Moon Township (administrator_moon)"),
        "Zoning,label",
        note="Moon Township zoning map layer (data last edited 2021-12-07)",
    ),
    Layer(
        "zoning_pine",
        "https://services3.arcgis.com/XVoMA5d1f4yQykXz/arcgis/rest/services/Pine_Township_Internal_Layers/"
        "FeatureServer/18",
        LIC_TOWN.format(who="Pine Township's planning consultant OHM Advisors (OHMAdvisorsPlanning)"),
        "Zone,Descriptio",
        note="Pine Township zoning districts (E-1, S-1, R-1 to R-3, B-1, C-1, C-2) of the 2024 Chapter 84",
    ),
    Layer(
        "flood_nfhl",
        NFHL,
        LIC_FEMA,
        "FLD_ZONE,ZONE_SUBTY,SFHA_TF,DFIRM_ID",
        where="SFHA_TF = 'T'",
        bbox=TOWNS_BBOX,
        page=25,
        note="Flood hazard zones touching the towns box, SFHA_TF = T (the 1 percent annual chance area) only",
    ),
)
IMAGERY = pgh.IMAGERY


# ---------------------------------------------------------------- download


def record_source(key: str, entry: dict[str, Any]) -> None:
    common.record_source(PLACE, key, entry)


def clean_assessments(df: pd.DataFrame) -> pd.DataFrame:
    """The towns' rows, Pittsburgh's columns and names (pittsburgh.clean_assessments, another muni filter)."""
    df = pgh.drop_owner_columns(df)
    muni = pd.to_numeric(df["MUNICODE"], errors="coerce")
    df = df[muni.isin([t.municode for t in TOWNS])]
    df = df[[c for c in pgh.ASSESSMENT_COLUMNS if c in df.columns]].rename(columns=pgh.ASSESSMENT_COLUMNS)
    for col in (
        "lot_area_assessed",
        "sale_price",
        "value_building",
        "value_land",
        "value_total",
        "stories",
        "year_built",
        "bedrooms",
        "full_baths",
        "half_baths",
        "basement_garage",
        "living_area",
    ):
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")
    df["sale_date"] = pd.to_datetime(df["sale_date"], format="%m-%d-%Y", errors="coerce")
    df["address"] = pgh.build_address(df)
    return df.reset_index(drop=True)


def fetch_assessments(out: Path) -> int:
    big = out.with_name("assessments_full.csv")
    if not big.exists():
        print("  assessments: downloading full county CSV (about 435 MB)")
        common.download_file(ASSESSMENTS_CSV, big)
    df = clean_assessments(pd.read_csv(big, dtype=str, low_memory=False))
    tmp = out.with_name(out.name + ".part")
    df.to_parquet(tmp, index=False)
    tmp.rename(out)
    big.unlink()  # the county file holds mailing addresses. Do not keep it
    return len(df)


def fetch_msft(out: Path, boundary: Path) -> int:
    urls = pgh.msft_tile_urls(TOWNS_BBOX)
    towns = gpd.read_file(boundary).to_crs(LONLAT)
    rows: list[dict[str, Any]] = []
    for url in urls:
        local = out.parent / pgh.msft_local_name(url)
        if not local.exists():
            common.download_file(url, local)
        rows.extend(pgh.read_msft_lines(local, TOWNS_BBOX))
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=LONLAT)
    gdf = common.touching(gdf, towns[["geometry"]]).reset_index(drop=True)
    for col in ("height_m", "confidence"):
        gdf[col] = pd.to_numeric(gdf[col], errors="coerce").replace(-1, np.nan)
    write_gpkg(gdf, out)
    for url in urls:
        (out.parent / pgh.msft_local_name(url)).unlink(missing_ok=True)
    return len(gdf)


def download(only: list[str] | None = None) -> None:
    """Fetch each layer once. Files already present are skipped."""
    root = raw_dir(PLACE, create=True)
    wanted = set(only) if only else None
    for layer in LAYERS:
        if wanted and layer.key not in wanted:
            continue
        out = root / f"{layer.key}.gpkg"
        flt = layer.where + (f" and box {layer.bbox}" if layer.bbox else "")
        if out.exists():
            print(f"skip {layer.key} (have it)")
            continue
        print(f"get {layer.key}", flush=True)
        n = common.fetch_arcgis(
            layer.url, layer.key, out, layer.fields, layer.where, layer.bbox, layer.page, clean=pgh.drop_owner_columns
        )
        meta = common.arcgis_meta(common.session(), layer.url)
        record_source(
            layer.key,
            common.source_entry(
                layer.url, layer.license, n, out, layer.note, flt, extra=meta | {"fields": layer.fields}
            ),
        )
    if not wanted or "assessments" in wanted:
        out = root / "assessments.parquet"
        if out.exists():
            print("skip assessments (have it)")
        else:
            print("get assessments", flush=True)
            n = fetch_assessments(out)
            record_source(
                "assessments",
                common.source_entry(
                    ASSESSMENTS_CSV,
                    LIC_WPRDC,
                    n,
                    out,
                    f"Municipality codes {MUNI_SQL}. Owner and mailing columns dropped at ingest",
                ),
            )
    if not wanted or "footprints_msft" in wanted:
        out = root / "footprints_msft.gpkg"
        if out.exists():
            print("skip footprints_msft (have it)")
        else:
            print("get footprints_msft", flush=True)
            n = fetch_msft(out, root / "town_boundaries.gpkg")
            record_source(
                "footprints_msft",
                common.source_entry(MSFT_INDEX, LIC_MSFT, n, out, "Zoom 9 quadkey tiles clipped to the towns"),
            )
    record_source("imagery", IMAGERY)
    record_source(
        "towns",
        {"towns": [t.__dict__ for t in TOWNS], "left_out": LEFT_OUT, "note": "Towns built and their rule files"},
    )


# ---------------------------------------------------------------- build helpers

HOUSING_TYPES = pgh.HOUSING_TYPES
MIN_ZONING_SHARE = 0.5

_T0 = time.time()


def step(msg: str) -> None:
    print(f"[{time.time() - _T0:7.1f}s] {msg}", flush=True)


def read_layer(key: str) -> gpd.GeoDataFrame:
    return common.read_layer(PLACE, key, WORK_CRS)


def town_of(municode: Any) -> Town | None:
    try:
        m = int(str(municode).strip())
    except ValueError:
        return None
    return next((t for t in TOWNS if t.municode == m), None)


def load_parcels() -> gpd.GeoDataFrame:
    """The towns' parcels, one row per PIN. Split parcels are merged into one shape."""
    p = read_layer("parcels")
    p = p[p["PIN"].notna() & (p["PIN"].astype(str).str.strip() != "")].copy()
    p["geometry"] = p.geometry.make_valid()
    p = p.dissolve(by="PIN", as_index=False, aggfunc={"MUNICODE": "first"})
    p["lot_id"] = pgh.lot_id_from_pin(p["PIN"])
    towns = [town_of(m) for m in p["MUNICODE"]]
    p["town"] = [t.key if t else None for t in towns]
    p["municipality"] = [t.name if t else None for t in towns]
    p["rule_file"] = [t.rule_file if t else None for t in towns]
    p["pin"] = pgh.clean_pin(p["PIN"])
    cols = ["lot_id", "pin", "town", "municipality", "rule_file"]
    return p[[*cols, "geometry"]]


def load_assessments() -> pd.DataFrame:
    a = pd.read_parquet(raw_dir(PLACE) / "assessments.parquet")
    a["pin"] = pgh.clean_pin(a["pin"])
    a["housing_type"] = [pgh.classify_housing(u, s) for u, s in zip(a["use_desc"], a["style"], strict=True)]
    a["units"] = a["housing_type"].map(pgh.UNITS)
    return a.drop_duplicates("pin")


def zoning_code(code: Any) -> str | None:
    if code is None or (isinstance(code, float) and np.isnan(code)):
        return None
    c = str(code).strip()
    return c or None


def join_lot_layers(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    out = lots.copy()
    step("zoning")
    names = {t.rule_file: chester.district_names(t.rule_file) for t in TOWNS}
    parts = []
    for t in TOWNS:  # each town's lots only take its own zoning layer
        key, code_col, name_col = ZONING_FIELDS[t.key]
        sub = out[out["town"] == t.key]
        z = read_layer(key)
        z["geometry"] = common.polygons_only(z.geometry.make_valid().to_numpy())
        z = z[~z.geometry.is_empty]
        z["_code"] = [zoning_code(c) for c in z[code_col]]
        z["_name"] = z[name_col].astype("string") if name_col else pd.NA
        z = z[z["_code"].notna()]
        if sub.empty or z.empty:
            continue
        hit = largest_overlap(sub, z, "lot_id", ["_code", "_name"])
        hit["zoning"] = [chester.rule_district(c, t.rule_file, names) for c in hit["_code"]]
        parts.append(hit.rename(columns={"_code": "zoning_layer_code", "_name": "zoning_name"}))
    z = pd.concat(parts, ignore_index=True).rename(columns={"share": "zoning_share"})
    out = out.merge(z, on="lot_id", how="left")
    out["zoning"] = out["zoning"].astype("string").str.strip()
    out.loc[out["zoning_share"] < MIN_ZONING_SHARE, "zoning"] = pd.NA
    out["zoning_split"] = out["zoning_share"] < 0.9
    flood = read_layer("flood_nfhl")
    flood = flood[flood["SFHA_TF"].astype(str).str.upper() == "T"]
    step("flag flood")
    share = coverage_share(out, flood, "lot_id")
    out["flood_share"] = share.reindex(out["lot_id"]).to_numpy().round(4)
    out["in_flood"] = out["flood_share"] > 0.0
    out["flood_zone"] = names_at_points(out, flood, "lot_id", "FLD_ZONE").to_numpy()
    step("flag landslide")
    slide = read_layer("landslide_prone")
    slide["geometry"] = common.polygons_only(slide.geometry.make_valid().to_numpy())
    slide = slide[~slide.geometry.is_empty]
    share = coverage_share(out, slide, "lot_id")
    out["landslide_share"] = share.reindex(out["lot_id"]).to_numpy().round(4)
    out["in_landslide"] = out["landslide_share"] > 0.0
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


def load_buildings(lots_all: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """County outlines plus Microsoft outlines the county missed, put on lots. No heights (see the module note)."""
    county = read_layer("footprints_county")[["geometry"]].assign(source="county")
    msft = read_layer("footprints_msft")[["height_m", "geometry"]]
    county["geometry"] = county.geometry.make_valid()
    msft["geometry"] = msft.geometry.make_valid()
    step(f"buildings: {len(county)} county, {len(msft)} msft before dedupe")
    extra = pgh.new_buildings_only(county, msft).assign(source="msft")
    extra["height_msft_ft"] = (extra.pop("height_m") * 3.28084).round(1)
    bldgs = gpd.GeoDataFrame(pd.concat([county, extra], ignore_index=True), geometry="geometry", crs=WORK_CRS)
    bldgs = bldgs[bldgs.geometry.area > 1.0]
    bldgs["height_ft"] = np.nan
    bldgs["height_source"] = None
    step("buildings to lots")
    bldgs = assign_buildings(bldgs, lots_all)
    bldgs = bldgs[bldgs["lot_id"].notna()]
    return pgh.add_roles(bldgs)


def prepare_streets() -> gpd.GeoDataFrame:
    s = read_layer("streets")
    s["kind"] = [pgh.street_kind(f, t) for f, t in zip(s["FCC"], s["ST_TYPE"], strict=True)]
    s = s.rename(columns={"FULL_NAME": "name", "FCC": "fcc", "ST_TYPE": "st_type", "ONEWAY": "oneway"})
    out = s[["name", "st_type", "fcc", "kind", "oneway", "geometry"]].reset_index(drop=True)
    out["st_type"] = out["st_type"].fillna("").astype(str).str.strip().str.upper()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=WORK_CRS)


BUILDING_KEEP = [*chester.BUILDING_KEEP[:-1], "height_msft_ft", "geometry"]


def zoning_dates() -> dict[str, Any]:
    """Each town's zoning layer and its last edit date, from SOURCES.json."""
    src = read_sources(PLACE)
    out = {}
    for t in TOWNS:
        e = src.get(ZONING_FIELDS[t.key][0]) or {}
        out[t.name] = {
            "rule_file": t.rule_file,
            "zoning_layer": e.get("url"),
            "zoning_layer_updated": e.get("layer_data_date"),
        }
    return out


def residential(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    return lots[lots["housing_type"].isin(HOUSING_TYPES) & lots["rule_file"].notna()]


def unmapped(lots: pd.DataFrame) -> pd.Series:
    """Lots whose district the town's rule file does not name (or no district at all)."""
    names = {t.rule_file: set(chester.district_names(t.rule_file)) for t in TOWNS}
    known = [
        isinstance(z, str) and z in names.get(f, set())
        for z, f in zip(
            lots["zoning"].astype(object).where(lots["zoning"].notna(), None), lots["rule_file"], strict=True
        )
    ]
    return pd.Series(~np.array(known, dtype=bool), index=lots.index)


def drop_unmapped(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    gone = unmapped(lots)
    if gone.any():
        counts = lots[gone].groupby(["municipality", "zoning_layer_code"], dropna=False).size().to_dict()
        step(f"left out {int(gone.sum())} lots in districts the rule file does not name: {counts}")
    return lots[~gone].reset_index(drop=True)


def drop_conditional_use(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Lots whose path is a conditional use are left out (the lot record has no such path). Monroeville's
    dependent dwelling is a conditional use in R-2, R-3 and R-4 (359-34)."""
    cu = chester.conditional_use_mask(lots, by_lot_size=True)
    if cu.any():
        counts = lots[cu].groupby(["municipality", "zoning"], dropna=False).size().to_dict()
        step(f"left out {int(cu.sum())} lots with a conditional use path: {counts}")
    return lots[~cu].reset_index(drop=True)


def attach_facts(lots: gpd.GeoDataFrame, assess: pd.DataFrame) -> gpd.GeoDataFrame:
    out = lots.merge(assess.drop(columns=["municode"], errors="ignore"), on="pin", how="left")
    out["has_assessment"] = out["use_desc"].notna()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


def build() -> None:
    out_dir = processed_dir(PLACE, create=True)
    step("parcels")
    parcels = add_geometry_columns(load_parcels())
    lots = attach_facts(parcels, load_assessments())
    lots = residential(lots).reset_index(drop=True)
    step(f"{len(parcels)} parcels, {len(lots)} lots with 1 to 4 units")
    lots = join_lot_layers(lots)
    lots = drop_unmapped(lots)
    lots = drop_conditional_use(lots)
    step("buildings")
    bldgs = load_buildings(parcels)
    bldgs = bldgs[bldgs["lot_id"].isin(lots["lot_id"])].reset_index(drop=True)
    lots = pgh.summarize_buildings(lots, bldgs)
    publish_tables({out_dir / "lots.parquet": lots, out_dir / "buildings.parquet": bldgs[BUILDING_KEEP]})
    streets = prepare_streets()
    publish_parquet(streets, out_dir / "streets.parquet")
    (out_dir / "zoning_dates.json").write_text(json.dumps(zoning_dates(), indent=2) + "\n")
    print(f"wrote {len(lots)} lots, {len(bldgs)} buildings, {len(streets)} street pieces to {out_dir}")
    print(lots.groupby(["municipality", "housing_type"]).size().to_string())
    print(lots.groupby(["municipality", "zoning"], dropna=False).size().to_string())


# ---------------------------------------------------------------- check


def check(n: int = 1000, seed: int = 2026) -> dict[str, Any]:
    """Join rates on random 1 to 4 unit lots, per town."""
    parcels = add_geometry_columns(load_parcels())
    everything = attach_facts(parcels, load_assessments())
    res = residential(everything)
    sample = res.sample(n=min(n, len(res)), random_state=seed).reset_index(drop=True)
    sample = join_lot_layers(sample)
    names = {t.rule_file: chester.district_names(t.rule_file) for t in TOWNS}
    sample["zoning_known"] = [
        z in names.get(f, []) if isinstance(z, str) else False
        for z, f in zip(sample["zoning"], sample["rule_file"], strict=True)
    ]
    bldgs = load_buildings(common.touching(parcels, sample[["geometry"]]))
    sb = bldgs[bldgs["lot_id"].isin(sample["lot_id"])]
    sample = pgh.summarize_buildings(sample, sb)
    rates = chester.match_rates(sample)
    rates["with_assessment"] = round(float(sample["has_assessment"].mean()), 4)
    rates["with_living_area"] = round(float(sample["living_area"].notna().mean()), 4)
    report = {
        "date": date.today().isoformat(),
        "seed": seed,
        "town_parcels": {str(k): int(v) for k, v in parcels.groupby("municipality").size().items()},
        "town_parcels_with_assessment": round(float(everything["has_assessment"].mean()), 4),
        "residential_1_to_4_lots": {str(k): int(v) for k, v in res.groupby("municipality").size().items()},
        "sample_size": int(len(sample)),
        "rates": rates,
        "rates_by_town": {str(t): chester.match_rates(g) for t, g in sample.groupby("municipality")},
        "sample_by_type": sample["housing_type"].value_counts().to_dict(),
        "sample_by_zoning": {
            f"{t}:{z}": int(v) for (t, z), v in sample.groupby(["municipality", "zoning"], dropna=False).size().items()
        },
        "sample_left_out_unmapped": int(unmapped(sample).sum()),
        "buildings_in_sample_by_source": sb["source"].value_counts().to_dict(),
        "zoning_codes_not_in_rule_file": sorted(
            {
                f"{f}:{z}"
                for z, f, k in zip(sample["zoning"], sample["rule_file"], sample["zoning_known"], strict=True)
                if isinstance(z, str) and not k
            }
        ),
        "left_out": LEFT_OUT,
        "zoning_dates": zoning_dates(),
    }
    out = processed_dir(PLACE, create=True) / "join_check.json"
    out.write_text(json.dumps(report, indent=2, default=str))
    print(json.dumps(report, indent=2, default=str))
    return report


def sources() -> dict[str, Any]:
    return read_sources(PLACE)


# ---------------------------------------------------------------- CLI


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="python -m pipeline.places.allegheny_county", description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("download", help="fetch raw layers (skips files already present)")
    d.add_argument("--only", nargs="*", help="layer keys to fetch")
    sub.add_parser("build", help="build lots.parquet, buildings.parquet and streets.parquet")
    c = sub.add_parser("check", help="join test on random lots")
    c.add_argument("-n", type=int, default=1000)
    c.add_argument("--seed", type=int, default=2026)
    args = ap.parse_args(argv)
    if args.cmd == "download":
        download(args.only)
    elif args.cmd == "build":
        build()
    else:
        check(args.n, args.seed)


if __name__ == "__main__":
    main()
