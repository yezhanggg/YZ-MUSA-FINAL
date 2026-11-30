"""Butler County place module: the pure helpers. No drive needed."""

from __future__ import annotations

import json
from pathlib import Path

import geopandas as gpd
import pandas as pd
from shapely.geometry import box

from pipeline import build_lots
from pipeline.lot import LOCAL_CRS
from pipeline.places import butler_county as butler
from pipeline.places import chester_county as chester

ROOT = Path(__file__).resolve().parents[1]


def test_towns_by_parcel_district() -> None:
    assert butler.town_of("CRANBERRY TOWNSHIP").rule_file == "pa_butler_cranberry"
    assert butler.town_of("ADAMS TOWNSHIP").rule_file == "pa_butler_adams"
    assert butler.town_of("MIDDLESEX TOWNSHIP").rule_file == "pa_butler_middlesex"
    for ward in range(1, 6):  # the parcel layer names Butler city by ward
        assert butler.town_of(f"BUTLER CITY WARD {ward}").rule_file == "pa_butler_butler_city"
    assert butler.town_of("BUTLER TOWNSHIP WARD 1") is None  # no rule file: not a lot town
    assert butler.town_of(" ") is None
    assert butler.town_of(None) is None
    assert "'BUTLER CITY WARD 5'" in butler.DISTRICT_SQL


def test_units_from_land_use_codes() -> None:
    assert butler.units_from("LRES") == 1
    assert butler.units_from(" MOD ") == 1  # modular home
    assert butler.units_from("DUPX") == 2
    assert butler.units_from("TRIX") == 3
    for code in ("COND", "APT", "TRR", "D-WL", "FARM", "AG1", "HSCM", "R/CM", "RESC", "VAC", "LOTB"):
        assert butler.units_from(code) is None, code
    assert butler.units_from(None) is None


def test_pins_lose_their_padding() -> None:
    assert butler.compact_pin("010-   S1-      A1-0000") == "010-S1-A1-0000"
    assert butler.compact_pin(None) == ""


def test_layer_codes_from_district_names() -> None:
    assert butler.layer_code("Rural Residential (R-1)") == "R-1"
    assert butler.layer_code("Residential Agricultural Low Density (RAL)") == "RAL"
    assert butler.layer_code("R-0") == "R-0"  # Butler city writes the bare code
    assert butler.layer_code("Commercial") == "Commercial"
    assert butler.layer_code(" ") is None
    assert butler.layer_code(None) is None
    assert butler.is_overlay("Personal Service Overlay")
    assert butler.is_overlay("Corridor CCD Overlay")
    assert not butler.is_overlay("Community Character District (CCD)")


def test_layer_codes_take_the_rule_file_spelling() -> None:
    names = {t.rule_file: chester.district_names(t.rule_file) for t in butler.TOWNS}
    assert butler.rule_code("R3", "pa_butler_adams", names) == "R-3M"
    assert butler.rule_code("R5", "pa_butler_adams", names) == "R-5B"
    assert butler.rule_code("R1", "pa_butler_adams", names) == "R-1"
    assert butler.rule_code("Commercial", "pa_butler_adams", names) == "C"
    assert butler.rule_code("R-0", "pa_butler_butler_city", names) == "R-O"
    assert butler.rule_code("AG-B", "pa_butler_middlesex", names) == "AG-B"
    assert butler.rule_code("PN", "pa_butler_cranberry", names) == "PN"  # not in the file: kept, then left out
    assert butler.rule_code(" ", "pa_butler_cranberry", names) is None
    for rf, aliases in butler.CODE_ALIASES.items():
        for target in aliases.values():
            assert target in names[rf], (rf, target)


def test_unmapped_districts_are_left_out() -> None:
    lots = pd.DataFrame(
        {
            "rule_file": ["pa_butler_cranberry", "pa_butler_cranberry", "pa_butler_adams", "pa_butler_middlesex"],
            "zoning": ["R-2", "PN", "R-5B", None],
        }
    )
    assert butler.unmapped(lots).tolist() == [False, True, False, True]


def test_adams_conditional_use_is_read_at_the_lot_size() -> None:
    lots = gpd.GeoDataFrame(
        {
            "rule_file": ["pa_butler_adams", "pa_butler_adams", "pa_butler_adams", "pa_butler_cranberry"],
            "zoning": ["RAL", "RAL", "R-1", "R-2"],
            "housing_type": ["single_family_detached"] * 4,
        },
        geometry=[box(0, 0, 300, 300), box(0, 0, 100, 100), box(0, 0, 300, 300), box(0, 0, 300, 300)],
        crs=butler.WORK_CRS,
    )
    # An acre or more in RAL: the Board's hardship finding (conditional use). Under an acre: no path.
    assert chester.conditional_use_mask(lots, by_lot_size=True).tolist() == [True, False, False, False]


def test_street_kinds() -> None:
    assert butler.street_kind("1", "I 79") == "expressway"
    assert butler.street_kind("4", "I 79") == "expressway"
    assert butler.street_kind("5", "ALLEY") == "alley"
    assert butler.street_kind("4", "STEIGHNER ALY") == "alley"
    assert butler.street_kind("7", "PARADISE LN") == "private"
    assert butler.street_kind("3", "S MAIN ST") == "street"
    assert butler.street_kind("6", "ROUTE 422 RAMP") == "ramp"
    assert butler.street_suffix("S MAIN ST") == "ST"
    assert butler.street_suffix("ALLEY") == ""


def test_owner_columns_are_dropped() -> None:
    df = pd.DataFrame(columns=["PIN", "Own1", "Paddr1", "Paddr2", "luc", "Legal2"])
    assert list(butler.drop_owner_columns(df).columns) == ["PIN", "luc", "Legal2"]
    for layer in butler.LAYERS:
        f = layer.fields.upper()
        assert "OWN" not in f and "PADDR" not in f and "SALE" not in f, layer.key


def test_towns_are_verified_and_registered() -> None:
    place = build_lots.get_place("butler_county")
    assert place.county_fips == butler.COUNTY_FIPS == "42019"
    assert LOCAL_CRS["butler_county"] == 2272 == int(butler.WORK_CRS.split(":")[1])
    assert "butler_county" in build_lots.STATS_CAVEATS
    index = json.loads((ROOT / "shared/rules/towns_index.json").read_text())
    by_file = {t["file"]: t for t in index["towns"]}
    assert len({butler.zoning_key(t) for t in butler.TOWNS}) == len(butler.TOWNS)
    for t in butler.TOWNS:
        assert t.rule_file in place.rule_files
        assert by_file[t.rule_file]["status"] == "verified", t.rule_file
        assert by_file[t.rule_file]["geoid"] == t.geoid, t.rule_file
        assert by_file[t.rule_file]["name"] == t.name, t.rule_file
        assert chester.district_names(t.rule_file), t.rule_file
    assert set(place.rule_files) == {t.rule_file for t in butler.TOWNS}
