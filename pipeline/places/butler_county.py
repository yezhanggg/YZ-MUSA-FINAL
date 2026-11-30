"""Butler County lot data: download, build and check, for the towns with a verified rule file.

One place (`butler_county`, county FIPS 42019) holds the lots of several towns. Each lot carries its town's
rule file in `rule_file`, and pipeline/build_lots.py resolves the rules per lot with it. A town joins when its
rule file is verified in towns_index.json and the county's compiled zoning (one layer per town) names its
residential districts the way the rule file does (TOWNS, checked 2026-11-29). Lots in a district the town's
rule file does not name are left out (drop_unmapped), as in Bucks County.

    python -m pipeline.places.butler_county download   # fetch each layer once
    python -m pipeline.places.butler_county build      # lots, buildings, streets
    python -m pipeline.places.butler_county check      # join test on 1,000 random lots

Towns (four). Cranberry township (accessory dwelling unit, by right), Middlesex township (accessory dwelling
unit, special exception), Adams township (temporary second dwelling for immediate family on a Board of
Supervisors hardship finding, which its rule file reads as a conditional use) and Butler city (no ADU text,
use variance barred: today no, HB 2186 would allow one). Adams lots whose path is that conditional use (RC, RAL
and RAM single family lots of one acre or more) are left out (drop_conditional_use, read at each lot's own
area); its other districts read not allowed today and stay in.

Sources (PASDA, Butler County GIS on ArcGIS Online, the Census, FEMA, Microsoft):

- Parcels (PASDA `ButlerCounty/MapServer/0`, "Butler County Parcels 202304", so dated April 2023): PIN,
  municipality (DistrictDe), the assessor's land use code (`luc`) and the two legal description lines (Legal1
  acreage and buildings, Legal2 the site location). The layer also carries owner (Own1), owner mailing address
  (Paddr1 to 3), value and sale fields: they are never requested. No living area, year built or unit count.
- Zoning: ArcGIS Online item `Butler_County_Zoning_Sept_2025` (org 5VOhDgerxIw33LoH, modified 2025-09-26),
  28 town layers named with their map year: Adams 2018 (layer 0), Butler City 2021 (3), Cranberry 2025 (9),
  Middlesex 2012 (18). One `Name` field: the district name with its code in parentheses ("Rural Residential
  (R-1)"), overlays named "... Overlay" in the same layer. Butler city writes the bare code.
- Address points and road centerlines (PASDA layers 2 and 1, April 2023). The points have no ZIP: ZIP from the
  2020 ZCTA. Roads carry RDCLASS (1 interstate, 3 and 6 arterials, 4 local, 5 alley, 7 private lane).
- Building outlines: Microsoft Global ML Building Footprints, no heights used. Flood: FEMA NFHL.

License: PASDA carries the county layers with no stated use constraint. The zoning item has no license text.
Both are public. Owner columns are never requested.

Units: from the land use code (LUC_UNITS). LRES (house) and MOD (modular home) one unit, DUPX two, TRIX three.
The outlines then split one unit houses into detached, twin and row (pipeline.places.allentown.wall_chains).
Condominium units (COND), apartments, mobile homes (TRR, D-WL double trailer), farms and mixed house and
business parcels (HSCM, R/CM, RESC) are left out.
"""

from __future__ import annotations

import argparse
import json
import re
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd

from pipeline.paths import processed_dir, raw_dir
from pipeline.places import allentown as abe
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

PLACE = "butler_county"
COUNTY_FIPS = "42019"
# NAD83 / Pennsylvania South (ftUS). Butler County sits on the line between the two zones, but every town lies
# between the South zone's standard parallels (39 deg 56' and 40 deg 58'): Cranberry and Adams at 40.67 to 40.76 N,
# Butler city at 40.84 to 40.88 N. The scale error is -30 to -15 ppm in 2272 against +4 to +33 ppm in 2271
# (pyproj factors at the town centers), so either is true to well under a foot a mile. 2272 is kept: it is
# the zoning service's own CRS and that of the other places.
WORK_CRS = "EPSG:2272"

PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ButlerCounty/MapServer"
ZONING = (
    "https://services9.arcgis.com/5VOhDgerxIw33LoH/arcgis/rest/services/Butler_County_Zoning_Sept_2025/FeatureServer"
)
ZONING_ITEM = "https://www.arcgis.com/home/item.html?id=86202c0e39284f23a42513c720c7d0ee"
COUSUB = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/22"
TIGERWEB = chester.TIGERWEB
NFHL = pgh.NFHL
MSFT_INDEX = pgh.MSFT_INDEX
PARCEL_DATE = "2023-04"  # "Butler County Parcels 202304"

LIC_PASDA = (
    "Butler County GIS through PASDA (Pennsylvania Spatial Data Access), layers dated 202304. No use constraint "
    "stated on the service"
)
LIC_ZONING = (
    "Butler County Zoning Sept 2025, public ArcGIS Online item (owner AHumes, org 5VOhDgerxIw33LoH). No license "
    "text on the item"
)
LIC_FEMA = "FEMA NFHL, US federal government data (public domain)"
LIC_CENSUS = "US Census Bureau TIGERweb, US government work (public domain)"
LIC_MSFT = "ODbL (Microsoft Global ML Building Footprints)"


@dataclass(frozen=True)
class Town:
    districts: tuple[str, ...]  # DistrictDe values in the parcel layer (Butler city by ward)
    name: str  # Census name
    geoid: str
    rule_file: str
    zoning_layer: int  # layer id in the Butler_County_Zoning_Sept_2025 service
    zoning_map_year: int  # year in the layer name


BUTLER_WARDS = tuple(f"BUTLER CITY WARD {i}" for i in range(1, 6))
# Verified rule files (checked 2026-11-29 against towns_index.json), by population.
TOWNS: tuple[Town, ...] = (
    Town(("CRANBERRY TOWNSHIP",), "Cranberry township", "4201916920", "pa_butler_cranberry", 9, 2025),
    Town(("ADAMS TOWNSHIP",), "Adams township", "4201900300", "pa_butler_adams", 0, 2018),
    # No ADU text and no use variance (260-132C(4)): today no, HB 2186 would allow one.
    Town(BUTLER_WARDS, "Butler city", "4201910464", "pa_butler_butler_city", 3, 2021),
    Town(("MIDDLESEX TOWNSHIP",), "Middlesex township", "4201949056", "pa_butler_middlesex", 18, 2012),
)
# Verified Butler County rule files left out, and why. None: the four verified files all join.
LEFT_OUT: dict[str, str] = {}
DISTRICT_SQL = ",".join(f"'{d}'" for t in TOWNS for d in t.districts)
# Lon/lat box around the four towns (TIGERweb extent -80.153, 40.672, -79.875, 40.879, rounded out).
TOWNS_BBOX = (-80.16, 40.66, -79.86, 40.89)

# Layer codes spelled differently from the rule file, where dropping hyphens does not match them.
# Adams: the layer writes "Residential Multi-Family (R3)", "Residential Business (R5)" and "Commercial" for the
# districts the code (192-8: R-3M Residential, Multifamily; R-5B Residential, Business; C Commercial) and the
# rule file (192-20, 192-22, 192-23) call R-3M, R-5B and C. The layer has no other R3, R5 or commercial name.
# Butler city: the layer writes R-0 (zero) for R-O, the Residential-Office district (260-38).
CODE_ALIASES: dict[str, dict[str, str]] = {
    "pa_butler_adams": {"R3": "R-3M", "R5": "R-5B", "Commercial": "C"},
    "pa_butler_butler_city": {"R-0": "R-O"},
}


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


def zoning_key(t: Town) -> str:
    return "zoning_" + t.rule_file.removeprefix("pa_butler_")


LAYERS: tuple[Layer, ...] = (
    Layer(
        "town_boundaries",
        COUSUB,
        LIC_CENSUS,
        "GEOID,NAME",
        where=f"GEOID in ({','.join(repr(t.geoid) for t in TOWNS)})",
        note="Census county subdivisions of the towns",
    ),
    Layer(
        "parcels",
        f"{PASDA}/0",
        LIC_PASDA,
        "PIN,DPIN,DistrictDe,luc,Legal1,Legal2",
        where=f"DistrictDe in ({DISTRICT_SQL})",
        note="Butler County Parcels 202304 (April 2023) of the towns. Only PIN, municipality, land use code and the "
        "two legal description lines are requested. Owner, owner mailing address, value and sale fields stay on "
        "the server",
    ),
    *(
        Layer(
            zoning_key(t),
            f"{ZONING}/{t.zoning_layer}",
            LIC_ZONING,
            "Name",
            note=f"{t.name} zoning ({t.zoning_map_year} map) from the county's compiled Butler_County_Zoning_Sept_2025 "
            "item. Districts and overlays in one Name field, the code in parentheses",
        )
        for t in TOWNS
    ),
    Layer(
        "address_points",
        f"{PASDA}/2",
        LIC_PASDA,
        "FULLADDR",
        bbox=TOWNS_BBOX,
        note="Butler County Address Points 202304: the site address. No ZIP, no names",
    ),
    Layer(
        "streets",
        f"{PASDA}/1",
        LIC_PASDA,
        "RDCLASS,RoadClass,FULLNAME",
        bbox=TOWNS_BBOX,
        note="Butler County Road Centerlines 202304. RDCLASS 1 interstate, 5 alley, 7 private lane",
    ),
    Layer(
        "zcta",
        TIGERWEB,
        LIC_CENSUS,
        "ZCTA5,GEOID",
        bbox=TOWNS_BBOX,
        note="2020 Census ZIP Code Tabulation Areas (the address points carry no ZIP)",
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
IMAGERY = chester.IMAGERY
LUC_SOURCE = {
    "url": f"{PASDA}/0",
    "pulled": "2026-11-29",
    "note": "No public table of the county's `luc` codes was found. Their reading comes from the parcels' own "
    "Legal1 lines (2026-11-29, a sample per code in the four towns): LRES 'LOT HSE', MOD 'MOD HOME', DUPX "
    "'DUPLEX', TRIX 'TRIPLEX', COND 'UNIT 101 CONDO', TRR 'TRLR', D-WL 'DBL TRLR', HSCM and R/CM 'HSE COM BLDG', "
    "RESC house with an office or day care, FARM and AG1 farm or 10+ acre parcels with a house, APT apartment "
    "buildings, LOTB lots with a garage or shed",
}


# ---------------------------------------------------------------- download


def record_source(key: str, entry: dict[str, Any]) -> None:
    common.record_source(PLACE, key, entry)


def drop_owner_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Owner and mailing columns are never requested; this drops any that a server sends anyway."""
    bad = ("OWN", "MAIL", "PADDR", "CARE_OF", "GRANTEE", "GRANTOR", "TAXPAYER")
    return df[[c for c in df.columns if not any(p in str(c).upper() for p in bad)]]


def fetch_msft(out: Path, boundary: Path) -> int:
    urls = pgh.msft_tile_urls(TOWNS_BBOX)
    rows: list[dict[str, Any]] = []
    for url in urls:
        local = out.parent / pgh.msft_local_name(url)
        if not local.exists():
            common.download_file(url, local)
        rows.extend(pgh.read_msft_lines(local, TOWNS_BBOX))
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=LONLAT)
    towns = gpd.read_file(boundary).to_crs(LONLAT).union_all()
    gdf = gdf[gdf.intersects(towns)].reset_index(drop=True)
    for col in ("height_m", "confidence"):
        gdf[col] = pd.to_numeric(gdf[col], errors="coerce").replace(-1, np.nan)
    write_gpkg(gdf, out)
    for url in urls:
        (out.parent / pgh.msft_local_name(url)).unlink(missing_ok=True)
    return len(gdf)


def download(only: list[str] | None = None) -> None:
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
            layer.url, layer.key, out, layer.fields, layer.where, layer.bbox, layer.page, clean=drop_owner_columns
        )
        meta = common.arcgis_meta(common.session(), layer.url)
        extra = meta | {"fields": layer.fields}
        if layer.key.startswith("zoning_"):
            extra |= {"item": ZONING_ITEM, "item_modified": "2025-09-26"}
        if layer.key in ("parcels", "address_points", "streets"):
            extra |= {"layer_date": PARCEL_DATE}
        record_source(layer.key, common.source_entry(layer.url, layer.license, n, out, layer.note, flt, extra=extra))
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
    record_source("land_use_codes", LUC_SOURCE)
    record_source(
        "towns",
        {"towns": [t.__dict__ for t in TOWNS], "left_out": LEFT_OUT, "note": "Towns built and their rule files"},
    )


# ---------------------------------------------------------------- build helpers

HOUSING_TYPES = pgh.HOUSING_TYPES
# Assessor land use codes kept, with their unit count (see LUC_SOURCE for how they were read).
# Left out: COND (a condominium unit, not a lot), APT, TRR and D-WL (mobile homes, single and double), FARM,
# AG1 and AG 2 (farm parcels, where the largest outline is often a barn), HSCM, R/CM and RESC (a house with a
# business building), and every non-residential code.
LUC_UNITS: dict[str, int] = {"LRES": 1, "MOD": 1, "DUPX": 2, "TRIX": 3}
MIN_ZONING_SHARE = 0.5
CODE_IN_PARENS = re.compile(r"\(([^()]+)\)\s*$")

_T0 = time.time()


def step(msg: str) -> None:
    print(f"[{time.time() - _T0:7.1f}s] {msg}", flush=True)


def read_layer(key: str) -> gpd.GeoDataFrame:
    return common.read_layer(PLACE, key, WORK_CRS)


def town_of(district: Any) -> Town | None:
    d = str(district or "").strip().upper()
    return next((t for t in TOWNS if d in t.districts), None)


def units_from(code: Any) -> int | None:
    if code is None or (isinstance(code, float) and np.isnan(code)) or pd.isna(code):
        return None
    return LUC_UNITS.get(str(code).strip().upper())


def compact_pin(pin: Any) -> str:
    """PIN without its padding spaces: '010-   S1-      A1-0000' -> '010-S1-A1-0000'."""
    return re.sub(r"\s+", "", str(pin or ""))


def is_overlay(name: Any) -> bool:
    return "overlay" in str(name or "").lower()


def layer_code(name: Any) -> str | None:
    """The district code of a zoning layer Name: the text in its last parentheses, else the name itself
    (Butler city writes the bare code; Adams writes 'Commercial')."""
    if name is None or (isinstance(name, float) and np.isnan(name)):
        return None
    s = str(name).strip()
    if not s:
        return None
    m = CODE_IN_PARENS.search(s)
    return m.group(1).strip() if m else s


def rule_code(code: Any, rule_file: str, names: dict[str, list[str]]) -> str | None:
    """The layer's code in the rule file's spelling (CODE_ALIASES first, then chester.rule_district)."""
    if code is None or (isinstance(code, float) and np.isnan(code)) or str(code).strip() == "":
        return None
    c = str(code).strip()
    c = CODE_ALIASES.get(rule_file, {}).get(c, c)
    return chester.rule_district(c, rule_file, names)


def load_parcels() -> gpd.GeoDataFrame:
    """Parcels of the towns, one row per PIN. A parcel drawn in pieces is merged."""
    p = read_layer("parcels")
    p["pin"] = [compact_pin(x) for x in p["PIN"]]
    p = p[p["pin"] != ""].copy()
    p["geometry"] = p.geometry.make_valid()
    p = p.dissolve(
        by="pin", as_index=False, aggfunc={"DistrictDe": "first", "luc": "first", "Legal1": "first", "Legal2": "first"}
    )
    p["lot_id"] = COUNTY_FIPS + "-" + p["pin"]
    towns = [town_of(m) for m in p["DistrictDe"]]
    p["municipality"] = [t.name if t else None for t in towns]
    p["rule_file"] = [t.rule_file if t else None for t in towns]
    p["legal_location"] = p["Legal2"].astype("string").str.split().str.join(" ")
    p["legal_desc"] = p["Legal1"].astype("string").str.split().str.join(" ")
    p["land_use_code"] = p["luc"].astype("string").str.strip().str.upper()
    p["units"] = [units_from(c) for c in p["land_use_code"]]
    cols = ["lot_id", "pin", "legal_location", "legal_desc", "municipality", "rule_file", "land_use_code", "units"]
    return p[[*cols, "geometry"]]


def add_address_zip(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Site address of the address points on each lot (the first in sort order of the most common street),
    else the parcel's Legal2 location line. ZIP from the 2020 ZCTA (the points carry no ZIP)."""
    out = lots.copy()
    pts = read_layer("address_points")
    pts = pts[pts["FULLADDR"].notna() & (pts["FULLADDR"].astype(str).str.strip() != "")]
    j = gpd.sjoin(pts[["FULLADDR", "geometry"]], out[["lot_id", "geometry"]], predicate="within")
    j["FULLADDR"] = j["FULLADDR"].astype(str).str.split().str.join(" ")
    addr = j.sort_values("FULLADDR").groupby("lot_id")["FULLADDR"].first()
    out["address"] = out["lot_id"].map(addr).astype("string")
    out["address_source"] = np.where(out["address"].notna(), "address_point", "legal2")
    out["address"] = out["address"].fillna(out["legal_location"])
    zcta = read_layer("zcta")
    out["zip"] = common.first_value(common.values_at_points(out, zcta, "lot_id", "ZCTA5")).to_numpy()
    out["zip"] = out["zip"].astype("string")
    out["zip_source"] = "zcta"
    return out


def load_zoning() -> gpd.GeoDataFrame:
    parts = []
    for t in TOWNS:
        z = read_layer(zoning_key(t))
        z["rule_file"] = t.rule_file
        parts.append(z)
    zoning = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), geometry="geometry", crs=WORK_CRS)
    zoning["geometry"] = common.polygons_only(zoning.geometry.make_valid().to_numpy())
    return zoning[~zoning.geometry.is_empty & zoning["Name"].notna()]


def join_lot_layers(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    out = add_address_zip(lots)
    step("zoning")
    zoning = load_zoning()
    over = zoning["Name"].map(is_overlay)
    base, overlays = zoning[~over].copy(), zoning[over].copy()
    base["code"] = base["Name"].map(layer_code)
    names = {t.rule_file: chester.district_names(t.rule_file) for t in TOWNS}
    parts = []
    for t in TOWNS:  # each town's lots take only its own districts
        sub = out[out["rule_file"] == t.rule_file]
        zt = base[base["rule_file"] == t.rule_file]
        if sub.empty or zt.empty:
            continue
        z = largest_overlap(sub, zt, "lot_id", ["code", "Name"])
        z["zoning"] = [rule_code(c, t.rule_file, names) for c in z["code"]]
        parts.append(z.rename(columns={"code": "zoning_layer_code", "Name": "zoning_name"}))
    z = pd.concat(parts, ignore_index=True).rename(columns={"share": "zoning_share"})
    out = out.merge(z, on="lot_id", how="left")
    out["zoning"] = out["zoning"].astype("string").str.strip()
    out.loc[out["zoning_share"] < MIN_ZONING_SHARE, "zoning"] = pd.NA
    out["zoning_split"] = out["zoning_share"] < 0.9
    step("overlays")
    ov_parts = []
    for t in TOWNS:  # a town's overlays name only its own lots
        sub = out[out["rule_file"] == t.rule_file]
        ot = overlays[overlays["rule_file"] == t.rule_file]
        if sub.empty:
            continue
        vals = names_at_points(sub, ot, "lot_id", "Name") if not ot.empty else pd.Series(None, index=sub.index)
        ov_parts.append(pd.Series(vals.to_numpy(), index=sub.index))
    out["overlays"] = pd.concat(ov_parts).reindex(out.index) if ov_parts else None
    flood = read_layer("flood_nfhl")
    flood = flood[flood["SFHA_TF"].astype(str).str.upper() == "T"]
    step("flag flood")
    share = coverage_share(out, flood, "lot_id")
    out["flood_share"] = share.reindex(out["lot_id"]).to_numpy().round(4)
    out["flood_zone"] = names_at_points(out, flood, "lot_id", "FLD_ZONE").to_numpy()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


def load_buildings(lots_all: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Microsoft outlines on lots. Their model heights read low (Montgomery County notes), so they are kept as
    height_msft_ft and no height is used."""
    msft = read_layer("footprints_msft")[["height_m", "geometry"]].assign(source="msft")
    msft["geometry"] = msft.geometry.make_valid()
    msft["height_msft_ft"] = (msft.pop("height_m") * 3.28084).round(1)
    msft = msft[msft.geometry.area > 1.0]
    msft["height_ft"] = np.nan
    msft["height_source"] = None
    step(f"buildings: {len(msft)} msft")
    bldgs = assign_buildings(gpd.GeoDataFrame(msft, geometry="geometry", crs=WORK_CRS), lots_all)
    bldgs = bldgs[bldgs["lot_id"].notna()]
    return pgh.add_roles(bldgs)


def add_housing(lots: gpd.GeoDataFrame, bldgs: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Units from the land use code. One unit homes split into detached, twin and row by the outlines."""
    out = lots.copy()
    mains = bldgs[bldgs["role"] == "main"]
    chain = abe.wall_chains(mains)
    out["wall_chain"] = out["lot_id"].map(chain)
    has_main = out["lot_id"].isin(mains["lot_id"])
    units = pd.to_numeric(out["units"], errors="coerce").where(has_main)
    out["units"] = units
    out["housing_type"] = [
        abe.housing_type(None if pd.isna(u) else int(u), None if pd.isna(c) else int(c))
        for u, c in zip(units, out["wall_chain"], strict=True)
    ]
    out["housing_type_source"] = "land_use_code+outlines"
    return out


def street_kind(rdclass: Any, name: Any = "") -> str:
    c = str(rdclass or "").strip()
    label = str(name or "").strip().upper()
    words = label.split()
    if "RAMP" in words:
        return "ramp"
    if c == "1" or (words[:1] == ["I"] and len(words) == 2):
        return "expressway"
    if c == "5" or (words and words[-1] in ("ALY", "ALLEY")):
        return "alley"
    if c == "7":
        return "private"
    return "street"


def street_suffix(name: Any) -> str:
    words = str(name or "").strip().upper().split()
    return words[-1] if len(words) > 1 else ""


def prepare_streets() -> gpd.GeoDataFrame:
    s = read_layer("streets")
    s["name"] = s["FULLNAME"].astype("string").fillna("").str.split().str.join(" ")
    s["kind"] = [street_kind(c, n) for c, n in zip(s["RDCLASS"], s["name"], strict=True)]
    s["st_type"] = [street_suffix(n) for n in s["name"]]
    s = s.rename(columns={"RDCLASS": "road_class"})
    out = s[["name", "st_type", "kind", "road_class", "geometry"]].copy()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=WORK_CRS)


BUILDING_KEEP = [*chester.BUILDING_KEEP[:-1], "height_msft_ft", "geometry"]


def zoning_dates() -> dict[str, Any]:
    """Each town's zoning layer, its map year (in the layer name) and the item's edit date."""
    src = read_sources(PLACE)
    out = {}
    for t in TOWNS:
        e = src.get(zoning_key(t)) or {}
        out[t.name] = {
            "rule_file": t.rule_file,
            "zoning_layer": e.get("url") or f"{ZONING}/{t.zoning_layer}",
            "zoning_map_year": t.zoning_map_year,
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
    """Lots whose path is a conditional use are left out (no such path in the lot record): Adams' temporary
    second dwelling in RC, RAL and RAM, where the one acre lot gate (167-21.1A) makes it a conditional use only
    on lots of an acre or more. Read at each lot's own area (chester.conditional_use_mask with by_lot_size)."""
    cu = chester.conditional_use_mask(lots, by_lot_size=True)
    if cu.any():
        counts = lots[cu].groupby(["municipality", "zoning"], dropna=False).size().to_dict()
        step(f"left out {int(cu.sum())} lots with a conditional use path: {counts}")
    return lots[~cu.to_numpy()].reset_index(drop=True)


def build() -> None:
    out_dir = processed_dir(PLACE, create=True)
    step("parcels")
    parcels = add_geometry_columns(load_parcels())
    step("buildings")
    bldgs = load_buildings(parcels)
    lots = residential(add_housing(parcels, bldgs)).reset_index(drop=True)
    step(f"{len(parcels)} parcels, {len(lots)} lots with 1 to 4 unit houses")
    lots = join_lot_layers(lots)
    lots = drop_unmapped(lots)
    lots = drop_conditional_use(lots)
    bldgs = bldgs[bldgs["lot_id"].isin(lots["lot_id"])].reset_index(drop=True)
    lots = pgh.summarize_buildings(lots, bldgs)
    publish_tables({out_dir / "lots.parquet": lots, out_dir / "buildings.parquet": bldgs[BUILDING_KEEP]})
    streets = prepare_streets()
    publish_parquet(streets, out_dir / "streets.parquet")
    (out_dir / "zoning_dates.json").write_text(json.dumps(zoning_dates(), indent=2) + "\n")
    print(f"wrote {len(lots)} lots, {len(bldgs)} buildings, {len(streets)} streets to {out_dir}")
    print(lots.groupby(["municipality", "housing_type"]).size().to_string())
    print(lots.groupby(["municipality", "zoning"], dropna=False).size().to_string())


# ---------------------------------------------------------------- check


def check(n: int = 1000, seed: int = 2026) -> dict[str, Any]:
    """Join rates on random 1 to 4 unit lots, per town."""
    parcels = add_geometry_columns(load_parcels())
    bldgs = load_buildings(parcels)
    lots = add_housing(parcels, bldgs)
    res = residential(lots)
    sample = res.sample(n=min(n, len(res)), random_state=seed).reset_index(drop=True)
    sample = join_lot_layers(sample)
    names = {t.rule_file: chester.district_names(t.rule_file) for t in TOWNS}
    sample["zoning_known"] = [
        z in names.get(f, []) if isinstance(z, str) else False
        for z, f in zip(sample["zoning"], sample["rule_file"], strict=True)
    ]
    sb = bldgs[bldgs["lot_id"].isin(sample["lot_id"])]
    sample = pgh.summarize_buildings(sample, sb)
    cross = pd.crosstab(lots["land_use_code"].fillna("none"), lots["housing_type"].fillna("left out"))
    report = {
        "date": date.today().isoformat(),
        "seed": seed,
        "parcel_layer_date": PARCEL_DATE,
        "town_parcels": {str(k): int(v) for k, v in parcels.groupby("municipality").size().items()},
        "residential_lots": {str(k): int(v) for k, v in res.groupby("municipality").size().items()},
        "sample_size": int(len(sample)),
        "rates": chester.match_rates(sample),
        "rates_by_town": {str(t): chester.match_rates(g) for t, g in sample.groupby("municipality")},
        "sample_by_type": sample["housing_type"].value_counts().to_dict(),
        "sample_by_zoning": {
            f"{t}:{z}": int(v) for (t, z), v in sample.groupby(["municipality", "zoning"], dropna=False).size().items()
        },
        "sample_left_out_unmapped": int(unmapped(sample).sum()),
        "sample_left_out_conditional_use": int(chester.conditional_use_mask(sample, by_lot_size=True).sum()),
        "land_use_code_by_type": {
            str(k): {c: int(v) for c, v in row.items() if v} for k, row in cross.iterrows() if str(k) in LUC_UNITS
        },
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
    ap = argparse.ArgumentParser(prog="python -m pipeline.places.butler_county", description=__doc__.splitlines()[0])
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
