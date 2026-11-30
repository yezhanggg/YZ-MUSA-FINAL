"""Westmoreland County place (pipeline/places/westmoreland_county.py). No drive needed."""

from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from pipeline import build_lots as bl
from pipeline import lot as lotmod
from pipeline.places import chester_county as chester
from pipeline.places import westmoreland_county as wc

ROOT = Path(__file__).resolve().parents[1]


def test_place_is_registered() -> None:
    place = bl.get_place("westmoreland_county")
    assert place.county_fips == wc.COUNTY_FIPS == "42129"
    assert place.crs == 2272 and wc.WORK_CRS == "EPSG:2272"
    assert lotmod.LOCAL_CRS["westmoreland_county"] == 2272
    assert place.rule_files == tuple(t.rule_file for t in wc.TOWNS)
    assert not place.share_cap_from_footprint  # no living area used
    assert bl.STATS_CAVEATS["westmoreland_county"]


def test_towns_are_verified_westmoreland_files() -> None:
    idx = json.loads((ROOT / "shared/rules/towns_index.json").read_text())
    by_file = {t["file"]: t for t in idx["towns"]}
    for t in wc.TOWNS:
        e = by_file[t.rule_file]
        assert e["status"] == "verified", t.rule_file
        assert e["county"] == "Westmoreland" and e["geoid"] == t.geoid
        assert e["name"] == t.name
    assert by_file["pa_westmoreland_north_huntingdon"]["status"] != "verified"
    assert set(wc.LEFT_OUT) | {t.rule_file for t in wc.TOWNS} == {
        f for f, e in by_file.items() if e["county"] == "Westmoreland"
    }


def test_hempfield_zoning_names_map_to_rule_file_codes() -> None:
    names = chester.district_names("pa_westmoreland_hempfield")
    assert wc.hempfield_code("Suburban Residential") == "SR"
    assert wc.hempfield_code("Rural Residential") == "RR"
    assert wc.hempfield_code("Village Residential") == "VR"
    assert wc.hempfield_code(" Agricultural ") == "A"
    assert wc.hempfield_code("Corridor Residential") == "CR"  # no row in the rule file: fallback path
    assert "CR" not in names and "TC-R" in names  # the layer has no TND overlay (TC-R)
    assert wc.hempfield_code("Regional Commercial") is None
    assert wc.hempfield_code("Highway Idustrial") is None
    assert wc.hempfield_code("Unknown") is None and wc.hempfield_code(None) is None
    mapped = {c for c in wc.HEMPFIELD_ZONING.values() if c}
    assert mapped - {"CR"} <= set(names)
    assert set(wc.RESIDENTIAL["pa_westmoreland_hempfield"]) == mapped | {"TC-R"}


def test_murrysville_codes_are_the_rule_file_spellings() -> None:
    names = {"pa_westmoreland_murrysville": chester.district_names("pa_westmoreland_murrysville")}
    for code in ("R-R", "R-1", "R-2", "R-3", "MU"):
        assert chester.rule_district(wc.murrysville_code(code), "pa_westmoreland_murrysville", names) == code
        assert wc.in_residential("pa_westmoreland_murrysville", code)
    assert wc.murrysville_code(" ") is None
    assert not wc.in_residential("pa_westmoreland_murrysville", "B")
    assert not wc.in_residential("pa_westmoreland_murrysville", "P-L")
    assert not wc.in_residential(None, "R-1")


def test_units_from_outlines() -> None:
    assert wc.units_from_outlines(1600, 1) == 1
    assert wc.units_from_outlines(1600, 3) == 1  # house, garage, barn
    assert wc.units_from_outlines(1600, 4) is None  # a park or a complex
    assert wc.units_from_outlines(250, 0) is None  # a shed only
    assert wc.units_from_outlines(12000, 1) is None  # apartment building, school or barn
    assert wc.units_from_outlines(np.nan, 0) is None  # no outline
    assert wc.units_from_outlines(None, 1) is None


def test_street_kinds() -> None:
    assert wc.street_kind("S1100") == "expressway"
    assert wc.street_kind("S1630") == "ramp"
    assert wc.street_kind("S1730") == "alley"
    assert wc.street_kind("S1740") == "private"
    assert wc.street_kind("S1710") == "walkway"
    assert wc.street_kind("S1400") == "street"
    assert wc.street_kind("S1200") == "street"
    assert wc.street_kind(None) == "other"


def test_housing_only_in_residential_districts() -> None:
    lots = gpd.GeoDataFrame(
        {
            "lot_id": ["a", "b", "c", "d"],
            "rule_file": ["pa_westmoreland_hempfield"] * 3 + ["pa_westmoreland_murrysville"],
            "zoning": ["SR", None, "SR", "B"],
        },
        geometry=[box(0, 0, 100, 100), box(200, 0, 300, 100), box(400, 0, 500, 100), box(600, 0, 700, 100)],
        crs=wc.WORK_CRS,
    )
    bldgs = gpd.GeoDataFrame(
        {
            "lot_id": ["a", "b", "c", "d"],
            "outline_id": [1, 2, 3, 4],
            "role": ["main"] * 4,
            "area_sqft": [1600.0, 1600.0, 100.0, 1600.0],
        },
        geometry=[box(10, 10, 50, 50), box(210, 10, 250, 50), box(410, 10, 420, 20), box(610, 10, 650, 50)],
        crs=wc.WORK_CRS,
    )
    out = wc.add_housing(lots, bldgs).set_index("lot_id")
    assert out.loc["a", "housing_type"] == "single_family_detached"
    assert pd.isna(out.loc["b", "housing_type"])  # no district
    assert pd.isna(out.loc["c", "housing_type"])  # a shed only
    assert pd.isna(out.loc["d", "housing_type"])  # business district


def test_owner_columns_dropped() -> None:
    df = pd.DataFrame(columns=["PARCELNO", "OWNER", "MAILCITY", "GNTR1", "STREET1", "Proposed_Z", "geometry"])
    assert list(wc.drop_owner_columns(df).columns) == ["PARCELNO", "Proposed_Z", "geometry"]
