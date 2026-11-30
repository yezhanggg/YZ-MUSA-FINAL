"""Blair County place module: the pure helpers. No drive needed."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
from pyproj import Proj

from pipeline import build_lots
from pipeline.lot import LOCAL_CRS
from pipeline.places import blair_county as blair
from pipeline.places import chester_county as chester

ROOT = Path(__file__).resolve().parents[1]


def test_towns_from_the_municipal_district() -> None:
    assert blair.town_of("01.03-05..-002.00-000").key == "altoona"
    assert blair.town_of(" 01.14-17..-068.00-000").key == "altoona"
    assert blair.town_of("14.00-05..-001.00-000") is None  # Logan township: left out
    assert blair.town_of("") is None
    assert blair.town_of(None) is None


def test_parcel_filter_and_left_out_towns() -> None:
    assert blair.DIST_SQL == "DIST_NUM = '01.'"
    assert "pa_blair_logan" in blair.LEFT_OUT
    assert all(t.rule_file not in blair.LEFT_OUT for t in blair.TOWNS)
    parcels = next(layer for layer in blair.LAYERS if layer.key == "parcels")
    fields = parcels.fields.split(",")
    for owner in ("FIRST_LINE", "LAST_LINE"):  # mailing lines are never requested
        assert owner not in fields
    assert "LIVING_AREA_SQFT" in fields


def test_leaseholds_are_dropped() -> None:
    assert not blair.is_leasehold("01.03-05..-002.00-000")
    assert blair.is_leasehold("01.08-01..-072.00-302")
    assert not blair.is_leasehold(None)


def test_units_from_property_type() -> None:
    assert blair.units_from("R", 1000) == 1
    assert blair.units_from(" r ", "1000") == 1
    assert blair.units_from("RA", 1000) is None  # residential apartments: no count
    assert blair.units_from("RO", 1000) is None  # outbuildings
    assert blair.units_from("R", 2000) is None
    assert blair.units_from("R", None) is None
    assert blair.units_from(None, 1000) is None


def test_sale_dates_are_month_first_text() -> None:
    assert blair.sale_date("6/21/2018") == pd.Timestamp("2018-06-21")
    assert blair.sale_date(" 12/4/2006 ") == pd.Timestamp("2006-12-04")
    assert blair.sale_date(None) is None
    assert blair.sale_date("") is None


def test_zoning_code_falls_back_to_the_name() -> None:
    assert blair.zoning_code("RN-A", "RN-A: RESIDENTIAL NEIGHBORHOOD A") == "RN-A"
    assert blair.zoning_code(" ", "RN-A: RESIDENTIAL NEIGHBORHOOD A") == "RN-A"  # two polygons lack the code
    assert blair.zoning_code(None, None) is None
    names = {"pa_blair_altoona": chester.district_names("pa_blair_altoona")}
    assert chester.rule_district("RN-B", "pa_blair_altoona", names) == "RN-B"
    assert chester.rule_district("RNA", "pa_blair_altoona", names) == "RN-A"
    assert chester.rule_district("RN-C", "pa_blair_altoona", names) == "RN-C"  # the file's fallback applies


def test_street_kinds() -> None:
    assert blair.street_kind("Alley", "Alley") == "alley"
    assert blair.street_kind("Local", "Alley") == "alley"
    assert blair.street_kind("Local", "Street") == "street"
    assert blair.street_kind("Secondary", "Avenue") == "street"
    assert blair.street_kind("Private", "Drive") == "private"
    assert blair.street_kind("Ramp", None) == "ramp"
    assert blair.street_kind("Primary", None) == "expressway"  # I-99
    assert blair.street_kind("Other", None) == "other"


def test_place_is_registered_in_pennsylvania_south() -> None:
    place = build_lots.get_place("blair_county")
    assert place.county_fips == blair.COUNTY_FIPS == "42013"
    assert place.crs == LOCAL_CRS["blair_county"] == 2272
    assert blair.WORK_CRS == "EPSG:2272"
    assert place.rule_files == tuple(t.rule_file for t in blair.TOWNS)
    assert "blair_county" in build_lots.STATS_CAVEATS
    # Why: Altoona is inside the South zone's band, where the scale error stays small.
    assert abs(Proj(2272).get_factors(-78.40, 40.51).areal_scale - 1) < 1e-4


def test_towns_match_the_index() -> None:
    index = json.loads((ROOT / "shared/rules/towns_index.json").read_text())
    rows = index["towns"] if isinstance(index, dict) and "towns" in index else index
    by_file = {r["file"]: r for r in (rows.values() if isinstance(rows, dict) else rows)}
    for t in blair.TOWNS:
        row = by_file[t.rule_file]
        assert row["status"] == "verified"
        assert row["geoid"] == t.geoid
        assert row["name"] == t.name
        assert t.key in blair.ZONING_FIELDS
        assert set(chester.district_names(t.rule_file)) >= {"RN-A", "RN-B"}
