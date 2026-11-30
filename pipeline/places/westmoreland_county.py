"""Westmoreland County lot data: download, build and check, for the towns with a verified rule file.

One place (`westmoreland_county`, county FIPS 42129). Each lot names its town's rule file in `rule_file`,
and pipeline/build_lots.py resolves the rules per lot with it. A town joins when its rule file is verified
in towns_index.json and the town's own public zoning and parcel layers (no token) name its districts the
way the rule file does (TOWNS, checked 2026-11-29). Two towns are built:

- Hempfield township (pa_westmoreland_hempfield, verified). Accessory apartment only in the TND overlay
  (TC-R), family only, by special exception (87-79). Outside the TND the code has no ADU text.
- Murrysville municipality (pa_westmoreland_murrysville, verified). No ADU text in the code: the
  resolver gives a use variance with the reason.

Left out (LEFT_OUT): Greensburg, Penn and North Huntingdon (reasons there).

    python -m pipeline.places.westmoreland_county download   # fetch each layer once
    python -m pipeline.places.westmoreland_county build      # lots, buildings, streets, alleys
    python -m pipeline.places.westmoreland_county check      # join test on random lots

County data. The county's own parcel and zoning services (PARCELS2, ZONING on its GIS server) say "Token
Required", and the county calls its GIS data an "enhanced electronic data set" outside the Right-to-Know
Law. Its public ArcGIS Online parcel items (WCPAGIS org) say that viewing, exporting or copying "should
only be performed by authorized Westmoreland County GIS/Tax Mapping employees". None of them is used.

Town layers (no license or terms stated on any of them, checked 2026-11-29):

- Hempfield: the township's "2025 Zoning Layer" (owner GTE.Hempfield, 2022 parcel outlines with the
  zoning district name of each parcel, edited 2026-09). Only the parcel number and the district name are
  requested. The layer also carries owner and mailing fields; they are never requested.
- Murrysville: the municipality's "ZONING" layer (district polygons, edited 2025-06) and its parcel layer
  "Murrysville Parcel Update" (MurrysvilleParcels_07132026). Only the parcel id is requested.

The town parcel layers are copies of the county tax parcels, and both carry the county assessor's fields
(land use code LCODE, living area SQFT, year built YRBLT: in Hempfield's 2018 "Hempfield_Twp_Zoning_WFL1"
layer and in Murrysville's parcel layers). Given the county's position on its data, no assessor field is
used: lots get their outline (the parcel geometry), the zoning district and Microsoft building outlines,
nothing else. So there is no land use code, unit count, living area, year built or site address.

House type from the outlines only (units_from_outlines): a lot in a residential district (RESIDENTIAL)
whose largest outline is a house sized building (MIN_HOUSE_SQFT to MAX_HOUSE_SQFT) and that has at most
MAX_BIG_BUILDINGS outlines of MIN_HOUSE_SQFT or more is read as one unit house, split into detached, twin
and row by shared walls (pipeline.places.allentown.wall_chains). Lots in commercial, industrial and public
districts are left out (a house cannot be told from a shop there). A duplex, a house converted to flats or
a house with a large barn as its largest building can be misread; housing_type_source says so.

Zoning names (Hempfield). The layer writes district names; HEMPFIELD_ZONING maps them to the codes of the
rule file, which follow the ordinance (Chapter 87 Table 3 and Table 4, 87-18, district columns A, RR, SR,
CR and VR). Corridor Residential (CR) has no row in the rule file: its lots keep CR and take the file's
fallback path. The rule file's TC-R (Traditional Neighborhood Development overlay, 87-71 to 87-79, the
only place with an accessory apartment) is not drawn in the layer, so no lot reads TC-R.

Other sources: Microsoft Global ML Building Footprints (outlines; their model heights are kept apart, not
used), Census TIGER/Line 2025 roads (MTFCC class, S1730 alley), OSM alleys, 2020 ZCTAs for the ZIP, FEMA
NFHL flood areas, Census county subdivisions for the town outlines.

CRS: EPSG:2272 (Pennsylvania South). The towns lie at 40.19 to 40.53 N, between the South zone's standard
parallels (39 56' and 40 58').
"""

from __future__ import annotations

import argparse
import json
import time
import zipfile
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
from pipeline.places import erie_county as erie
from pipeline.places import montgomery_county as mont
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

PLACE = "westmoreland_county"
COUNTY_FIPS = "42129"
WORK_CRS = "EPSG:2272"  # NAD83 / Pennsylvania South (ftUS). Lengths and areas in feet

HEMPFIELD = "https://services9.arcgis.com/X5KRYRBToIX6LhWs/arcgis/rest/services"
MURRYSVILLE = "https://services6.arcgis.com/O4J9pHQQ3ZSctu4U/arcgis/rest/services"
COUSUB = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/22"
ZCTA = chester.TIGERWEB
NFHL = pgh.NFHL
MSFT_INDEX = pgh.MSFT_INDEX
TIGER_ROADS = "https://www2.census.gov/geo/tiger/TIGER2025/ROADS/tl_2025_42129_roads.zip"

LIC_HEMPFIELD = (
    "Hempfield Township ArcGIS Online (owner GTE.Hempfield), public layer. No license, terms or use constraint "
    "stated on the item or the service (checked 2026-11-29)"
)
LIC_MURRYSVILLE = (
    "Municipality of Murrysville ArcGIS Online (owner Municipality_of_Murrysville), public layer. No license, "
    "terms or use constraint stated on the item or the service (checked 2026-11-29)"
)
LIC_FEMA = "FEMA NFHL, US federal government data (public domain)"
LIC_CENSUS = "US Census Bureau TIGERweb and TIGER/Line, US government work (public domain)"
LIC_MSFT = "ODbL (Microsoft Global ML Building Footprints)"
LIC_OSM = erie.LIC_OSM


@dataclass(frozen=True)
class Town:
    key: str  # short name used in layer keys
    name: str  # Census name
    geoid: str
    rule_file: str
    adu_path: bool  # the code names an ADU-like use (False: not addressed, a use variance)


# Verified rule files (towns_index.json, checked 2026-11-29), largest first.
TOWNS: tuple[Town, ...] = (
    Town("hempfield", "Hempfield township", "4212933792", "pa_westmoreland_hempfield", True),
    Town("murrysville", "Murrysville municipality", "4212952432", "pa_westmoreland_murrysville", False),
)
LEFT_OUT: dict[str, str] = {
    "pa_westmoreland_greensburg": (
        "no usable public parcel layer: the only public Greensburg parcels and the zoning-by-parcel layer are "
        "the county's own ArcGIS Online items (WCPAGIS org), whose terms limit viewing, exporting and copying to "
        "county GIS/Tax Mapping staff; the county's parcel and zoning services need a token"
    ),
    "pa_westmoreland_penn": (
        "no township-published parcel or zoning layer: the only public one (Penn_Twp_AGOL, a GIS vendor's demo "
        "organization, May 2023) predates Ord. No. 973-2025, which amended the industrial district the rule file "
        "calls LICD, and names it 'Industrial Commerce'"
    ),
    "pa_westmoreland_north_huntingdon": "rule file drafted, not verified",
}
GEOID_SQL = ",".join(f"'{t.geoid}'" for t in TOWNS)
# Lon/lat box around both towns (Hempfield 40.19 to 40.38 N, Murrysville 40.40 to 40.53 N).
TOWNS_BBOX = (-79.74, 40.18, -79.45, 40.53)

# Hempfield zoning layer names (Proposed_Z, alias "Zoning") to the rule file's codes. The codes are the
# ordinance's district columns (Chapter 87, 87-18 Table 3 and Table 4: A, RR, SR, CR, VR). Districts that
# are not residential are left out of the lots (None).
HEMPFIELD_ZONING: dict[str, str | None] = {
    "Agricultural": "A",
    "Rural Residential": "RR",
    "Suburban Residential": "SR",
    "Village Residential": "VR",
    "Corridor Residential": "CR",  # no row in the rule file: the file's fallback path
    "Neighborhood Commercial": None,
    "Local Commercial": None,
    "Regional Commercial": None,
    "Light Industrial": None,
    "Highway Idustrial": None,  # sic, the layer's coded value for Highway Industrial
    "Institutional": None,
}
# Districts whose lots are kept, per rule file. Murrysville writes the code's own spellings (ZONINGP).
RESIDENTIAL: dict[str, tuple[str, ...]] = {
    "pa_westmoreland_hempfield": ("A", "RR", "SR", "VR", "CR", "TC-R"),
    "pa_westmoreland_murrysville": ("R-R", "R-1", "R-2", "R-3", "MU"),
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


LAYERS: tuple[Layer, ...] = (
    Layer(
        "town_boundaries",
        COUSUB,
        LIC_CENSUS,
        "GEOID,NAME",
        where=f"GEOID in ({GEOID_SQL})",
        note="Census county subdivisions of the towns",
    ),
    Layer(
        "parcels_hempfield",
        f"{HEMPFIELD}/2025_Zoning_Layer/FeatureServer/0",
        LIC_HEMPFIELD,
        "PARCELNO,Parcel_Id,Proposed_Z",
        note="Hempfield Township '2025 Zoning Layer' (layer Parcel_2022: 'Updated zoning map from 2018-2025'). "
        "Parcel outlines with the zoning district name (Proposed_Z). Owner, mailing and assessor fields are "
        "not requested",
    ),
    Layer(
        "parcels_murrysville",
        f"{MURRYSVILLE}/Murrysville_Parcel_Update/FeatureServer/0",
        LIC_MURRYSVILLE,
        "PARCELID",
        note="Municipality of Murrysville parcel layer MurrysvilleParcels_07132026. Only the parcel id is "
        "requested: owner, mailing and assessor fields are not",
    ),
    Layer(
        "zoning_murrysville",
        f"{MURRYSVILLE}/ZONING/FeatureServer/0",
        LIC_MURRYSVILLE,
        "ZONINGP",
        note="Municipality of Murrysville zoning districts (ZONINGP: R-R, R-1, R-2, R-3, MU, B, P-L)",
    ),
    Layer(
        "zcta",
        ZCTA,
        LIC_CENSUS,
        "ZCTA5,GEOID",
        bbox=TOWNS_BBOX,
        note="2020 Census ZIP Code Tabulation Areas touching the towns box",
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
NOT_USED = {
    "Westmoreland County GIS PARCELS2 and ZONING services": "Token Required; the county calls its GIS data an "
    "'enhanced electronic data set' outside the Right-to-Know Law",
    "https://services.arcgis.com/ovPvGwAAJ4YassIM/arcgis/rest/services/GreensburgParcels/FeatureServer": "county "
    "tax parcels (WCPAGIS org); terms: viewing, exporting or copying only by county GIS/Tax Mapping employees",
    f"{HEMPFIELD}/Hempfield_Twp_Zoning_WFL1/FeatureServer/4": "Hempfield 2018 parcels with the county assessor "
    "fields (LCODE, SQFT, YRBLT); not used given the county's position on its data",
    "assessor fields of the town parcel layers (LCODE, SQFT, YRBLT, SITUS, values, owner and mailing)": "never "
    "requested",
    f"{MURRYSVILLE}/overlay/FeatureServer/0": "overlay codes O and Y with no legend; the rule file names no overlay",
}


# ---------------------------------------------------------------- download


def record_source(key: str, entry: dict[str, Any]) -> None:
    common.record_source(PLACE, key, entry)


def drop_owner_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Owner and mailing columns are never requested; this drops any that a server sends anyway."""
    bad = ("OWN", "MAIL", "GRANTEE", "GRANTOR", "TAXPAYER", "GNTR", "NAMECARD", "STREET1", "STREET2")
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


def fetch_tiger_roads(out: Path, boundary: Path) -> int:
    """Census TIGER/Line 2025 roads of the county, cut to the towns with a 1,000 ft margin."""
    local = out.parent / Path(TIGER_ROADS).name
    if not local.exists():
        common.download_file(TIGER_ROADS, local)
    with zipfile.ZipFile(local) as zf:
        bad = [n for n in zf.namelist() if n.startswith("/") or ".." in n]
        if bad:
            raise RuntimeError(f"unexpected paths in {local.name}: {bad}")
    roads = gpd.read_file(f"zip://{local}").to_crs(WORK_CRS)
    towns = gpd.read_file(boundary).to_crs(WORK_CRS).union_all().buffer(1000.0)
    roads = roads[roads.intersects(towns)].reset_index(drop=True)
    write_gpkg(roads.to_crs(LONLAT), out)
    local.unlink(missing_ok=True)
    return len(roads)


def fetch_osm_alleys(out: Path) -> tuple[int, str, str]:
    import requests

    w, s, e, n = TOWNS_BBOX
    q = erie.OSM_QUERY.format(s=s, w=w, n=n, e=e)
    err: Exception | None = None
    for url in erie.OVERPASS_MIRRORS:
        try:
            r = common.session(erie.OSM_USER_AGENT).post(url, data={"data": q}, timeout=300)
            r.raise_for_status()
            data = r.json()
        except (requests.RequestException, ValueError) as ex:
            err = ex
            continue
        write_gpkg(erie.osm_alley_frame(data["elements"]), out)
        return len(data["elements"]), str((data.get("osm3s") or {}).get("timestamp_osm_base")), url
    raise RuntimeError(f"no Overpass instance answered: {err}")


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
        record_source(
            layer.key,
            common.source_entry(
                layer.url, layer.license, n, out, layer.note, flt, extra=meta | {"fields": layer.fields}
            ),
        )
    boundary = root / "town_boundaries.gpkg"
    if not wanted or "streets_tiger" in wanted:
        out = root / "streets_tiger.gpkg"
        if out.exists():
            print("skip streets_tiger (have it)")
        else:
            print("get streets_tiger", flush=True)
            n = fetch_tiger_roads(out, boundary)
            record_source(
                "streets_tiger",
                common.source_entry(
                    TIGER_ROADS,
                    LIC_CENSUS,
                    n,
                    out,
                    "TIGER/Line 2025 all roads of Westmoreland County (MTFCC class), cut to the towns plus 1,000 ft",
                    "towns + 1000 ft",
                ),
            )
    if not wanted or "osm_alleys" in wanted:
        out = root / "osm_alleys.gpkg"
        if out.exists():
            print("skip osm_alleys (have it)")
        else:
            print("get osm_alleys", flush=True)
            n, stamp, url = fetch_osm_alleys(out)
            record_source(
                "osm_alleys",
                common.source_entry(
                    url,
                    LIC_OSM,
                    n,
                    out,
                    "OSM highway=service ways tagged service=alley in the towns box",
                    f"box {TOWNS_BBOX}",
                    {"osm_data_timestamp": stamp},
                ),
            )
    if not wanted or "footprints_msft" in wanted:
        out = root / "footprints_msft.gpkg"
        if out.exists():
            print("skip footprints_msft (have it)")
        else:
            print("get footprints_msft", flush=True)
            n = fetch_msft(out, boundary)
            record_source(
                "footprints_msft",
                common.source_entry(MSFT_INDEX, LIC_MSFT, n, out, "Zoom 9 quadkey tiles clipped to the towns"),
            )
    record_source("imagery", IMAGERY)
    record_source(
        "towns",
        {
            "towns": [t.__dict__ for t in TOWNS],
            "left_out": LEFT_OUT,
            "hempfield_zoning_names": HEMPFIELD_ZONING,
            "not_used": NOT_USED,
            "note": "Towns built and their rule files. No assessor field of any layer is used",
        },
    )


# ---------------------------------------------------------------- build helpers

HOUSING_TYPES = pgh.HOUSING_TYPES
MIN_ZONING_SHARE = 0.5
MIN_HOUSE_SQFT = 400.0  # a smaller largest outline is a garage or shed: no house on the lot
MAX_HOUSE_SQFT = 5000.0  # a larger largest outline is an apartment, school, church, shop or barn
MAX_BIG_BUILDINGS = 3  # more outlines of MIN_HOUSE_SQFT or more: a park, a complex or a farmstead

_T0 = time.time()


def step(msg: str) -> None:
    print(f"[{time.time() - _T0:7.1f}s] {msg}", flush=True)


def read_layer(key: str) -> gpd.GeoDataFrame:
    return common.read_layer(PLACE, key, WORK_CRS)


def town(rule_file: str) -> Town:
    return next(t for t in TOWNS if t.rule_file == rule_file)


def hempfield_code(name: Any) -> str | None:
    """Rule file code of a Hempfield zoning layer name (HEMPFIELD_ZONING). Unknown names give None."""
    if not isinstance(name, str):
        return None
    return HEMPFIELD_ZONING.get(name.strip())


def murrysville_code(code: Any) -> str | None:
    if not isinstance(code, str) or not code.strip():
        return None
    return code.strip().upper()


def _clean_pin(s: pd.Series) -> pd.Series:
    out = s.astype("string").str.strip()
    return out.where(out.notna() & (out != ""))


def drop_stacked(p: gpd.GeoDataFrame, name: str) -> gpd.GeoDataFrame:
    """Parcels drawn on another parcel's exact outline (condominium units) are left out."""
    stacked = p.geometry.normalize().to_wkb().duplicated(keep=False).to_numpy()
    if stacked.any():
        step(f"{name}: left out {int(stacked.sum())} parcels stacked on another parcel's outline")
    return p[~stacked].reset_index(drop=True)


def load_parcels() -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """Parcels of both towns, one row per parcel id (pieces merged), and the Hempfield parcel pieces with
    their zoning name (the zoning layer of Hempfield is its parcel layer)."""
    h = read_layer("parcels_hempfield")
    h["pin"] = _clean_pin(h["Parcel_Id"]).fillna(_clean_pin(h["PARCELNO"]))
    h = h[h["pin"].notna()].copy()
    h["geometry"] = h.geometry.make_valid()
    h_pieces = h[["pin", "Proposed_Z", "geometry"]].copy()
    h = h.dissolve(by="pin", as_index=False, aggfunc={"PARCELNO": "first"})
    h["rule_file"] = "pa_westmoreland_hempfield"
    m = read_layer("parcels_murrysville")
    m["pin"] = _clean_pin(m["PARCELID"])
    m = m[m["pin"].notna()].copy()
    m["geometry"] = m.geometry.make_valid()
    m = m.dissolve(by="pin", as_index=False)
    m["rule_file"] = "pa_westmoreland_murrysville"
    parts = []
    for p in (h, m):
        p = p[["pin", "rule_file", "geometry"]]
        parts.append(drop_stacked(gpd.GeoDataFrame(p, geometry="geometry", crs=WORK_CRS), p["rule_file"].iloc[0]))
    out = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), geometry="geometry", crs=WORK_CRS)
    out = out[~out.geometry.is_empty].copy()
    out["lot_id"] = COUNTY_FIPS + "-" + out["pin"].astype(str)
    out = out.drop_duplicates("lot_id").reset_index(drop=True)
    out["municipality"] = [town(f).name for f in out["rule_file"]]
    out["address"] = pd.Series(pd.NA, index=out.index, dtype="string")  # no site address used
    cols = ["lot_id", "pin", "address", "municipality", "rule_file"]
    return gpd.GeoDataFrame(out[[*cols, "geometry"]], geometry="geometry", crs=WORK_CRS), h_pieces


def add_zoning(lots: gpd.GeoDataFrame, h_pieces: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """District code (rule file spelling) of each lot, from the largest overlap with its town's layer."""
    names = {t.rule_file: chester.district_names(t.rule_file) for t in TOWNS}
    parts = []
    hs = lots[lots["rule_file"] == "pa_westmoreland_hempfield"]
    hz = h_pieces[h_pieces["Proposed_Z"].notna()]
    hz = hz.assign(geometry=common.polygons_only(hz.geometry.to_numpy()))
    hz = hz[~hz.geometry.is_empty]
    if not hs.empty and not hz.empty:
        z = largest_overlap(hs, hz, "lot_id", ["Proposed_Z"])
        z["zoning"] = [hempfield_code(n) for n in z["Proposed_Z"]]
        parts.append(z.rename(columns={"Proposed_Z": "zoning_name"}).assign(zoning_layer_code=z["Proposed_Z"]))
    ms = lots[lots["rule_file"] == "pa_westmoreland_murrysville"]
    mz = read_layer("zoning_murrysville")
    mz["geometry"] = common.polygons_only(mz.geometry.make_valid().to_numpy())
    mz = mz[~mz.geometry.is_empty & mz["ZONINGP"].notna()]
    if not ms.empty and not mz.empty:
        z = largest_overlap(ms, mz, "lot_id", ["ZONINGP"])
        z["zoning"] = [
            chester.rule_district(murrysville_code(c), "pa_westmoreland_murrysville", names) for c in z["ZONINGP"]
        ]
        parts.append(z.rename(columns={"ZONINGP": "zoning_layer_code"}).assign(zoning_name=z["ZONINGP"]))
    z = pd.concat(parts, ignore_index=True).rename(columns={"share": "zoning_share"})
    out = lots.drop(columns=[c for c in ("zoning", "zoning_share", "zoning_name", "zoning_layer_code") if c in lots])
    out = out.merge(z, on="lot_id", how="left")
    out["zoning"] = out["zoning"].astype("string").str.strip()
    out.loc[out["zoning_share"] < MIN_ZONING_SHARE, "zoning"] = pd.NA
    out["zoning_split"] = out["zoning_share"] < 0.9
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


def in_residential(rule_file: Any, zoning: Any) -> bool:
    if not isinstance(rule_file, str) or not isinstance(zoning, str):
        return False
    return zoning in RESIDENTIAL.get(rule_file, ())


def join_lot_layers(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    out = lots.copy()
    step("ZIP")
    zcta = read_layer("zcta")
    out["zip"] = common.first_value(common.values_at_points(out, zcta, "lot_id", "ZCTA5")).to_numpy()
    out["zip"] = out["zip"].astype("string").str.strip().str.slice(0, 5)
    out["overlays"] = pd.Series(pd.NA, index=out.index, dtype="string")
    flood = read_layer("flood_nfhl")
    flood = flood[flood["SFHA_TF"].astype(str).str.upper() == "T"]
    step("flag flood")
    share = coverage_share(out, flood, "lot_id")
    out["flood_share"] = share.reindex(out["lot_id"]).to_numpy().round(4)
    out["flood_zone"] = names_at_points(out, flood, "lot_id", "FLD_ZONE").to_numpy()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=lots.crs)


def load_buildings(lots_all: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Microsoft outlines on lots. No building height in the data (the Microsoft model heights are kept in
    height_msft_ft and not used)."""
    msft = read_layer("footprints_msft")[["height_m", "geometry"]].assign(source="msft")
    msft["geometry"] = msft.geometry.make_valid()
    msft["height_msft_ft"] = (msft.pop("height_m") * 3.28084).round(1)
    msft = msft[msft.geometry.area > 1.0]
    msft["height_ft"] = np.nan
    msft["height_source"] = None
    step(f"buildings: {len(msft)} msft outlines")
    bldgs = assign_buildings(gpd.GeoDataFrame(msft, geometry="geometry", crs=WORK_CRS), lots_all)
    bldgs = bldgs[bldgs["lot_id"].notna()]
    return pgh.add_roles(bldgs)


def units_from_outlines(main_sqft: Any, n_big: Any) -> int | None:
    """One unit when the lot's largest outline is house sized and the lot has few large outlines."""
    try:
        f, n = float(main_sqft), int(n_big)
    except (TypeError, ValueError):
        return None
    if np.isnan(f) or f < MIN_HOUSE_SQFT or f > MAX_HOUSE_SQFT or n > MAX_BIG_BUILDINGS:
        return None
    return 1


def add_housing(lots: gpd.GeoDataFrame, bldgs: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    out = lots.copy()
    mains = bldgs[bldgs["role"] == "main"]
    chain = abe.wall_chains(mains)
    out["wall_chain"] = out["lot_id"].map(chain)
    foot = mains.groupby("lot_id")["area_sqft"].max()
    big = bldgs[bldgs["area_sqft"] >= MIN_HOUSE_SQFT].groupby("lot_id").size()
    out["_foot"] = out["lot_id"].map(foot)
    out["_big"] = out["lot_id"].map(big).fillna(0)
    res = [in_residential(f, z) for f, z in zip(out["rule_file"], out["zoning"], strict=True)]
    out["units"] = [
        units_from_outlines(f, n) if r else None for f, n, r in zip(out["_foot"], out["_big"], res, strict=True)
    ]
    out["housing_type"] = [
        abe.housing_type(None if u is None or pd.isna(u) else int(u), None if pd.isna(c) else int(c))
        for u, c in zip(out["units"], out["wall_chain"], strict=True)
    ]
    out["housing_type_source"] = "outlines+residential_district (1 unit assumed)"
    return out.drop(columns=["_foot", "_big"])


def street_kind(mtfcc: Any) -> str:
    """TIGER MAF/TIGER feature class to a street kind."""
    c = str(mtfcc or "").strip().upper()
    if c == "S1100":
        return "expressway"
    if c == "S1630":
        return "ramp"
    if c == "S1730":
        return "alley"
    if c in ("S1500", "S1740", "S1750", "S1780"):
        return "private"
    if c in ("S1710", "S1720", "S1820", "S1830"):
        return "walkway"
    if c in ("S1200", "S1400", "S1640"):
        return "street"
    return "other"


def prepare_streets() -> gpd.GeoDataFrame:
    s = read_layer("streets_tiger")
    name = s["FULLNAME"].astype("string").fillna("")
    s["name"] = name.str.split().str.join(" ")
    s["st_type"] = name.str.split().str[-1].fillna("").str.upper()
    s["kind"] = [street_kind(c) for c in s["MTFCC"]]
    s = s.rename(columns={"MTFCC": "road_class"})
    out = s[["name", "st_type", "kind", "road_class", "geometry"]].copy()
    return gpd.GeoDataFrame(out, geometry="geometry", crs=WORK_CRS)


def prepare_alleys() -> gpd.GeoDataFrame:
    path = raw_dir(PLACE) / "osm_alleys.gpkg"
    if not path.exists():
        return gpd.GeoDataFrame({"name": [], "st_type": [], "kind": []}, geometry=[], crs=WORK_CRS)
    a = read_layer("osm_alleys")
    if a.empty or "service" not in a.columns:
        return gpd.GeoDataFrame({"name": [], "st_type": [], "kind": []}, geometry=[], crs=WORK_CRS)
    a = a[a["service"].astype(str).str.lower() == "alley"]
    out = gpd.GeoDataFrame(
        {"name": a["name"].to_numpy(), "st_type": "", "kind": "alley", "osm_id": a["osm_id"].to_numpy()},
        geometry=a.geometry.to_numpy(),
        crs=WORK_CRS,
    )
    return out.reset_index(drop=True)


BUILDING_KEEP = [*chester.BUILDING_KEEP[:-1], "height_msft_ft", "geometry"]


def zoning_dates() -> dict[str, Any]:
    """The town layers' last data edit, as SOURCES.json recorded it on download."""
    src = read_sources(PLACE)

    def when(key: str) -> Any:
        return (src.get(key) or {}).get("layer_data_date")

    return {
        "Hempfield township": {
            "rule_file": "pa_westmoreland_hempfield",
            "layer": "2025 Zoning Layer",
            "last_edited": when("parcels_hempfield"),
        },
        "Murrysville municipality": {
            "rule_file": "pa_westmoreland_murrysville",
            "layer": "ZONING",
            "last_edited": when("zoning_murrysville"),
        },
    }


def residential(lots: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    return lots[lots["housing_type"].isin(HOUSING_TYPES) & lots["rule_file"].notna()]


def town_lots() -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """(parcels, buildings, parcels with zoning and house type)."""
    parcels, h_pieces = load_parcels()
    parcels = add_geometry_columns(parcels)
    step(f"{len(parcels)} parcels; zoning")
    parcels = add_zoning(parcels, h_pieces)
    step("buildings")
    bldgs = load_buildings(parcels)
    step("house type")
    return parcels, bldgs, add_housing(parcels, bldgs)


def build() -> None:
    out_dir = processed_dir(PLACE, create=True)
    parcels, bldgs, lots = town_lots()
    lots = residential(lots).reset_index(drop=True)
    step(f"{len(parcels)} parcels, {len(lots)} lots with one unit houses in residential districts")
    lots = join_lot_layers(lots)
    lots = mont.drop_conditional_use(lots)
    bldgs = bldgs[bldgs["lot_id"].isin(lots["lot_id"])].reset_index(drop=True)
    lots = pgh.summarize_buildings(lots, bldgs)
    publish_tables({out_dir / "lots.parquet": lots, out_dir / "buildings.parquet": bldgs[BUILDING_KEEP]})
    streets = prepare_streets()
    publish_parquet(streets, out_dir / "streets.parquet")
    alleys = prepare_alleys()
    if alleys.empty:
        print("no OSM alleys: no alleys.parquet written")
    else:
        publish_parquet(alleys, out_dir / "alleys.parquet")
    (out_dir / "zoning_dates.json").write_text(json.dumps(zoning_dates(), indent=2) + "\n")
    print(f"wrote {len(lots)} lots, {len(bldgs)} buildings, {len(streets)} streets, {len(alleys)} alleys to {out_dir}")
    print(lots.groupby(["municipality", "housing_type"]).size().to_string())
    print(lots.groupby(["municipality", "zoning"], dropna=False).size().to_string())


def check(n: int = 1000, seed: int = 2026) -> dict[str, Any]:
    parcels, bldgs, lots = town_lots()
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
    by_zone = parcels.groupby(["municipality", parcels["zoning_name"].fillna("none")]).size()
    kept = res.groupby(["municipality", res["zoning"].fillna("none")]).size()
    report = {
        "date": date.today().isoformat(),
        "seed": seed,
        "town_parcels": {str(k): int(v) for k, v in parcels.groupby("municipality").size().items()},
        "parcels_by_zoning_name": {f"{m}:{z}": int(v) for (m, z), v in by_zone.items()},
        "residential_1_unit_lots": {str(k): int(v) for k, v in res.groupby("municipality").size().items()},
        "lots_by_zoning": {f"{m}:{z}": int(v) for (m, z), v in kept.items()},
        "residential_by_type": {
            f"{m}:{h}": int(v) for (m, h), v in res.groupby(["municipality", "housing_type"]).size().items()
        },
        "sample_size": int(len(sample)),
        "rates": chester.match_rates(sample),
        "rates_by_town": {str(t): chester.match_rates(g) for t, g in sample.groupby("municipality")},
        "sample_by_type": sample["housing_type"].value_counts().to_dict(),
        "zoning_codes_not_in_rule_file": sorted(
            {
                f"{f}:{z}"
                for z, f, k in zip(sample["zoning"], sample["rule_file"], sample["zoning_known"], strict=True)
                if isinstance(z, str) and not k
            }
        ),
        "zoning_dates": zoning_dates(),
        "left_out": LEFT_OUT,
    }
    out = processed_dir(PLACE, create=True) / "join_check.json"
    out.write_text(json.dumps(report, indent=2, default=str))
    print(json.dumps(report, indent=2, default=str))
    return report


def sources() -> dict[str, Any]:
    return read_sources(PLACE)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog=f"python -m pipeline.places.{PLACE}", description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("download", help="fetch raw layers (skips files already present)")
    d.add_argument("--only", nargs="*", help="layer keys to fetch")
    sub.add_parser("build", help="build lots.parquet, buildings.parquet, streets.parquet and alleys.parquet")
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
