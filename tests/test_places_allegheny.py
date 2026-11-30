"""Allegheny County suburbs place module: the pure helpers and the registry. No drive needed, except the last test
(skipped without a built allegheny_county)."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pandas as pd
import pytest

from pipeline import build_lots
from pipeline.lot import LOCAL_CRS
from pipeline.paths import data_root
from pipeline.places import allegheny_county as alle
from pipeline.places import chester_county as chester
from pipeline.places import pittsburgh as pgh

ROOT = Path(__file__).resolve().parents[1]


def test_towns_by_municipality_code() -> None:
    assert alle.town_of(934).rule_file == "pa_allegheny_penn_hills"
    assert alle.town_of("926").rule_file == "pa_allegheny_mount_lebanon"
    assert alle.town_of(" 879 ").rule_file == "pa_allegheny_monroeville"
    assert alle.town_of(935).rule_file == "pa_allegheny_pine"  # Pine: in since 2026-11-29
    assert alle.town_of(927) is None  # McCandless: left out (LEFT_OUT)
    assert alle.town_of(120) is None  # a city ward: the pittsburgh place
    assert alle.town_of(None) is None
    assert {"pa_allegheny_mccandless", "pa_allegheny_harrison"} <= set(alle.LEFT_OUT)


def test_no_town_is_a_city_ward() -> None:
    assert all(not 101 <= t.municode <= 132 for t in alle.TOWNS)
    assert all(t.geoid.startswith("42003") and len(t.geoid) == 10 for t in alle.TOWNS)


def test_rule_files_are_verified_and_registered() -> None:
    index = json.loads((ROOT / "shared/rules/towns_index.json").read_text())
    rows = index["towns"] if isinstance(index, dict) else index
    by_file = {r["file"]: r for r in rows}
    place = build_lots.PLACES["allegheny_county"]
    assert place.county_fips == build_lots.PLACES["pittsburgh"].county_fips == "42003"
    assert LOCAL_CRS["allegheny_county"] == place.crs == 2272
    assert set(place.rule_files) == {t.rule_file for t in alle.TOWNS}
    for t in alle.TOWNS:
        assert by_file[t.rule_file]["status"] == "verified"
        assert by_file[t.rule_file]["geoid"] == t.geoid
        assert by_file[t.rule_file]["name"] == t.name
    assert set(alle.ZONING_FIELDS) >= {t.key for t in alle.TOWNS}


def test_layer_codes_take_the_rule_file_spelling() -> None:
    names = {t.rule_file: chester.district_names(t.rule_file) for t in alle.TOWNS}
    assert chester.rule_district("R1A", "pa_allegheny_penn_hills", names) == "R-1A"
    assert chester.rule_district("R2", "pa_allegheny_mount_lebanon", names) == "R-2"
    assert chester.rule_district("R-T", "pa_allegheny_bethel_park", names) == "R-T"
    assert chester.rule_district("R-1A", "pa_allegheny_moon", names) == "R-1A"
    assert chester.rule_district("E-1", "pa_allegheny_pine", names) == "E-1"


def test_unmapped_districts_are_left_out() -> None:
    lots = pd.DataFrame(
        {
            "rule_file": [
                "pa_allegheny_penn_hills",
                "pa_allegheny_penn_hills",
                "pa_allegheny_mount_lebanon",
                "pa_allegheny_pine",
            ],
            "zoning": ["R-1", "R4", "R-5", None],
        }
    )
    assert alle.unmapped(lots).tolist() == [False, True, True, True]


def test_monroeville_conditional_use_districts_are_left_out() -> None:
    lots = pd.DataFrame(
        {
            "rule_file": ["pa_allegheny_monroeville"] * 2 + ["pa_allegheny_pine"],
            "zoning": ["R-1", "R-2", "R-1"],
            "housing_type": ["single_family_detached"] * 3,
            "lot_area_sqft": [9000.0, 9000.0, 20000.0],
        }
    )
    assert chester.conditional_use_mask(lots).tolist() == [False, True, False]


def test_assessments_keep_the_towns_and_no_owner_columns() -> None:
    raw = pd.DataFrame(
        {
            "PARID": ["A", "B", "C"],
            "MUNICODE": ["934", "120", "926"],
            "OWNERDESC": ["REGULAR", "REGULAR", "REGULAR"],
            "CHANGENOTICEADDRESS1": ["x", "y", "z"],
            "PROPERTYHOUSENUM": ["1", "2", "3"],
            "PROPERTYADDRESS": ["MAIN ST", "OAK ST", "PINE RD"],
            "USEDESC": ["SINGLE FAMILY", "SINGLE FAMILY", "TWO FAMILY"],
            "SALEDATE": ["01-02-2020", "", ""],
        }
    )
    out = alle.clean_assessments(raw)
    assert out["pin"].tolist() == ["A", "C"]
    assert not any("CHANGENOTICE" in c.upper() or "MAIL" in c.upper() for c in out.columns)
    assert out["address"].tolist() == ["1 MAIN ST", "3 PINE RD"]


def test_lot_ids_share_the_pittsburgh_form() -> None:
    assert pgh.lot_id_from_pin(pd.Series([" 0400a00100000000"])).tolist() == ["42003-0400A00100000000"]


def _split_lists() -> tuple[set[str], set[str]]:
    text = (ROOT / "app/src/lib/lot/countySplits.ts").read_text()

    def codes(name: str) -> set[str]:
        body = re.search(rf"const {name}: readonly string\[\] = \[(.*?)\];", text, re.S)
        assert body, name
        return {f"42003{c}" for c in re.findall(r"'(\d{6})'", body.group(1))}

    return codes("ALLEGHENY_COUNTY_TRACTS"), codes("SHARED_WITH_PITTSBURGH")


def test_app_split_lists_match_the_builds_on_disk() -> None:
    lots = data_root() / "lots"
    a, p = lots / "allegheny_county" / "manifest.json", lots / "pittsburgh" / "manifest.json"
    if not (a.exists() and p.exists()):
        pytest.skip("no allegheny_county and pittsburgh builds on this machine")
    alle_tracts = set(json.loads(a.read_text())["tracts"])
    pgh_tracts = set(json.loads(p.read_text())["tracts"])
    tracts, shared = _split_lists()
    assert tracts == alle_tracts
    assert shared == alle_tracts & pgh_tracts
