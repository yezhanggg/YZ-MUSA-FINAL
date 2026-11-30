"""Blair County lot data: download, build and check, for the towns with a verified rule file.

One place (`blair_county`, county FIPS 42013) holds the lots of the Blair County towns that can be built.
Each lot carries the rule file of its town in `rule_file`, and pipeline/build_lots.py resolves the rules per
lot with it. A town joins when its rule file is verified and a public zoning layer names its districts the
way the rule file does.

    python -m pipeline.places.blair_county download   # fetch each layer once
    python -m pipeline.places.blair_county build      # lots, buildings, streets
    python -m pipeline.places.blair_county check      # join test on 1,000 random lots

Towns: Altoona city (pa_blair_altoona, ADU by right in RN-A and RN-B). Left out: Logan township
(pa_blair_logan, verified, no ADU text): no public layer of its zoning was found (no zoning service on the
county GIS server or ArcGIS Online, 2026-11-29; the map is an attachment to its eCode360 code). It joins
with one line in TOWNS (county district 14) and a zoning layer.

Sources:

- Parcels (Blair County GIS `CoB_Web/Parcels_Basic_External`): parcel number (PAR_NUM, the municipal
  district is its first two digits: 01 is Altoona), site address, land use code, property type, the
  assessor's living area, deeded acres, value and last sale. The layer also carries mailing fields
  (FIRST_LINE, LAST_LINE); they are never requested. Leaseholds (PAR_NUM not ending in -000) share the
  land parcel's outline and are dropped. The City of Altoona's own copy (`OpenGov_GIS_Service` layer 1,
  22,275 parcels) has the same ids and codes but no living area.
- Zoning: City of Altoona `Proposed_Zoning` layer 0 ('ZoningDistricts2025', item 'City of Altoona Zoning
  Districts', described 'adopted September 2025'). The service name and description still say proposed,
  but this is the map of Chapter 800 (Ord. 5833, adopted 2025-09-08): the city's zoning page links an
  Interactive Zoning Map whose web map ('City of Altoona New Zoning Map') draws this layer, and the item of
  the old layer ('Zoning Districts (2024)', R-U, R-S and so on) says it was replaced. Its districts (RN-A,
  RN-B, RN-C, RN-D, MX-N, MX-C, CC, UC-C, IF, IG) are the ones of Chapter 800 and of the city's printable
  zoning map (updated March 2026).
- Building outlines: Microsoft (no public county or city outlines). No heights.
- Street centerlines: county `CoB_Web/Centerlines_Basic`, RoadClass Alley, Private, Ramp; Primary is
  I-99 / US 220 (expressway).
- ZIP codes: 2020 Census ZCTAs. Flood: FEMA NFHL.

Units: the county's property type R (land use 1000, residential) reads as a one unit house and the outlines
split it into detached, twin and row (pipeline.places.allentown.wall_chains). No published key gives the
property type codes; RA (708 Altoona parcels, living area 2,400 sq ft on average against 1,660 for R) reads as
residential apartments and is left out, as are RO (outbuildings, no living area), RX (exempt), RC and RT.
The story codes (01, 02, 03 and letters A to Z) have no published key either: stories stay empty.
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

PLACE = "blair_county"
COUNTY_FIPS = "42013"
# NAD83 / Pennsylvania South (ftUS). Blair County is a South zone county. Altoona (40.47 to 40.56 N, 78.36 to
# 78.43 W) lies between the zone's standard parallels (39 56' and 40 58') and about 0.6 degrees west of its
# central meridian (77 45' W), so lengths and areas are as true there; the county and the city serve their
# layers in this CRS.
WORK_CRS = "EPSG:2272"

COUNTY = "https://gis.blaircountypa.gov/server/rest/services/CoB_Web"
CITY = "https://services9.arcgis.com/TVVKUhTNEViJGK4M/arcgis/rest/services"
TIGERWEB = chester.TIGERWEB
NFHL = pgh.NFHL
MSFT_INDEX = pgh.MSFT_INDEX

LIC_COUNTY = "Blair County GIS (public ArcGIS Server, CoB_Web folder). No license stated on the layers"
LIC_CITY = (
    "City of Altoona GIS (ArcGIS Online org AltoonaPAGIS, public item). No license stated on the layer. The "
    "city's printable map: 'for informational purposes and may not have been prepared for, or be suitable for "
    "legal, engineering, or surveying purposes'"
)
LIC_FEMA = "FEMA NFHL, US federal government data (public domain)"
LIC_CENSUS = "US Census Bureau TIGERweb, US government work (public domain)"
LIC_MSFT = "ODbL (Microsoft Global ML Building Footprints)"


@dataclass(frozen=True)
class Town:
    key: str  # short key, also the zoning layer suffix
    district: str  # county municipal district: the first two digits of PAR_NUM
    name: str  # Census name
    geoid: str
    rule_file: str


# Verified rule files with a public zoning layer (checked 2026-11-29 against towns_index.json).
TOWNS: tuple[Town, ...] = (Town("altoona", "01", "Altoona city", "4201302184", "pa_blair_altoona"),)
# Verified towns left out, and why (recorded in SOURCES.json and join_check.json).
LEFT_OUT = {
    "pa_blair_logan": "Logan township: no public layer of its zoning (none on the county GIS server or ArcGIS "
    "Online, 2026-11-29; the zoning map is an attachment to its eCode360 code)",
}
DIST_SQL = " OR ".join(f"DIST_NUM = '{t.district}.'" for t in TOWNS)
# Loose lon/lat box around Altoona (footprints, roads, flood, ZCTAs and Microsoft tiles).
TOWNS_BBOX = (-78.44, 40.46, -78.36, 40.56)


@dataclass(frozen=True)
class Layer:
    """One vector layer pulled from an ArcGIS REST endpoint. Fields are always named."""

    key: str
    url: str
    license: str
    fields: str
    where: str = "1=1"
    bbox: tuple[float, float, float, float] | None = None
    note: str = ""
    page: int = 1000


# Zoning layer per town: (layer key, code field, name field). Each town's lots take only its own layer.
ZONING_FIELDS = {"altoona": ("zoning_altoona", "Zoning_Abr", "Zoning_Dis")}

PARCEL_FIELDS = (
    "PAR_NUM,DIST_NUM,LEASEHLD_NUM,SITUS_ADD,LAND_USE_CODE,PROPERTY_TYPE,LOT_TYPE,LIVING_AREA_SQFT,"
    "NUMBER_OF_STORIES,DEED_AC,NEW_MV_TOTAL,SALE_PRICE,L_SALE_DATE"
)

LAYERS: tuple[Layer, ...] = (
    Layer(
        "town_boundaries",
        f"{COUNTY}/Asmnt_Municipalities/FeatureServer/0",
        LIC_COUNTY,
        "District,NameFormal,FIPS",
        where=" OR ".join(f"District = '{t.district}'" for t in TOWNS),
        note="County assessment municipalities (District 01 is the City of Altoona)",
    ),
    Layer(
        "parcels",
        f"{COUNTY}/Parcels_Basic_External/FeatureServer/0",
        LIC_COUNTY,
        PARCEL_FIELDS,
        where=DIST_SQL,
        note="County tax parcels of the towns (municipal district). Only id, site address, land use, property "
        "type, living area, stories, acres, value and last sale are requested. Mailing fields stay on the server",
    ),
    Layer(
        "zoning_altoona",
        f"{CITY}/Proposed_Zoning/FeatureServer/0",
        LIC_CITY,
        "Zoning_Abr,Zoning_Dis",
        note="City of Altoona zoning districts of Chapter 800 (Ord. 5833, adopted 2025-09-08). Item 'City of "
        "Altoona Zoning Districts' (326b2436716f4d2f807cd6b6e28dc901): 'adopted September 2025'. The service "
        "name and description still say 'Proposed'. Drawn by the city's Interactive Zoning Map",
    ),
    Layer(
        "streets",
        f"{COUNTY}/Centerlines_Basic/FeatureServer/0",
        LIC_COUNTY,
        "St_PreDir,St_PreTyp,St_Name,St_PosTyp,St_PosDir,RoadClass,IncMuni_L,IncMuni_R",
        bbox=TOWNS_BBOX,
        note="County street centerlines. RoadClass Alley = alley, Private, Ramp; Primary = I-99 / US 220",
    ),
    Layer(
        "zcta",
        TIGERWEB,
        LIC_CENSUS,
        "ZCTA5,GEOID",
        bbox=TOWNS_BBOX,
        note="2020 Census ZIP Code Tabulation Areas touching the towns",
    ),
    Layer(
        "flood_nfhl",
        NFHL,
        LIC_FEMA,
        "FLD_ZONE,ZONE_SUBTY,SFHA_TF,DFIRM_ID",
        bbox=TOWNS_BBOX,
        page=25,
        note="Flood hazard zones touching the towns box. SFHA_TF = T is the 1 percent annual chance area",
    ),
)

IMAGERY = chester.IMAGERY


# ---------------------------------------------------------------- download


def record_source(key: str, entry: dict[str, Any]) -> None:
    common.record_source(PLACE, key, entry)


def fetch_layer(layer: Layer, out: Path) -> int:
    return common.fetch_arcgis(layer.url, layer.key, out, layer.fields, layer.where, layer.bbox, layer.page, workers=1)


def fetch_msft(out: Path, boundary: Path) -> int:
    """Microsoft outlines inside the towns, from the zoom 9 tiles over the towns box."""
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
        n = fetch_layer(layer, out)
        meta = common.arcgis_meta(common.session(), layer.url)
        record_source(
            layer.key,
            common.source_entry(
                layer.url, layer.license, n, out, layer.note, flt, extra=meta | {"fields": layer.fields}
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
                common.source_entry(
                    MSFT_INDEX,
                    LIC_MSFT,
                    n,
                    out,
                    "Zoom 9 quadkey tiles clipped to the towns. The only building outlines",
                ),
            )
    record_source("imagery", IMAGERY)
    record_source(
        "towns",
        {
            "towns": [t.__dict__ for t in TOWNS],
            "left_out": LEFT_OUT,
            "note": "Towns built and their rule files, and the verified towns left out with the reason",
        },
    )


# ---------------------------------------------------------------- build helpers

HOUSING_TYPES = pgh.HOUSING_TYPES
# County property types read as one unit houses (with land use code 1000, residential). See the module note.
ONE_UNIT_PROPERTY_TYPES = ("R",)
RESIDENTIAL_LAND_USE = 1000
# A recorded sale below this is a nominal transfer (1 dollar deeds), not a price.
MIN_SALE_PRICE = 1000
MIN_ZONING_SHARE = 0.5

_T0 = time.time()


def step(msg: str) -> None:
    print(f"[{time.time() - _T0:7.1f}s] {msg}", flush=True)


def read_layer(key: str) -> gpd.GeoDataFrame:
    return common.read_layer(PLACE, key, WORK_CRS)


def town_of(par_num: Any) -> Town | None:
    p = str(par_num or "").strip()[:2]
    return next((t for t in TOWNS if t.district == p), None)


def is_leasehold(par_num: Any) -> bool:
    """A leasehold parcel number ends in a number other than 000 and shares the land parcel's outline."""
    s = str(par_num or "").strip()
    return bool(s) and not s.endswith("-000")


def units_from(property_type: Any, land_use: Any) -> int | None:
    t = str(property_type or "").strip().upper()
    try:
        luc = int(float(land_use))
    except (TypeError, ValueError):
        return None
    return 1 if t in ONE_UNIT_PROPERTY_TYPES and luc == RESIDENTIAL_LAND_USE else None


def sale_date(value: Any) -> pd.Timestamp | None:
    """The county writes the last sale date as text, m/d/yyyy."""
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return None
    ts = pd.to_datetime(str(value).strip(), format="%m/%d/%Y", errors="coerce")
    return None if pd.isna(ts) else ts


def load_parcels() -> gpd.GeoDataFrame:
    """Parcels of the towns, one row per parcel number. Leaseholds dropped, a parcel drawn in pieces merged."""
    p = read_layer("parcels")
    p["PAR_NUM"] = p["PAR_NUM"].astype("string").str.strip()
    p = p[p["PAR_NUM"].notna() & (p["PAR_NUM"] != "")].copy()
    p = p[~p["PAR_NUM"].map(is_leasehold)].copy()
    p["geometry"] = p.geometry.make_valid()
    agg = {
        "SITUS_ADD": "first",
        "LAND_USE_CODE": "first",
        "PROPERTY_TYPE": "first",
        "LIVING_AREA_SQFT": "max",
        "NEW_MV_TOTAL": "first",
        "SALE_PRICE": "first",
        "L_SALE_DATE": "first",
    }
    p = p.dissolve(by="PAR_NUM", as_index=False, aggfunc=agg)
    p["lot_id"] = COUNTY_FIPS + "-" + p["PAR_NUM"]
    towns = [town_of(x) for x in p["PAR_NUM"]]
    p["town"] = [t.key if t else None for t in towns]
    p["municipality"] = [t.name if t else None for t in towns]
    p["rule_file"] = [t.rule_file if t else None for t in towns]
    p["address"] = p["SITUS_ADD"].astype("string").str.split().str.join(" ")
    p["address"] = p["address"].mask(p["address"] == "", pd.NA)
    p["land_use_code"] = pd.to_numeric(p["LAND_USE_CODE"], errors="coerce").astype("Int64").astype("string")
    p["property_type"] = p["PROPERTY_TYPE"].astype("string").str.strip().str.upper()
    p["units"] = [units_from(t, c) for t, c in zip(p["PROPERTY_TYPE"], p["LAND_USE_CODE"], strict=True)]
    la = pd.to_numeric(p["LIVING_AREA_SQFT"], errors="coerce")
    p["living_area"] = la.where(la > 0)
    p["value_total"] = pd.to_numeric(p["NEW_MV_TOTAL"], errors="coerce")
    price = pd.to_numeric(p["SALE_PRICE"], errors="coerce")
    p["sale_price"] = price.where(price >= MIN_SALE_PRICE)
    p["sale_date"] = pd.to_datetime(pd.Series([sale_date(v) for v in p["L_SALE_DATE"]], index=p.index))
    p = p.rename(columns={"PAR_NUM": "pin"})
    cols = ["lot_id", "pin", "address", "town", "municipality", "rule_file", "land_use_code", "property_type"]
    return p[[*cols, "units", "living_area", "value_total", "sale_price", "sale_date", "geometry"]]


def zoning_code(code: Any, name: Any = None) -> str | None:
    """The layer's district code, trimmed. A blank code takes the code at the head of the district name
    ('RN-A: RESIDENTIAL NEIGHBORHOOD A'): two Altoona polygons have no abbreviation."""
    for v in (code, str(name or "").split(":")[0]):
        if v is None or (isinstance(v, float) and np.isnan(v)):
            continue
        c = str(v).strip()
        if c:
            return c
    return None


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
        z["_code"] = [zoning_code(c, n) for c, n in zip(z[code_col], z[name_col], strict=True)]
        z = z[z["_code"].notna()]
        if sub.empty or z.empty:
            continue
        hit = largest_overlap(sub, z, "lot_id", ["_code", name_col])
        hit["zoning"] = [chester.rule_district(c, t.rule_file, names) for c in hit["_code"]]
        parts.append(hit.rename(columns={"_code": "zoning_layer_code", name_col: "zoning_name"}))
    z = pd.concat(parts, ignore_index=True).rename(columns={"share": "zoning_share"})
    out = out.merge(z, on="lot_id", how="left")
    out["zoning"] = out["zoning"].astype("string").str.strip()
    out.loc[out["zoning_share"] < MIN_ZONING_SHARE, "zoning"] = pd.NA
    out["zoning_split"] = out["zoning_share"] < 0.9
    step("ZIP")
    zcta = read_layer("zcta")
    out["zip"] = common.first_value(common.values_at_points(out, zcta, "lot_id", "ZCTA5")).to_numpy()
    flood = read_layer("flood_nfhl")
    flood = flood[flood["SFHA_TF"].astype(str).str.upper() == "T"]
    step("flag flood")
    share = coverage_share(out, flood, "lot_id")
    out["flood_share"] = share.reindex(out["lot_id"]).to_numpy().round(4)
    out["flood_zone"] = names_at_points(out, flood, "lot_id", "FLD_ZONE").to_numpy()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


# Microsoft outlines and the parcel lines do not quite agree: a row's outline often reaches a few feet
# over the lot line, and the cut leaves the neighbor's wall as a long strip on the lot that would read as a
# garage. A cut piece narrower than this (both sides) is a sliver and is dropped, unless the lot has
# nothing else.
SLIVER_HALF_WIDTH_FT = 4.0


def chains_from_outlines(mains: gpd.GeoDataFrame) -> pd.Series:
    """Wall-sharing group size of each lot's main building, from the whole outlines before the cut."""
    m = gpd.GeoDataFrame(
        mains[["lot_id", "outline_id"]].reset_index(drop=True),
        geometry=list(mains["outline_geometry"]),
        crs=mains.crs,
    )
    return abe.wall_chains(m)


def load_buildings(lots_all: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Microsoft outlines put on lots. No heights."""
    towns = read_layer("town_boundaries")
    towns["geometry"] = towns.geometry.make_valid()
    msft = read_layer("footprints_msft")[["geometry"]]
    msft["geometry"] = msft.geometry.make_valid()
    bldgs = common.touching(msft, towns).assign(source="msft")
    bldgs = gpd.GeoDataFrame(bldgs[bldgs.geometry.area > 1.0], geometry="geometry", crs=WORK_CRS)
    step(f"buildings: {len(bldgs)} msft")
    # Microsoft heights are model estimates with many gaps. Heights stay empty.
    bldgs["height_ft"] = np.nan
    bldgs["height_source"] = None
    step("buildings to lots")
    bldgs = bldgs.reset_index(drop=True)
    whole = bldgs.geometry.to_numpy()  # outline_id is the row number here
    bldgs = assign_buildings(bldgs, lots_all)
    bldgs = bldgs[bldgs["lot_id"].notna()]
    thin = bldgs["split"].astype(bool) & bldgs.geometry.buffer(-SLIVER_HALF_WIDTH_FT).is_empty
    # A lot whose only pieces are thin keeps them: the house is there, drawn off the lot line.
    keeps_other = bldgs["lot_id"].isin(bldgs.loc[~thin, "lot_id"])
    slivers = thin & keeps_other
    step(f"dropped {int(slivers.sum())} sliver pieces under {2 * SLIVER_HALF_WIDTH_FT:.0f} ft wide")
    bldgs = bldgs[~slivers].copy()
    bldgs["outline_geometry"] = whole[bldgs["outline_id"].to_numpy()]
    return pgh.add_roles(bldgs)


def add_housing(lots: gpd.GeoDataFrame, bldgs: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Units from the property type. One unit homes split into detached, twin and row by the outlines."""
    out = lots.copy()
    mains = bldgs[bldgs["role"] == "main"]
    chain = chains_from_outlines(mains)
    out["wall_chain"] = out["lot_id"].map(chain)
    out["housing_type"] = [
        abe.housing_type(None if u is None or pd.isna(u) else int(u), None if pd.isna(c) else int(c))
        for u, c in zip(out["units"], out["wall_chain"], strict=True)
    ]
    out["housing_type_source"] = "property_type+outlines"
    return out


def street_kind(road_class: Any, pos_type: Any = "") -> str:
    c = str(road_class or "").strip().lower()
    t = str(pos_type or "").strip().lower()
    if c == "primary":
        return "expressway"  # I-99 / US 220, the only Primary roads in the box
    if c == "ramp":
        return "ramp"
    if c == "alley" or t == "alley":
        return "alley"
    if c == "private":
        return "private"
    if c == "other":
        return "other"
    return "street"


def prepare_streets() -> gpd.GeoDataFrame:
    s = read_layer("streets")
    parts = ["St_PreDir", "St_PreTyp", "St_Name", "St_PosTyp", "St_PosDir"]
    s["name"] = (s[parts].astype("string").fillna("").agg(" ".join, axis=1).str.split()).str.join(" ")
    s["kind"] = [street_kind(c, t) for c, t in zip(s["RoadClass"], s["St_PosTyp"], strict=True)]
    s = s.rename(columns={"St_PosTyp": "st_type", "RoadClass": "func_class"})
    out = s[["name", "st_type", "kind", "func_class", "geometry"]].copy()
    out["st_type"] = out["st_type"].fillna("").astype(str).str.strip().str.upper()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=WORK_CRS)


BUILDING_KEEP = chester.BUILDING_KEEP


def zoning_dates() -> dict[str, Any]:
    """Each town's zoning layer and its last edit date, from SOURCES.json."""
    src = read_sources(PLACE)
    out = {}
    for t in TOWNS:
        key = ZONING_FIELDS[t.key][0]
        e = src.get(key) or {}
        out[t.name] = {
            "rule_file": t.rule_file,
            "zoning_layer": e.get("url"),
            "zoning_layer_updated": e.get("layer_data_date"),
        }
    return out


def residential(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    return lots[lots["housing_type"].isin(HOUSING_TYPES) & lots["rule_file"].notna()]


def build() -> None:
    out_dir = processed_dir(PLACE, create=True)
    step("parcels")
    parcels = add_geometry_columns(load_parcels())
    step("buildings")
    bldgs = load_buildings(parcels)
    lots = residential(add_housing(parcels, bldgs)).reset_index(drop=True)
    step(f"{len(parcels)} parcels, {len(lots)} lots with 1 unit houses")
    lots = join_lot_layers(lots)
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
    """Join rates on random 1 unit lots, per town."""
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
    cross = pd.crosstab(lots["property_type"].fillna("none"), lots["housing_type"].fillna("left out"))
    rates = chester.match_rates(sample)
    rates["with_living_area"] = round(float(sample["living_area"].notna().mean()), 4) if len(sample) else 0.0
    report = {
        "date": date.today().isoformat(),
        "seed": seed,
        "town_parcels": {str(k): int(v) for k, v in parcels.groupby("municipality").size().items()},
        "residential_1_unit_lots": {str(k): int(v) for k, v in res.groupby("municipality").size().items()},
        "left_out_towns": LEFT_OUT,
        "sample_size": int(len(sample)),
        "rates": rates,
        "rates_by_town": {str(t): chester.match_rates(g) for t, g in sample.groupby("municipality")},
        "sample_by_type": sample["housing_type"].value_counts().to_dict(),
        "sample_by_zoning": {
            f"{t}:{z}": int(v) for (t, z), v in sample.groupby(["municipality", "zoning"], dropna=False).size().items()
        },
        "buildings_in_sample_by_source": sb["source"].value_counts().to_dict(),
        "property_type_by_type": {
            str(k): {c: int(v) for c, v in row.items() if v} for k, row in cross.iterrows() if str(k).startswith("R")
        },
        "zoning_codes_not_in_rule_file": sorted(
            {
                f"{f}:{z}"
                for z, f, k in zip(sample["zoning"], sample["rule_file"], sample["zoning_known"], strict=True)
                if isinstance(z, str) and not k
            }
        ),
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
    ap = argparse.ArgumentParser(prog="python -m pipeline.places.blair_county", description=__doc__.splitlines()[0])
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
