"""Lot file builder: one validated lot record per lot, written per census tract.

Joins the built lot tables of a place (processed/<place>/lots, buildings, streets), the zoning
rule resolver (pipeline.rules) and the fit engine (pipeline.fit). For every lot and every
scenario it resolves the rules, computes the buildable ground and fits each allowed ADU type.

Outputs in <data root>/lots/<place>/:
    detail/<GEOID>.json.gz   full lot records for one tract, valid against pipeline/lot_schema.json
    parts/<GEOID>.parquet    index rows for one tract (merged into index.parquet)
    index.parquet            one compact row per lot
    app/<GEOID>.json         the current app's per-tract list (old field names plus new ones)
    manifest.json            build date, input dates, rule dates, counts, data version
    progress.jsonl           one line per finished tract (makes the run resumable)
    errors.jsonl             one line per lot that crashed, with the traceback
    stats.json, qa/          from the stats and qa commands

CLI:
    python -m pipeline.build_lots run --place pittsburgh [--tracts ...] [--limit N] [--workers 4] [--force]
    python -m pipeline.build_lots validate --place pittsburgh [--sample N]
    python -m pipeline.build_lots stats --place pittsburgh
    python -m pipeline.build_lots qa --place pittsburgh [--n 20] [--seed 7]
    python -m pipeline.build_lots cover --place pittsburgh [--workers 4]
    python -m pipeline.build_lots terrain --place pittsburgh [--workers 4] [--tracts ...] [--force]
    python -m pipeline.build_lots addresses --place pittsburgh   (address index for find_lot, pipeline/address_index.py)

`cover` and `terrain` are refresh steps: they fold a new block into built records without a fit
rerun. Run `terrain` again after a `run`, which writes records without the terrain block.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import contextlib
import dataclasses
import datetime as dt
import functools
import gzip
import hashlib
import json
import math
import os
import random
import re
import sys
import time
import traceback
import warnings
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

import numpy as np
import pandas as pd
import shapely
from shapely.geometry.base import BaseGeometry

from pipeline import fit, market
from pipeline import lot as lotmod
from pipeline import rules as rulesmod
from pipeline import terrain as terrainmod
from pipeline.money import load_assumptions
from pipeline.paths import data_root, log_dir, processed_dir

# ---------------------------------------------------------------- assumptions
# Planning thresholds live in shared/assumptions.json under "lots.", each with a label, a note
# and a source. They are read once here.
_ITEMS = load_assumptions()["items"]


def _lots_value(key: str) -> float:
    return float(_ITEMS[f"lots.{key}"]["value"])


# Flags: share of the lot area inside each layer.
STEEP_SLOPE_MIN_SHARE = _lots_value("flag.steep_slope_min_share")
LANDSLIDE_MIN_SHARE = _lots_value("flag.landslide_min_share")
UNDERMINED_MIN_SHARE = _lots_value("flag.undermined_min_share")
FLOOD_MIN_SHARE = _lots_value("flag.flood_min_share")
HISTORIC_MIN_SHARE = _lots_value("flag.historic_min_share")
# An accessory building this big or bigger is a garage candidate. Smaller ones are sheds.
GARAGE_MIN_SQFT = _lots_value("garage.min_sqft")
# Planning clearance between a new unit and a garage, shed or other accessory building.
ACCESSORY_CLEARANCE_FT = _lots_value("accessory_clearance_ft")
# Approval paths that count as a legal path without a variance.
OK_PATHS = ("by_right", "administrator_exception", "special_exception")
# Party walls: a side lot line the main house runs along for at least this length (or half the
# line), within the tolerance, is shared with the attached neighbor and gets no side yard.
# Only for twins, rows and multi-unit houses: a detached house keeps both side yards.
PARTY_WALL_TOL_FT = _lots_value("party_wall.tol_ft")
PARTY_WALL_MIN_FT = _lots_value("party_wall.min_ft")
DETACHED_HOUSING = ("single_family_detached",)
# Garage candidates where the place asks for the strict test (Philadelphia, where most
# accessory outlines are additions and lean-tos). Measured on the outline:
GARAGE_MIN_GAP_FT = _lots_value("garage.min_gap_ft")  # stands apart from the house
GARAGE_BEHIND_TOL_FT = _lots_value("garage.behind_tol_ft")  # center no more than this in front of the rear face
GARAGE_ACCESS_FT = _lots_value("garage.access_ft")  # a street, alley or driveway this close
OPA_DETACHED_GARAGE = "2"  # OPA garage_type code read as a detached garage: confirms one
# Spot outlines are stored this much smaller than computed, so after rounding to 7 decimals they
# still sit inside the stored buildable outline (which is grown by SIMPLIFY_FT before simplifying).
SPOT_SHRINK_FT = 0.1
# Height per story when a building has no measured height (only the assessor's story count).
STORY_FT = _lots_value("story_ft")
# Streets within this distance of a lot are used to find its front.
STREET_SEARCH_FT = _lots_value("street_search_ft")
# Used only when the rules give no number for a setback (a district outside the rule table).
# Labeled as an assumption in the record.
FALLBACK_SETBACKS_FT = {k: float(v) for k, v in _ITEMS["lots.fallback_setbacks_ft"]["table"].items()}
# Output geometry: drop vertices that move a line less than this (feet) before converting.
SIMPLIFY_FT = 0.25
MIN_PART_SQFT = 1.0
COORD_DIGITS = 7
# Sizes the stats report on, and the box the current app tests (sq ft footprint).
FIT_SIZES = (400, 600, 800, 1000)
APP_FIT_SQFT = 600
APP_MAX_FIT_SQFT = 2000
# A largest detached footprint above this is reported as 'more than' it: with no size cap binding the unit, the
# fit's largest is the whole open yard (shared/assumptions.json lots.largest_report_ceiling_sqft). Presentation only:
# the fit, detached_sqft_* and the fit_N shares are not changed.
LARGEST_CEILING_SQFT = _lots_value("largest_report_ceiling_sqft")
# Target size of one gzipped tract detail file.
MAX_TRACT_BYTES = 1_500_000

SCENARIOS = lotmod.SCENARIOS
FIT_TYPES = fit.ADU_TYPES
HOUSING_TO_BUILDING = {"single_family_detached": "detached", "semi_detached": "semi_detached", "rowhouse": "attached"}
# Land cover per lot, from processed/<place>/cover.parquet (else cover_raster.parquet). Columns
# read and the names they take in the lot rows.
COVER_FILES = ("cover.parquet", "cover_raster.parquet")
COVER_COLUMNS = {
    f"{k}_{u}": f"cv_{k}_{u}" for k in ("building", "tree", "open", "hard_surface") for u in ("sqft", "share")
}
COVER_COLUMNS.update(
    {
        "impervious_share": "cv_impervious_share",
        "cover_source": "cv_source",
        "cover_date": "cv_date",
        "built_after_cover": "cv_built_after",
    }
)
# Pittsburgh cover: since Nov 18 the three-model ensemble (DeepLabV3+, EfficientNet-B2 and a 512 px ResNet-34, 8 views,
# "other" split by r34_c5_s0), which passed the clean city test bar. The zero-shot r34_c5_s0 file is the fallback.
COVER_FILES_BY_PLACE = {
    "pittsburgh": ("cover_model_div7_3m_tta.parquet", "cover_model_r34_c5_s0.parquet", "cover.parquet")
}
# Known accuracy of each cover source, carried into quality.assumptions.
COVER_NOTES = {
    "pittsburgh": "land cover from an aerial model (three-model ensemble, Nov 18): per-lot tree share is off by about "
    "8 points on average against the 2019 raster (n=128), building share is off by about 7 points (6.98) and reads high",
    "philadelphia": "land cover from the city's 2018 raster: changes since 2018 are not seen",
    "centre_county": "land cover from an aerial model (NAIP 2022): Centre County is a Chesapeake test county, "
    "about 0.70 mean IoU on its held-out test pixels; per-lot shares are not checked against a raster",
    **{
        p: "land cover from an aerial model (NAIP 2022): not validated here, no labeled land cover in this county"
        for p in ("allentown", "chester_county", "montgomery_county")
    },
}
# Cover inside the best spot is read from the cover map (pipeline.vision.cover_lookup), about 7 ms a spot.
SPOT_COVER = True
BASE_ASSUMPTIONS = (
    "land cover is per lot, plus what lies inside the best spot (spot_cover). The fit itself does not steer around trees",
    f"accessory buildings of {GARAGE_MIN_SQFT:.0f} sq ft or more are garages, smaller ones are sheds that could go",
    "a new unit goes behind the front of the house: room only in front of it does not count",
    f"a unit is at least {fit.MIN_SIDE_FT:.0f} ft on its short side and at most {fit.MAX_ASPECT:.0f}:1",
    "assumed heights: 15 ft for 1 story, 25 ft for 2 stories",
    (
        f"flags: steep slope or landslide when {STEEP_SLOPE_MIN_SHARE:.0%} or more of the lot is in the layer, "
        f"flood at {FLOOD_MIN_SHARE:.0%}, historic at {HISTORIC_MIN_SHARE:.0%} or the lot center in a district"
    ),
)


# ---------------------------------------------------------------- places


@dataclass(frozen=True)
class Place:
    name: str
    county_fips: str  # 5 digits, state + county
    crs: int  # local feet CRS of the processed tables
    # Street suffixes that name a narrow public lane, not a street. In Pittsburgh a "Way" is the
    # legal name for one (the 'way' of 912.04.B). Philadelphia has no such convention.
    way_types: tuple[str, ...] = ()
    # Where the rule files give no front setback: "fixed" fills FALLBACK_SETBACKS_FT, "contextual"
    # takes the existing house's own front setback (Philadelphia: front yards match the neighbors),
    # "behind_house" keeps the unit in the rear yard, behind the far side of the house (Allentown:
    # outbuildings in the "Rear yard" only, Article 4 tables part E, and no front yard, 660-41B(6)).
    front_when_null: str = "fixed"
    strict_garage: bool = False
    cost_key: str = "rest_of_pa"  # place key in shared/assumptions.json cost.area_cost_factor
    imagery_key: str | None = None
    # Setback keys that stay unchecked (0 ft, listed in `assumed` and cited "not checked") where the
    # rule file gives no number, instead of the planning fallbacks. For town files, whose nulls are
    # often "no number in the code" rather than a missing reading.
    not_checked: tuple[str, ...] = ()
    # A share-of-house size cap needs the house's living area. False: without it the cap is not
    # checked (noted on the lot). True: the main building footprint stands in (the two cities).
    share_cap_from_footprint: bool = True
    # The rule's "abuts an alley" test also passes on a corner lot (a street on the street side lot
    # line). Allentown 660-42C(1)(c).
    way_gate_counts_corner: bool = False
    # Fronts from the place's A, B, C street designation (streets.parquet `frontage`): the front lot
    # line is on the highest class street the lot abuts, side street lines keep an accessory building
    # no closer than the house, and a street on the rear lot line counts as abutting a way. Allentown
    # 660-18J(4), Article 4 tables part E, 660-42C(1)(c).
    abc_fronts: bool = False
    # A place that holds lots of several towns: the town rule files its lots may name in their
    # `rule_file` column (rules.resolve takes the file name per lot), and a front rule per file where
    # it differs from front_when_null. Mostly one place per county (the app's registry is by county FIPS); a
    # county with two places (Allegheny: pittsburgh and allegheny_county) is split by tract in the app.
    rule_files: tuple[str, ...] = ()
    front_by_rule_file: tuple[tuple[str, str], ...] = ()
    # Town files whose share cap for some forms is a share of the house's footprint, not its floor
    # area, so the main building footprint is the right base even without a living area:
    # (rule file, forms). Phoenixville 27-404.2B(1): an accessory building's footprint "no more than 2/3
    # that of the principal building".
    footprint_share: tuple[tuple[str, tuple[str, ...]], ...] = ()


# Setbacks a town file leaves null for a reason the code gives ("not in the front yard", "no separation
# in the zoning text"): unchecked, never filled with the planning fallbacks.
TOWN_NOT_CHECKED = (
    "setback_front_ft",
    "separation_ft",
    "setback_side_ft",
    "setback_rear_ft",
    "setback_rear_alley_ft",
)

PLACES = {
    "pittsburgh": Place(
        "pittsburgh", "42003", 2272, ("WAY",), cost_key="pittsburgh", imagery_key="pema_2022_half_foot"
    ),
    # Allegheny County suburbs (pipeline/places/allegheny_county.py), beside the city place in the same county: the
    # app routes a 42003 tract here when this build holds it, to both places for a tract across the city line, else
    # to pittsburgh (COUNTY_SPLITS in app/src/lib/lot/countySplits.ts). Six towns, each on its own zoning layer. County outlines plus Microsoft, no
    # heights. The county assessment gives living area, so share-of-house caps are checked on it. Pine joined on
    # 2026-11-29 once town_extras_to_reasons read a lot-level in_conflict path as a use variance (STATUS_AS_PATH).
    "allegheny_county": Place(
        "allegheny_county",
        "42003",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_allegheny_penn_hills",
            "pa_allegheny_mount_lebanon",
            "pa_allegheny_bethel_park",
            "pa_allegheny_monroeville",
            "pa_allegheny_moon",
            "pa_allegheny_pine",
        ),
    ),
    "philadelphia": Place(
        "philadelphia",
        "42101",
        2272,
        front_when_null="contextual",
        strict_garage=True,
        cost_key="philadelphia",
        imagery_key="city_2025_3in",
    ),
    # Town rules from shared/rules/pa_lehigh_allentown.json (rules.resolve maps the place name to it).
    # Allentown's small streets all carry the suffix ST, so no suffix names a lane. Alleys come from
    # the city's cartway widths (pipeline/places/allentown.py).
    # 660-41B(6): no accessory structure in any front yard, so the front setback is taken from the house.
    # Separation: no distance in the zoning text. No open living area, so the 40 percent cap is unchecked.
    "allentown": Place(
        "allentown",
        "42077",
        2272,
        front_when_null="behind_house",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        way_gate_counts_corner=True,
        abc_fronts=True,
    ),
    # Chester County (pipeline/places/chester_county.py): the towns with a verified rule file whose
    # districts the county zoning layer names. Each lot names its town's file in `rule_file`.
    # West Chester: a detached unit "may not be in the front or side yard" (front_yard_barred and the
    # gate in pa_chester_west_chester.json), so it stays behind the house. The other towns bar the front
    # yard only: the house's own front line. No living area in the open data.
    "chester_county": Place(
        "chester_county",
        "42029",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_chester_west_chester",
            "pa_chester_malvern",
            "pa_chester_phoenixville",
            "pa_chester_west_vincent",
            "pa_chester_east_brandywine",
            "pa_chester_north_coventry",
            "pa_chester_east_coventry",
            "pa_chester_honey_brook",
            "pa_chester_schuylkill",
            "pa_chester_west_caln",
            "pa_chester_west_goshen",
            "pa_chester_east_goshen",
            "pa_chester_westtown",
            "pa_chester_east_nottingham",
            "pa_chester_downingtown",
            "pa_chester_west_brandywine",
            "pa_chester_uwchlan",
            "pa_chester_west_whiteland",
            "pa_chester_tredyffrin",
            "pa_chester_east_fallowfield",
            "pa_chester_west_bradford",
            "pa_chester_upper_uwchlan",  # verified 2026-11-29
        ),
        # Schuylkill R-1: an accessory building only in the rear yard (370-22, accessory_rear_yard_only), so
        # behind the house too. Read for the whole town: its FR lots get the stricter reading.
        front_by_rule_file=(("pa_chester_west_chester", "behind_house"), ("pa_chester_schuylkill", "behind_house")),
        footprint_share=(("pa_chester_phoenixville", ("detached_new", "garage_conversion", "over_garage")),),
    ),
    # Centre County (pipeline/places/centre_county.py): College Township (pa_centre_college), State College
    # borough (pa_centre_state_college), Ferguson (pa_centre_ferguson) and Patton (pa_centre_patton). The county parcels carry the assessor's living area, so
    # share-of-house caps are checked.
    "centre_county": Place(
        "centre_county",
        "42027",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=("pa_centre_college", "pa_centre_state_college", "pa_centre_ferguson", "pa_centre_patton"),
    ),
    # Montgomery County (pipeline/places/montgomery_county.py): the 29 towns with a verified rule file whose
    # districts the county zoning layer names. Microsoft outlines only. No living area in the open data.
    "montgomery_county": Place(
        "montgomery_county",
        "42091",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_montgomery_narberth",
            "pa_montgomery_lower_merion",
            "pa_montgomery_upper_dublin",
            # Added 2026-11-26 (the verified towns whose districts the county zoning layer names).
            "pa_montgomery_ambler",
            "pa_montgomery_conshohocken",
            "pa_montgomery_lansdale",
            "pa_montgomery_norristown",
            "pa_montgomery_cheltenham",
            "pa_montgomery_douglass",
            "pa_montgomery_franconia",
            "pa_montgomery_hatfield",
            "pa_montgomery_horsham",
            "pa_montgomery_limerick",
            "pa_montgomery_lower_pottsgrove",
            "pa_montgomery_lower_providence",
            "pa_montgomery_montgomery",
            "pa_montgomery_plymouth",
            "pa_montgomery_skippack",
            "pa_montgomery_springfield",
            "pa_montgomery_upper_gwynedd",
            "pa_montgomery_upper_merion",
            "pa_montgomery_upper_providence",
            "pa_montgomery_west_norriton",
            "pa_montgomery_whitemarsh",
            "pa_montgomery_whitpain",
            # Added 2026-11-29 (verified in the round 2C review).
            "pa_montgomery_abington",
            "pa_montgomery_lower_salford",
            "pa_montgomery_new_hanover",
            "pa_montgomery_towamencin",
            "pa_montgomery_worcester",
        ),
    ),
    # Dauphin County (pipeline/places/dauphin_county.py): Harrisburg, Lower Paxton, Swatara and Susquehanna
    # (no ADU path today), each on its own government's zoning layer. County outlines plus Microsoft. No
    # living area and no building height in the open data.
    "dauphin_county": Place(
        "dauphin_county",
        "42043",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_dauphin_harrisburg",
            "pa_dauphin_lower_paxton",
            "pa_dauphin_swatara",
            "pa_dauphin_susquehanna",
        ),
    ),
    # Blair County (pipeline/places/blair_county.py): Altoona city (ADU by right in RN-A and RN-B) on the
    # city's Chapter 800 zoning layer. Microsoft outlines, no heights. Living area from the county assessor
    # layer, so share-of-house caps are checked. Logan township (no public zoning layer) is left out.
    "blair_county": Place(
        "blair_county",
        "42013",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=("pa_blair_altoona",),
    ),
    # Lancaster County (pipeline/places/lancaster_county.py): the thirteen towns with a verified rule file
    # whose districts the county zoning layer names. County outlines plus Microsoft. No living area and
    # no building height in the open data. East Donegal's conditional use lots are left out.
    "lancaster_county": Place(
        "lancaster_county",
        "42071",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_lancaster_lancaster",
            "pa_lancaster_manheim",
            "pa_lancaster_penn",
            "pa_lancaster_warwick",
            "pa_lancaster_east_lampeter",
            "pa_lancaster_lancaster_township",
            "pa_lancaster_west_lampeter",
            "pa_lancaster_west_hempfield",
            "pa_lancaster_elizabethtown",
            "pa_lancaster_mount_joy",
            "pa_lancaster_east_donegal",
            "pa_lancaster_west_earl",
            "pa_lancaster_east_hempfield",
        ),
    ),
    # Erie County (pipeline/places/erie_county.py): Erie city (ADU by right). EPSG:2271, Pennsylvania North:
    # Erie (42.1 N) is north of the South zone's band. Microsoft outlines, no heights. Living area from the
    # county assessor layer, so share-of-house caps are checked.
    "erie_county": Place(
        "erie_county",
        "42049",
        2271,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=("pa_erie_erie",),
    ),
    # Cumberland County (pipeline/places/cumberland_county.py): Upper Allen, Lower Allen, Camp Hill, Carlisle
    # and Hampden (no ADU path today), on the county's compiled zoning layers. Microsoft outlines, no heights.
    # Living area from the county assessor layer, so share-of-house caps are checked.
    "cumberland_county": Place(
        "cumberland_county",
        "42041",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_cumberland_upper_allen",
            "pa_cumberland_lower_allen",
            "pa_cumberland_camp_hill",
            "pa_cumberland_carlisle",
            "pa_cumberland_hampden",
        ),
    ),
    # Northampton County (pipeline/places/northampton_county.py): Bethlehem city (Northampton part), Easton,
    # Bethlehem township, Lower Saucon, Wilson and Hanover (no path today). Microsoft outlines, no heights.
    # Living area from the county assessor table, so share-of-house caps are checked. Forks (conditional use)
    # is left out.
    "northampton_county": Place(
        "northampton_county",
        "42095",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_northampton_bethlehem",
            "pa_northampton_easton",
            "pa_northampton_bethlehem_township",
            "pa_northampton_lower_saucon",
            "pa_northampton_wilson",
            "pa_northampton_hanover",
        ),
    ),
    # Delaware County (pipeline/places/delaware_county.py): the 20 verified towns, on the county's compiled
    # zoning layer. Microsoft outlines with DVRPC 2015 lidar heights. No living area, no address in the open
    # data. Bethel, Clifton Heights and Media keep accessory buildings behind the house.
    "delaware_county": Place(
        "delaware_county",
        "42045",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_delaware_upper_darby",
            "pa_delaware_haverford",
            "pa_delaware_radnor",
            "pa_delaware_chester",
            "pa_delaware_ridley",
            "pa_delaware_springfield",
            "pa_delaware_concord",
            "pa_delaware_upper_chichester",
            "pa_delaware_aston",
            "pa_delaware_nether_providence",
            "pa_delaware_yeadon",
            "pa_delaware_bethel",
            "pa_delaware_darby_township",
            "pa_delaware_collingdale",
            "pa_delaware_glenolden",
            "pa_delaware_thornbury",
            "pa_delaware_clifton_heights",
            "pa_delaware_media",
            "pa_delaware_swarthmore",
            "pa_delaware_lansdowne",  # verified 2026-11-29, no ADU text
        ),
        front_by_rule_file=(
            ("pa_delaware_bethel", "behind_house"),
            ("pa_delaware_clifton_heights", "behind_house"),
            ("pa_delaware_media", "behind_house"),
        ),
    ),
    # York County (pipeline/places/york_county.py): the twelve verified towns whose districts the county zoning
    # layer names (York city, York, Springettsbury, Penn, Hanover, Newberry, East Manchester, Lower Windsor, Dover,
    # and West Manchester, Spring Garden and Carroll, whose codes do not address ADUs). County outlines plus
    # Microsoft, no building height. Living area from the county assessor layer.
    "york_county": Place(
        "york_county",
        "42133",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_york_york",
            "pa_york_york_township",
            "pa_york_springettsbury",
            "pa_york_penn",
            "pa_york_hanover",
            "pa_york_newberry",
            "pa_york_east_manchester",
            "pa_york_lower_windsor",
            "pa_york_west_manchester",
            "pa_york_spring_garden",
            "pa_york_carroll",
            "pa_york_dover",
        ),
    ),
    # Berks County (pipeline/places/berks_county.py): Amity township (family member suite by right in RC, LDR,
    # MDR and RV, inside or attached only), on the county's compiled zoning layer. PBOI lots (conditional
    # use) are left out. Microsoft outlines, no heights. Living area from the county CAMA residential file.
    "berks_county": Place(
        "berks_county",
        "42011",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=("pa_berks_amity",),
    ),
    # Westmoreland County (pipeline/places/westmoreland_county.py): Hempfield township (accessory apartment
    # in the TND overlay only, family only) and Murrysville (no ADU text), each on its own government's
    # public zoning and parcel layers. Microsoft outlines, no heights. No assessor field is used (the county's
    # position on its data): no living area, unit count or address. Greensburg and Penn have no usable public
    # parcel layer; North Huntingdon's file is drafted.
    "westmoreland_county": Place(
        "westmoreland_county",
        "42129",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=("pa_westmoreland_hempfield", "pa_westmoreland_murrysville"),
    ),
    # Bucks County (pipeline/places/bucks_county.py): the eighteen verified towns, on the county
    # Planning Commission's compiled zoning layer. Microsoft outlines with DVRPC 2015 lidar heights. No
    # living area in the open data. The towns with no ADU text are in since 2026-11-29 (a use variance today).
    "bucks_county": Place(
        "bucks_county",
        "42017",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_bucks_bristol",
            "pa_bucks_warminster",
            "pa_bucks_lower_southampton",
            "pa_bucks_doylestown",
            "pa_bucks_warwick",
            "pa_bucks_plumstead",
            "pa_bucks_new_britain",
            "pa_bucks_doylestown_borough",
            # No ADU text in the code (a use variance only); in since 2026-11-29.
            "pa_bucks_bensalem",
            "pa_bucks_middletown",
            "pa_bucks_northampton",
            "pa_bucks_falls",
            "pa_bucks_lower_makefield",
            "pa_bucks_bristol_borough",
            "pa_bucks_quakertown",
            # Verified 2026-11-29 (round 2C): Warrington (H1), Newtown (JMZO H-3.4), Perkasie (no ADU text).
            "pa_bucks_warrington",
            "pa_bucks_newtown",
            "pa_bucks_perkasie",
        ),
    ),
    "butler_county": Place(
        "butler_county",
        "42019",
        2272,
        front_when_null="contextual",
        imagery_key="pema_2022_half_foot",
        not_checked=TOWN_NOT_CHECKED,
        share_cap_from_footprint=False,
        rule_files=(
            "pa_butler_cranberry",
            "pa_butler_adams",
            "pa_butler_middlesex",
            # No ADU text in the code, use variance barred (260-132C(4)); joins under the town policy.
            "pa_butler_butler_city",
        ),
    ),
}


def get_place(name: str) -> Place:
    if name not in PLACES:
        raise SystemExit(f"unknown place {name!r}. Known: {', '.join(PLACES)}")
    return PLACES[name]


def out_dir(place: str, create: bool = False) -> Path:
    path = data_root() / "lots" / place
    if create:
        for sub in ("detail", "parts", "app", "qa"):
            (path / sub).mkdir(parents=True, exist_ok=True)
    return path


# ---------------------------------------------------------------- inputs

LOT_COLUMNS = (
    "lot_id",
    "pin",
    "geometry",
    "lot_area_sqft",
    "lon",
    "lat",
    "address",
    "zip",
    "housing_type",
    "units",
    "zoning",
    "zoning_split",
    "overlays",
    "council_district",
    "historic_district",
    "flood_share",
    "historic_share",
    "steep_slope_share",
    "landslide_share",
    "undermined_share",
    "flood_zone",
    "living_area",
    "stories",
    "year_built",
    "value_total",
    "sale_date",
    "sale_price",
    "n_accessory",
    "building_sane",
    "main_bldg_split",
    "tax_year",
    "tract",
    "parcel_id",
    "market_value",
    "historic_individual",
    "historic_contributing",
    "historic_status",
    "ward",
    "main_bldg_height_ft",
    "legacy_id",
    "garage_type",
    "rule_file",
    "municipality",
    *COVER_COLUMNS.values(),
)
BUILDING_COLUMNS = (
    "building_id",
    "lot_id",
    "role",
    "fit_role",
    "source",
    "area_sqft",
    "height_ft",
    "height_source",
    "split",
    "geometry",
)
STREET_COLUMNS = ("kind", "st_type", "frontage", "name", "geometry")


def _read(path: Path, wanted: Sequence[str]) -> Any:
    """Read a GeoParquet file with the wanted columns that exist. Places differ a little."""
    import geopandas as gpd
    import pyarrow.parquet as pq

    have = set(pq.read_schema(path).names)
    return gpd.read_parquet(path, columns=[c for c in wanted if c in have])


def input_paths(place: str) -> dict[str, Path]:
    d = processed_dir(place)
    return {k: d / f"{k}.parquet" for k in ("lots", "buildings", "streets")}


def load_streets(place: str, path: Path) -> Any:
    """Street lines, plus a separate alley table when the place has one (Philadelphia takes
    alleys from OSM). Only lines tagged alley count as alleys. Untagged service roads are
    driveways and parking aisles as often as lanes, so they only help find a front."""
    streets = _read(path, STREET_COLUMNS)
    alleys = processed_dir(place) / "alleys.parquet"
    if alleys.exists():
        a = _read(alleys, STREET_COLUMNS).to_crs(streets.crs)
        a["kind"] = np.where(a["kind"].astype(str) == "alley", "alley", "other")
        streets = pd.concat([streets, a], ignore_index=True)
    if "st_type" not in streets.columns:
        streets["st_type"] = ""
    streets = streets[streets.geometry.notna() & ~streets.geometry.is_empty].reset_index(drop=True)
    return streets


def cover_map_ok(place: str) -> bool:
    """True when the cover map for spots can be opened here (checked once, in the parent)."""
    try:
        from pipeline.vision.cover_lookup import source_for

        return Path(source_for(place)[0]).exists()
    except Exception:  # noqa: BLE001
        return False


def cover_path(place: str) -> Path | None:
    for name in COVER_FILES_BY_PLACE.get(place, COVER_FILES):
        path = processed_dir(place) / name
        if path.exists():
            return path
    return None


def add_cover(place: str, lots: Any) -> Any:
    """Join per-lot land cover by lot id. Lots without a cover row keep an empty cover block."""
    path = cover_path(place)
    if path is None:
        return lots
    import pyarrow.parquet as pq

    have = set(pq.read_schema(path).names)
    cols = ["lot_id"] + [c for c in COVER_COLUMNS if c in have] + [c for c in ("model", "imagery") if c in have]
    cov = pd.read_parquet(path, columns=cols).drop_duplicates("lot_id").rename(columns=COVER_COLUMNS)
    # A model file may carry only its model and imagery names: source and year come from those.
    if "cv_source" not in cov and "model" in cov:
        cov["cv_source"] = "model:" + cov["model"].astype(str)
    if "cv_date" not in cov and "imagery" in cov:
        cov["cv_date"] = cov["imagery"].astype(str).str.extract(r"((?:19|20)\d\d)", expand=False)
    cov = cov.drop(columns=[c for c in ("model", "imagery") if c in cov])
    return lots.merge(cov, on="lot_id", how="left")


def cover_of(r: dict[str, Any], area_sqft: float) -> dict[str, Any]:
    """The cover block: building, tree, open and hard surface (sq ft and percent of the lot),
    impervious percent, source and date. Empty when the lot has no cover row."""
    out: dict[str, Any] = {}
    for key, col in (("building", "building"), ("tree", "tree"), ("open", "open"), ("hard", "hard_surface")):
        sq, sh = _num(r.get(f"cv_{col}_sqft")), _num(r.get(f"cv_{col}_share"))
        if sq is None:
            if sh is None:
                continue
            sq = sh * area_sqft
        elif sh is None:
            sh = sq / area_sqft if area_sqft else 0.0
        out[key] = {"sqft": round(max(sq, 0.0), 1), "pct": round(min(max(sh * 100, 0.0), 100.0), 1)}
    if not out:
        return {}
    imp = _num(r.get("cv_impervious_share"))
    if imp is None:  # buildings plus paving
        imp = ((out.get("building") or {}).get("pct", 0.0) + (out.get("hard") or {}).get("pct", 0.0)) / 100
    out["impervious_pct"] = round(min(max(imp * 100, 0.0), 100.0), 1)
    out["source"] = str(r["cv_source"]) if _present(r.get("cv_source")) else None
    d = str(r.get("cv_date") or "").strip()
    out["date"] = d[:10] if d[:4].isdigit() else None
    return out


def file_date(path: Path) -> str | None:
    return dt.date.fromtimestamp(path.stat().st_mtime).isoformat() if path.exists() else None


def lot_tracts(place: Place, lots: Any, force: bool = False) -> pd.Series:
    """Tract GEOID per lot, cached in processed/<place>/lot_tracts.parquet."""
    from pipeline.tracts import assign_tracts, load_tracts

    cache = processed_dir(place.name) / "lot_tracts.parquet"
    if cache.exists() and not force:
        t = pd.read_parquet(cache).set_index("lot_id")["tract"]
        if set(lots["lot_id"]) <= set(t.index):
            return lots["lot_id"].map(t)
    tracts = load_tracts(place.county_fips, place.crs)
    geoid = assign_tracts(lots.geometry.representative_point(), tracts)
    tmp = cache.with_name(cache.name + ".part")
    pd.DataFrame({"lot_id": lots["lot_id"].to_numpy(), "tract": geoid.to_numpy()}).to_parquet(tmp, index=False)
    tmp.rename(cache)
    return geoid


# ---------------------------------------------------------------- per-lot glue


@dataclass
class Near:
    """Street lines near one lot, sorted by use."""

    streets: BaseGeometry | None  # ordinary streets: candidates for the front
    ways: BaseGeometry | None  # alleys and streets named Way: rear on a way, front as fallback
    other: BaseGeometry | None  # private roads: front as fallback only
    # Street lines (the `streets` group) by frontage class A, B, C, where the place has the classes
    classes: dict[str, BaseGeometry | None] | None = None
    # Street and way lines by name core (street_core), where the place's streets have names
    by_name: dict[str, BaseGeometry] | None = None


@dataclass
class Ctx:
    """What every lot in a run shares."""

    place: str
    county_fips: str
    crs: int
    data_version: str
    data_dates: dict[str, Any]
    way_types: tuple[str, ...] = ()
    front_when_null: str = "fixed"
    strict_garage: bool = False
    imagery_date: str | None = None
    money: dict[str, Any] = field(default_factory=dict)  # cost index and its key, same for every lot
    spot_cover: bool = False  # a cover map exists for this place
    not_checked: tuple[str, ...] = ()
    share_cap_from_footprint: bool = True
    way_gate_counts_corner: bool = False
    abc_fronts: bool = False
    front_by_rule_file: tuple[tuple[str, str], ...] = ()
    footprint_share: tuple[tuple[str, tuple[str, ...]], ...] = ()


def _union(geoms: Iterable[BaseGeometry]) -> BaseGeometry | None:
    g = [x for x in geoms if x is not None and not x.is_empty]
    return shapely.union_all(g) if g else None


def lot_polygon(geom: BaseGeometry, notes: list[str]) -> shapely.Polygon:
    """One valid polygon per lot. Split parcels keep their largest part (noted)."""
    g = geom if geom.is_valid else shapely.make_valid(geom)
    parts = [p for p in shapely.get_parts(g) if p.geom_type == "Polygon" and p.area > 0]
    if not parts:
        raise ValueError("lot has no polygon area")
    if len(parts) > 1:
        notes.append(f"lot has {len(parts)} parts: the largest is used")
    return max(parts, key=lambda p: p.area)


def building_role(row: dict[str, Any]) -> str:
    """Fit role: main, garage or shed. A place table may already carry fit_role."""
    if row.get("fit_role") in ("main", "garage", "shed", "other"):
        return str(row["fit_role"])
    if row.get("role") == "main":
        return "main"
    return "garage" if float(row.get("area_sqft") or 0.0) >= GARAGE_MIN_SQFT else "shed"


def to_buildings(
    rows: Sequence[dict[str, Any]], stories: float | None = None
) -> list[tuple[dict[str, Any], fit.Building]]:
    """Fit buildings. A main building with no height takes the assessor's stories x STORY_FT
    (height_source 'stories'). Stories describe the house only, so outbuildings stay unknown."""
    out = []
    for r in rows:
        g = r["geometry"]
        if g is None or g.is_empty:
            continue
        if not g.is_valid:
            g = fit._polygons_only(shapely.make_valid(g))
            if g.is_empty:
                continue
        h = _num(r.get("height_ft"))
        if h is None and r.get("role") == "main" and stories:
            h = float(stories) * STORY_FT
            r = {**r, "height_source": "stories"}
        src = "msft" if r.get("source") == "msft" else "city"
        out.append((r, fit.Building(g, building_role(r), h, src)))  # type: ignore[arg-type]
    return out


def classify(
    poly: shapely.Polygon, house: BaseGeometry, near: Near, notes: list[str], address: Any = None
) -> fit.EdgeInfo:
    """Front, rear and side lot lines. Ways sit behind most Pittsburgh lots, so they are not used
    for the front unless no ordinary street is near. Rear on a way or alley sets `alley`. On a lot
    with a street at both ends the front is the one the address is on (front_on_address)."""
    edges = fit.classify_edges(poly, near.streets, near.ways, house)
    if edges.street_edge:
        return front_on_address(poly, house, near, edges, address)
    backup = _union([near.streets, near.ways, near.other])
    if backup is None or (near.ways is None and near.other is None):
        return edges
    edges2 = fit.classify_edges(poly, backup, near.ways, house)
    if edges2.street_edge:
        edges2.notes.append("front taken from a way or private road")
        if edges2.confidence == "high":
            edges2.confidence = "medium"
        return edges2
    return edges


ABUT_FT = 50.0  # lot line to street centreline: the street abuts the lot (as fit's corner test)
ADDRESS_FRONT_FT = 100.0  # lot line to the centreline of the street in the address, for that line to be the front
ADDRESS_HOUSE_TOL_FT = 5.0  # the house may sit this much farther from the address street's line than from the other

_SUFFIXES = frozenset(
    (  # noqa: SIM905  one string reads easier than 38 quoted words
        "ST STREET AVE AV AVENUE RD ROAD DR DRIVE LN LANE CT COURT PL PLACE WAY WY BLVD BOULEVARD TER TERRACE "
        "CIR CIRCLE PIKE HWY HIGHWAY PKWY PARKWAY ALY ALLEY SQ SQUARE TRL TRAIL RUN XING CRES CRESCENT"
    ).split()
)
_DIRS = frozenset(("N", "S", "E", "W", "NE", "NW", "SE", "SW", "NORTH", "SOUTH", "EAST", "WEST"))
_HOUSE_NO = re.compile(r"^\d+[A-Z]?(?:[-/]\d*[A-Z]?)?$|^\d+-\d+[A-Z]?$")
_ORDINAL = re.compile(r"^\d+(?:ST|ND|RD|TH)$")


def street_core(name: Any, address: bool = False) -> str:
    """The part of a street name two sources agree on: no house numbers or unit, no direction, no
    suffix. "1318 W SYCAMORE ST" (address) and "W SYCAMORE ST" both give "SYCAMORE". "" when unknown."""
    if not isinstance(name, str):
        return ""
    toks = re.sub(r"[.,#]", " ", name.upper()).split()
    if address:
        while toks and _HOUSE_NO.match(toks[0]) and not _ORDINAL.match(toks[0]):
            toks.pop(0)
        for i, t in enumerate(toks):
            if t in ("UNIT", "APT", "STE", "FL", "REAR") or (i > 0 and t.isdigit()):
                toks = toks[:i]
                break
    while len(toks) > 1 and toks[0] in _DIRS and toks[1] not in _SUFFIXES:  # "WEST ST" stays a name
        toks.pop(0)
    while len(toks) > 1 and toks[-1] in _DIRS:
        toks.pop()
    while len(toks) > 1 and toks[-1] in _SUFFIXES:
        toks.pop()
    return " ".join(toks)


def front_on_address(
    poly: shapely.Polygon, house: BaseGeometry, near: Near, edges: fit.EdgeInfo, address: Any
) -> fit.EdgeInfo:
    """The front is the lot line on the street in the lot's address, when that street faces the lot
    and the nearest street does not carry the address. A narrow lane's centreline sits closer to the
    lot than a wide avenue's, so on a lot between the two the nearest street is often the lane behind
    the house (Pittsburgh through lots). Corner lots keep the shorter street line (classify_edges)."""
    if edges.corner or not near.by_name:
        return edges
    lines = near.by_name.get(street_core(address, address=True))
    if lines is None or lines.is_empty:
        return edges
    if min(fit._facing_distance(edges.edges[i].line, lines) for i in edges.front) <= ADDRESS_FRONT_FT:
        return edges
    found = fit.classify_edges(poly, lines, near.ways, house, max_street_ft=ADDRESS_FRONT_FT)
    if not found.street_edge or found.corner or set(found.front) == set(edges.front):
        return edges
    # Houses face their street. Keep the first reading when the house sits clearly nearer it.
    if house is not None and not house.is_empty:
        to_new = min(found.edges[i].line.distance(house) for i in found.front)
        to_old = min(edges.edges[i].line.distance(house) for i in edges.front)
        if to_new > to_old + ADDRESS_HOUSE_TOL_FT:
            return edges
    found.notes.append("front on the street in the address, not the nearer street behind the lot")
    if (
        near.streets is not None
        and min(fit._facing_distance(found.edges[i].line, near.streets) for i in found.rear) <= 40.0
    ):
        found.notes.append("street behind the lot too (through lot)")
    return found


def classify_abc(poly: shapely.Polygon, house: BaseGeometry, near: Near, notes: list[str]) -> fit.EdgeInfo:
    """Front, rear and side lot lines from A, B, C street classes (Allentown 660-18J(4)).

    The front is on the highest class street the lot abuts: A, else B, else C (a C street is a
    front only when nothing else abuts the lot). Two streets of the same class keep the general
    rule (the shorter line, 660-18J(4)(c)[3]). Any other lot line facing an abutting street is a
    side street line: an accessory building keeps no closer to it than the house (Article 4 tables
    part E), stored as that line's own setback. Lots with no classed street use `classify`."""
    cls = near.classes or {}
    edges = None
    for c in ("A", "B", "C"):
        lines = cls.get(c)
        if lines is None or lines.is_empty:
            continue
        found = fit.classify_edges(poly, lines, near.ways, house, max_street_ft=ABUT_FT)
        if found.street_edge:
            edges = found
            edges.notes.append(f"front lot line on a {c} street (660-18J(4))")
            break
    if edges is None:
        return classify(poly, house, near, notes)
    streets = near.streets
    if streets is None or streets.is_empty:
        return edges
    for i in list(edges.side):
        e = edges.edges[i]
        if e.line.length < 15.0 or fit._facing_distance(e.line, streets) > ABUT_FT:
            continue
        gap = float(e.line.distance(house)) if house is not None and not house.is_empty else 0.0
        setback = max(0.5, math.floor(gap * 2) / 2)
        edges.edges[i] = dataclasses.replace(e, setback_ft=setback)
        if not edges.corner:
            edges.corner = True
            if edges.confidence == "high":
                edges.confidence = "medium"
        edges.notes.append(
            f"side street lot line: an outbuilding keeps {setback:.1f} ft from it, no closer than the house"
        )
    return edges


def rear_on_street(edges: fit.EdgeInfo, near: Near) -> bool:
    """A street (not an alley) abuts a rear lot line: a through lot."""
    if near.streets is None or near.streets.is_empty or not edges.street_edge:
        return False
    return any(fit._facing_distance(edges.edges[i].line, near.streets) <= ABUT_FT for i in edges.rear)


def flag_value(share: Any, cut: float) -> bool | None:
    if share is None or (isinstance(share, float) and math.isnan(share)):
        return None
    return bool(float(share) >= cut)


def flags_for(r: dict[str, Any]) -> dict[str, bool | None]:
    historic = flag_value(r.get("historic_share"), HISTORIC_MIN_SHARE)
    for col in ("historic_district", "historic_individual"):
        v = r.get(col)
        # Pittsburgh stores the district name, Philadelphia a true / false column.
        if (v is True) or (_present(v) and not isinstance(v, (bool, np.bool_))):
            historic = True
        elif v is False and historic is None:
            historic = False
    return {
        "flood": flag_value(r.get("flood_share"), FLOOD_MIN_SHARE),
        "historic": historic,
        "steep_slope": flag_value(r.get("steep_slope_share"), STEEP_SLOPE_MIN_SHARE),
        "landslide": flag_value(r.get("landslide_share"), LANDSLIDE_MIN_SHARE),
        "undermined": flag_value(r.get("undermined_share"), UNDERMINED_MIN_SHARE),
        "sewer": None,
    }


def _present(v: Any) -> bool:
    return v is not None and not (isinstance(v, float) and math.isnan(v)) and str(v).strip() != ""


def _num(v: Any) -> float | None:
    if v is None or (isinstance(v, float) and math.isnan(v)) or v is pd.NA:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _int(v: Any) -> int | None:
    f = _num(v)
    return None if f is None else int(round(f))


def overlays_of(r: dict[str, Any]) -> list[str]:
    """Overlay names or symbols joined by '; '. Placeholders like '[N/A]' are dropped."""
    v = r.get("overlays")
    if not _present(v):
        return []
    return [o.strip() for o in str(v).split(";") if o.strip() and not o.strip().startswith("[")]


def _bool(v: Any) -> bool | None:
    if v is None or v is pd.NA or (isinstance(v, float) and math.isnan(v)):
        return None
    if isinstance(v, (bool, np.bool_)):
        return bool(v)
    t = str(v).strip().lower()
    return True if t in ("true", "1", "yes", "y") else False if t in ("false", "0", "no", "n") else None


def historic_inputs(r: dict[str, Any], flags: dict[str, bool | None]) -> dict[str, bool | None]:
    """The resolver's three historic inputs. Pittsburgh gives a district name, Philadelphia true /
    false columns and a historic_status (individual, district_listed, district_area). A rating of
    contributing or significant is used only when a table carries one. Otherwise it stays unknown."""
    raw = r.get("historic_district")
    district = _bool(raw)
    if district is None:
        district = (
            True
            if _present(raw)
            else (
                flags.get("historic") if flags.get("historic") else (False if flags.get("historic") is False else None)
            )
        )
    status = str(r.get("historic_status") or "").strip().lower()
    contributing = _bool(r.get("historic_contributing"))
    if contributing is None and status:
        if "non" in status and "contributing" in status:
            contributing = False
        elif "contributing" in status or "significant" in status:
            contributing = True
    individual = _bool(r.get("historic_individual"))
    if status == "individual":
        individual = True
    if status.startswith("district"):
        district = True
    return {"historic_individual": individual, "historic_district": district, "historic_contributing": contributing}


MIN_HOUSE_HEIGHT_FT = 10.0  # a measured house lower than this is a bad reading (no one-story house is), so unknown


def house_height(r: dict[str, Any], blds: Sequence[fit.Building]) -> float | None:
    """The house height for the "no taller than the house" rules. A reading under MIN_HOUSE_HEIGHT_FT
    is treated as unknown, so the rule reads "house height unknown" instead of failing the unit."""
    hs = [b.height_ft for b in blds if b.role == "main" and b.height_ft is not None]
    h = max(hs) if hs else _num(r.get("main_bldg_height_ft"))
    return h if h is not None and h >= MIN_HOUSE_HEIGHT_FT else None


def story_heights(rule_place: str) -> dict[int, float] | None:
    """The rule file's own height by story count for a detached unit (envelope.max_height_by_stories)."""
    try:
        data = rulesmod.load_rules(rule_place)
    except ValueError:
        return None
    leaf = (data.get("envelope") or {}).get("max_height_by_stories") or {}
    out = {int(x["stories"]): float(x["max_height_ft"]) for x in leaf.get("value") or [] if x.get("max_height_ft")}
    return out or None


def resolver_lot(
    r: dict[str, Any],
    flags: dict[str, bool | None],
    alley: bool,
    has_accessory: bool | None,
    lot_sqft: float,
    height_ft: float | None,
) -> dict[str, Any]:
    """Map the lot's facts into the resolver's lot dict. `alley` is the rear-on-a-way test from the
    lot lines (alleys, and Ways in Pittsburgh), so the resolver's effective rear setback matches the fit."""
    htype = r.get("housing_type")
    return {
        "zoning_district": r.get("zoning") if _present(r.get("zoning")) else None,
        "overlays": overlays_of(r),
        "council_district": _int(r.get("council_district")),
        "ward": _int(r.get("ward")),
        "building_type": HOUSING_TO_BUILDING.get(str(htype), htype),
        "lot_sqft": lot_sqft,
        "house_sqft": _num(r.get("living_area")),
        "house_height_ft": height_ft,
        **historic_inputs(r, flags),
        "has_alley": alley,
        "has_accessory_building": has_accessory,
        # Site facts for the steep slope rows of a city file (rules.SITE_AREAS). The measured slope class
        # comes later, with the terrain block (add_site_lines).
        "steep_slope_area": flags.get("steep_slope"),
        "landslide_area": flags.get("landslide"),
        "undermined_area": flags.get("undermined"),
    }


def site_facts(rec: dict[str, Any]) -> dict[str, Any]:
    """The lot facts the steep slope rows read: the terrain block's measured class and the mapped area flags."""
    flags = (rec.get("zoning") or {}).get("flags") or {}
    terrain = rec.get("terrain") or {}
    return {
        "slope_class": terrain.get("slope_class"),
        "steep_slope_area": flags.get("steep_slope"),
        "landslide_area": flags.get("landslide"),
        "undermined_area": flags.get("undermined"),
    }


def add_site_lines(rec: dict[str, Any], ctx: Ctx) -> None:
    """Say the steep slope rows of the lot's rule file (site.steep_slopes) in each scenario's reasons, as the
    resolver does: last, in file order, for the forms allowed there. Run again after the terrain block changes:
    lines from an earlier pass are replaced. A file without site rows changes nothing."""
    data = rulesmod.load_rules(rulesmod._place_file(str((rec.get("lot") or {}).get("rule_file") or ctx.place)))
    rows = ((data.get("site") or {}).get("steep_slopes") or {}).get("value") or []
    if not rows:
        return
    texts = {row.get("text") for row in rows}
    facts = site_facts(rec)
    for rules in rec["rules"].values():
        lines = rulesmod._site_lines(data, facts, list(rules.get("types_allowed") or []))
        rules["reasons"] = [x for x in rules.get("reasons") or [] if x not in texts] + lines


# Rules pass 10 citation for a separation left out where no detached form is allowed. The record keeps 0 ft, not
# checked. The fit still draws a detached unit there for information (METHODS 1.x), so it keeps the planning
# separation from the house (fit_separation): with 0 ft an uncapped unit was placed against the house.
NO_DETACHED_SEPARATION = "not checked: no detached form is allowed here, so no separation applies"
NO_DETACHED_FIT_NOTE = (
    "no detached form is allowed: the unit drawn for information keeps the {:.0f} ft planning separation from the house"
)


def fit_separation(filled: dict[str, Any]) -> float | None:
    """The separation the fit uses where it is not the record's: the planning figure where rules pass 10 left
    the separation out because no detached form is allowed. None when the record's own figure applies."""
    cit = (filled.get("citations") or {}).get("separation_ft") or {}
    if filled.get("separation_ft") == 0.0 and cit.get("section") == NO_DETACHED_SEPARATION:
        return FALLBACK_SETBACKS_FT["separation_ft"]
    return None


def fill_rules(
    raw: dict[str, Any],
    district: str | None,
    contextual_front: float | None = None,
    not_checked: Sequence[str] = (),
    front_basis: str = "contextual",
) -> tuple[dict[str, Any], list[str]]:
    """Give the fit a number for every setback. A filled value is listed in `assumed` and cited as
    an assumption, so the record never shows a guess as law. `contextual_front` is the existing
    house's own front setback, used for a null front where the place sets fronts by context. Keys in
    `not_checked` get 0 ft (no limit applied) and a "not checked" citation instead of a fallback."""
    r = {**raw, "citations": dict(raw.get("citations") or {}), "assumed": list(raw.get("assumed") or [])}
    notes = []
    no_detached = "types_allowed" in raw and not set(raw.get("types_allowed") or []) & set(rulesmod.DETACHED_TYPES)
    for key in fit.REQUIRED_NUMBERS:
        if r.get(key) is not None:
            continue
        section = "planning assumption: no value in the rule files for this district"
        if key == "setback_front_ft" and contextual_front is not None:
            val = contextual_front
            if front_basis == "behind_house":
                section = "rear yard only: the unit stays behind the far side of the existing house"
                notes.append(f"front setback {val:.1f} ft: rear yard only, behind the existing house")
            else:
                section = "contextual front setback, taken from the existing house on this lot"
                notes.append(f"front setback {val:.1f} ft: contextual, taken from the existing house")
        elif key == "separation_ft" and key in not_checked and no_detached:
            # rules pass 10: no separation where no detached form is allowed (the town file's figure does not apply)
            val = 0.0
            section = NO_DETACHED_SEPARATION
            notes.append(f"{key} not checked: no detached form is allowed in district {district or 'unknown'}")
        elif key in not_checked:
            val = 0.0
            section = "not checked: the rule file gives no number here (see its note), so no limit is applied"
            notes.append(f"{key} not checked: district {district or 'unknown'} has no number in the rule file")
        else:
            val = (
                r["setback_rear_ft"]
                if key == "setback_rear_alley_ft" and r.get("setback_rear_ft") is not None
                else FALLBACK_SETBACKS_FT.get(key, FALLBACK_SETBACKS_FT["setback_rear_ft"])
            )
            notes.append(f"{key} {val:.0f} ft assumed: district {district or 'unknown'} has no value in the rule files")
        r[key] = val
        r["assumed"].append(key)
        r["citations"][key] = {
            "section": section,
            "url": None,
            "verified_on": None,
            "confidence": "unverified",
            "source_file": "build_lots",
        }
    return r, notes


# Rules pass 17: town keys the lot record keeps (lot_schema.json rules), so the app reads the path's qualifier and the
# per-form house share caps without parsing the reasons.
RECORD_TOWN_KEYS = ("approval_qualifier", "max_share_by_type")


def town_extras_to_reasons(rules: dict[str, Any], keep: bool = True) -> dict[str, Any]:
    """A town file resolves with extra keys (rulesmod.TOWN_KEYS) that the lot record has no place
    for yet. They are dropped. Its conditions (owner occupancy, floor area, design) are kept as
    reason lines, so the record still says them. City results carry none of these keys.
    keep: the record keeps RECORD_TOWN_KEYS (pass 17). False for a lot town held until its next
    lot rebuild (rulesmod.PASS17_HOLD_TOWNS)."""
    extra = [k for k in rulesmod.TOWN_KEYS if k in rules]
    if not extra:
        return rules
    out = {k: v for k, v in rules.items() if k not in rulesmod.TOWN_KEYS}
    if keep:
        out.update({k: rules[k] for k in RECORD_TOWN_KEYS if k in rules})
    reasons = list(out.get("reasons") or [])
    for c in rules.get("conditions") or []:
        # Only conditions this lot was not tested against. Met gates (house type, district) are noise.
        if c.get("effect") != "condition" or not c.get("condition") or c.get("met") is not None:
            continue
        line = f"Condition: {c['condition']} ({c.get('section') or 'rule file'})"
        if line not in reasons and c["condition"] not in " ".join(reasons):
            reasons.append(line)
    if rules.get("parking_reading"):
        line = f"Parking: {rules['parking_reading']}"
        if line not in reasons:
            reasons.append(line)
    # A form the town's code does not address (or bars) gets that status in place of a path. The lot
    # record holds paths only (lot_schema.json, the app's APPROVAL_PATHS): no ADU rule for the form means
    # a use variance, as the resolver says for a town that does not address ADUs; a bar is not allowed.
    for key in ("approval_by_type", "rule_path_by_type"):
        by_type = out.get(key)
        if not isinstance(by_type, dict):
            continue
        for form, value in list(by_type.items()):
            if value in STATUS_AS_PATH:
                by_type[form] = STATUS_AS_PATH[value]
                line = (
                    f"{form.replace('_', ' ').capitalize()}: the code {STATUS_WORDS[value]} "
                    f"this form, so it is shown as {STATUS_AS_PATH[value].replace('_', ' ')}"
                )
                if key == "approval_by_type" and line not in reasons:
                    reasons.append(line)
    # The lot's own path can carry the same status (Pine: every form open to the lot is one the code conflicts
    # on), and the record holds paths only, so it is read the same way.
    top = out.get("approval_path")
    if top in STATUS_AS_PATH:
        out["approval_path"] = STATUS_AS_PATH[top]
        line = f"The code {STATUS_WORDS[top]} the forms open to this lot, so it is shown as {STATUS_AS_PATH[top].replace('_', ' ')}"
        if line not in reasons:
            reasons.append(line)
    out["reasons"] = reasons
    return out


STATUS_AS_PATH = {"not_addressed": "variance", "prohibited": "not_allowed", "in_conflict": "variance"}
STATUS_WORDS = {"not_addressed": "does not address", "prohibited": "bars", "in_conflict": "conflicts on"}


def cite_type_paths(rules: dict[str, Any]) -> None:
    """citations["approval_by_type.<type>"], where the app reads each type's section, filled from
    the resolver's citations_by_type."""
    for t, c in (rules.get("citations_by_type") or {}).items():
        if c:
            rules["citations"][f"approval_by_type.{t}"] = dict(c)


def type_paths(rules: dict[str, Any]) -> dict[str, str]:
    """Approval path per ADU type as the app shows it: the rule's own path where the only reason it
    differs is a lot condition (no garage or outbuilding), the lot's path otherwise. Whether the lot
    has the structure shows in the fit (limiting no_garage), not as 'not allowed'."""
    by_lot = rules.get("approval_by_type") or {}
    by_rule = rules.get("rule_path_by_type") or {}
    cond = rules.get("lot_conditions_by_type") or {}
    return {t: (by_rule.get(t, p) if t in cond else p) for t, p in by_lot.items()}


def fit_rules(rules: dict[str, Any]) -> dict[str, Any]:
    """Rules as the fit reads them: a type whose path is held back only by a lot condition stays
    in types_allowed, so the fit says why (no_garage) instead of type_not_allowed."""
    paths = type_paths(rules)
    if not paths:
        return rules
    ok = [t for t in rulesmod.ALL_TYPES if paths.get(t) in OK_PATHS]
    return {**rules, "types_allowed": ok, "allowed": bool(rules.get("allowed")) or bool(ok)}


def house_front_setback(edges: fit.EdgeInfo, house: BaseGeometry | None) -> float | None:
    """Distance from the front lot line to the house, rounded down to half a foot. None without a
    house or a street-facing front."""
    if house is None or house.is_empty or not edges.street_edge or not edges.front:
        return None
    front = _union(edges.edges[i].line for i in edges.front)
    return math.floor(float(front.distance(house)) * 2) / 2 if front is not None else None


def house_rear_line_setback(edges: fit.EdgeInfo, house: BaseGeometry | None) -> float | None:
    """Distance from the front lot line to the far side of the house (the start of the rear yard),
    rounded up to half a foot. None without a house or a street-facing front."""
    if house is None or house.is_empty or not edges.street_edge or not edges.front:
        return None
    front = _union(edges.edges[i].line for i in edges.front)
    if front is None:
        return None
    far = max(float(front.distance(shapely.Point(xy))) for xy in shapely.get_coordinates(house))
    return math.ceil(far * 2) / 2


def mark_party_walls(edges: fit.EdgeInfo, house: BaseGeometry | None, housing: Any) -> list[int]:
    """Side lines shared with an attached neighbor get a 0 ft setback. A twin has one (the side the
    house runs along most), a row or multi-unit house can have two. Returns their ids."""
    if house is None or house.is_empty or housing in DETACHED_HOUSING:
        return []
    zone = house.buffer(PARTY_WALL_TOL_FT, quad_segs=2)
    touch = {}
    for i in edges.side:
        if edges.edges[i].setback_ft is not None:  # a side street line, not a shared wall
            continue
        line = edges.edges[i].line
        t = float(line.intersection(zone).length)
        if t >= min(PARTY_WALL_MIN_FT, 0.5 * line.length):
            touch[i] = t
    if housing == "semi_detached" and len(touch) > 1:
        best = max(touch, key=lambda i: touch[i])
        touch = {best: touch[best]}
    for i in touch:
        edges.edges[i] = dataclasses.replace(edges.edges[i], setback_ft=0.0)
    return sorted(touch)


def garage_test(b: fit.Building, house: BaseGeometry | None, edges: fit.EdgeInfo, near: Near) -> list[str]:
    """Reasons an accessory outline is not a garage candidate under the strict test. Empty = passes."""
    why = []
    if house is not None and not house.is_empty:
        if b.polygon.distance(house) < GARAGE_MIN_GAP_FT:
            why.append("touches the house")
        if edges.street_edge and edges.front:
            front = _union(edges.edges[i].line for i in edges.front)
            if front is not None:
                rear_face = max(front.distance(shapely.Point(xy)) for xy in shapely.get_coordinates(house))
                if front.distance(b.polygon.centroid) < rear_face - GARAGE_BEHIND_TOL_FT:
                    why.append("beside or in front of the house")
    access = _union([near.streets, near.ways, near.other])
    if access is None or b.polygon.distance(access) > GARAGE_ACCESS_FT:
        why.append(f"no street, alley or drive within {GARAGE_ACCESS_FT:.0f} ft")
    return why


def tighten_garages(
    pairs: list[tuple[dict[str, Any], fit.Building]],
    r: dict[str, Any],
    edges: fit.EdgeInfo,
    near: Near,
    notes: list[str],
) -> list[tuple[dict[str, Any], fit.Building]]:
    """Strict garage test. A failing outline stays a hard block ('other'). An OPA record of a
    detached garage confirms the largest accessory outline."""
    house = _union(b.polygon for _, b in pairs if b.role == "main")
    opa = str(r.get("garage_type") or "").split(".")[0] == OPA_DETACHED_GARAGE
    acc = [b for _, b in pairs if b.role in ("garage", "other") and b.area_sqft >= GARAGE_MIN_SQFT]
    confirmed = max(acc, key=lambda b: b.area_sqft) if opa and acc else None
    out = []
    for row, b in pairs:
        if b.role == "garage" or b is confirmed:
            why = [] if b is confirmed else garage_test(b, house, edges, near)
            if why:
                notes.append(f"accessory building {row.get('building_id')} is not taken as a garage: {', '.join(why)}")
                b = dataclasses.replace(b, role="other")
            elif b.role != "garage":
                notes.append(
                    f"accessory building {row.get('building_id')} taken as a garage: the assessor records a detached garage"
                )
                b = dataclasses.replace(b, role="garage")
        out.append((row, b))
    return out


def _rules_key(r: dict[str, Any]) -> str:
    """What the fit reads from the rules. Same key, same fit."""
    return json.dumps({k: v for k, v in r.items() if k not in ("citations", "assumed")}, sort_keys=True, default=str)


def geo(g: BaseGeometry | None, epsg: int, simplify: bool = False) -> dict[str, Any] | None:
    if g is None or g.is_empty:
        return None
    if simplify:
        # Grow by the tolerance first so the simplified outline still covers the true one,
        # and every spot drawn inside it stays inside.
        g = g.buffer(SIMPLIFY_FT, quad_segs=2, join_style="mitre").simplify(SIMPLIFY_FT, preserve_topology=True)
    if g.geom_type in ("Polygon", "MultiPolygon"):
        # Slivers under a square foot are noise from the setback cuts. Drop them.
        parts = [p for p in shapely.get_parts(g) if p.area >= MIN_PART_SQFT]
        if not parts:
            return None
        g = parts[0] if len(parts) == 1 else shapely.MultiPolygon(parts)
    return lotmod.geojson_wgs84(g, epsg, COORD_DIGITS)


def buildable_rec(b: fit.Buildable, epsg: int, front: BaseGeometry | None = None) -> dict[str, Any]:
    """Buildable ground as stored. With `front`, the ground in front of the house is left out
    (the fit put the unit behind the house) and only its area is kept."""
    keep, clear, front_sqft = b.keep, b.clear, 0.0
    if front is not None and not front.is_empty:
        front_sqft = float(keep.intersection(front).area)
        keep, clear = fit._polygons_only(keep.difference(front)), fit._polygons_only(clear.difference(front))
    keep_g = geo(keep, epsg, simplify=True)
    # Without sheds clear equals keep. Store it once more only when it differs.
    clear_g = keep_g if b.soft.is_empty else geo(clear, epsg, simplify=True)
    return {
        "keep": keep_g,
        "keep_sqft": round(float(keep.area), 1),
        "clear": clear_g,
        "clear_sqft": round(float(clear.area), 1),
        "front_sqft": round(front_sqft, 1),
    }


def with_clearance(shape: fit.LotShape, blds: Sequence[fit.Building], rules: dict[str, Any]) -> fit.LotShape:
    """Keep new units clear of accessory buildings. Garages and other buildings stay as hard
    blocks with the clearance around them. Sheds stay soft (they could go), with the same clearance."""
    fire = rules.get("fire_separation") or {}
    clr = float(fire.get("rated_wall_below_ft") or ACCESSORY_CLEARANCE_FT)
    hard = _union(b.polygon.buffer(clr, quad_segs=4) for b in blds if b.role in ("garage", "other"))
    soft = _union(b.polygon.buffer(clr, quad_segs=4) for b in blds if b.role == "shed")
    # pool_blocks is the fit's hard block slot and tree_blocks its soft one.
    return dataclasses.replace(shape, pool_blocks=hard, tree_blocks=soft)


def rules_for_type(rules: dict[str, Any], adu_type: str) -> dict[str, Any]:
    """Rules as the fit sees them for one ADU type: that type's height limit, and for a town file the
    type's own size cap and share cap where the file has no cap for every form (SIZE_BY_TYPE)."""
    heights = rules.get("max_height_by_type") or {}
    out = {**rules, "max_height_ft": heights[adu_type]} if adu_type in heights else rules
    sizes = rules.get(SIZE_BY_TYPE)
    if sizes:
        size = (sizes.get("max_size_by_type") or {}).get(adu_type)
        share = (sizes.get("max_share_by_type") or {}).get(adu_type)
        if out.get("max_size_sqft") is None and size is not None:
            out = {**out, "max_size_sqft": size}
        if out.get("max_share_of_house") is None and share is not None and adu_type in sizes.get("share_forms", ()):
            out = {**out, "max_share_of_house": share}
    return out


# Private key: a town file's per-form caps, carried from the resolver to the fit (never written).
SIZE_BY_TYPE = "_size_by_type"


def bearing_deg(spot: BaseGeometry, angle_deg: float, epsg: int) -> float:
    """True-north bearing of a direction given in the local grid (counterclockwise from grid east).
    Measured on the ground, so grid convergence is handled. 0 to 180, clockwise from north."""
    from pyproj import Geod

    c = spot.centroid
    a = math.radians(angle_deg)
    t = lotmod._to_wgs84(epsg)
    (x0, x1), (y0, y1) = t.transform([c.x, c.x + 50 * math.cos(a)], [c.y, c.y + 50 * math.sin(a)])
    az = Geod(ellps="WGS84").inv(x0, y0, x1, y1)[0]
    return round(az % 180.0, 1)


@functools.lru_cache(maxsize=4096)
def _spot_cover_cached(place: str, wkb: bytes) -> tuple[tuple[str, Any], ...] | None:
    from pipeline.vision.cover_lookup import cover_in_polygon

    try:
        out = cover_in_polygon(place, shapely.from_wkb(wkb))
    except Exception:  # noqa: BLE001  no cover map here: leave the spot without cover
        return None
    return tuple(sorted(out.items()))


def spot_cover(place: str, spot: BaseGeometry, epsg: int) -> dict[str, Any] | None:
    """Tree, open, building and hard surface (sq ft) inside a spot, from the cover map: canopy a
    new unit would remove and ground it would cover."""
    if not SPOT_COVER or spot is None or spot.is_empty:
        return None
    t = lotmod._to_wgs84(epsg)
    g = shapely.transform(spot, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1])))
    hit = _spot_cover_cached(place, shapely.to_wkb(g))
    return None if hit is None else dict(hit)


def add_spot_cover(d: dict[str, Any] | None, res: fit.FitResult | None, ctx: Ctx) -> None:
    """spot_cover on the detached fit and its second unit, when there is a spot and a cover map."""
    if d is None or res is None or not ctx.spot_cover:
        return
    for part, r in ((d, res), (d.get("second"), res.second)):
        if part is not None and r is not None and r.spot is not None and "spot_cover" not in part:
            part["spot_cover"] = spot_cover(ctx.place, r.spot, ctx.crs)


def fit_record(res: fit.FitResult, epsg: int, shrink: bool) -> dict[str, Any]:
    """The fit as stored. New-unit spots are drawn a hair smaller (SPOT_SHRINK_FT) so they stay
    inside the stored buildable outline. Sizes are the computed ones."""

    def conv(g: BaseGeometry) -> dict[str, Any] | None:
        if shrink:
            g = g.buffer(-SPOT_SHRINK_FT, join_style="mitre")
        return lotmod.geojson_wgs84(g, epsg)

    d = res.to_dict(geom=conv)
    for part, r in ((d, res), (d.get("second"), res.second)):
        if part is not None and r is not None:
            part["bearing_deg"] = (
                bearing_deg(r.spot, r.angle_deg, epsg) if r.spot is not None and r.angle_deg is not None else None
            )
    return d


def run_scenario(
    shape: fit.LotShape, blds: list[fit.Building], rules: dict[str, Any], epsg: int
) -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, fit.FitResult]]:
    """Buildable ground and one fit per type: detached always (it carries the limiting reason even
    where ADUs are not allowed), the other types when the scenario gives them a legal path."""
    by_type = type_paths(rules)
    rules = fit_rules(rules)
    shape = with_clearance(shape, blds, rules)
    b = fit.buildable_area(shape, blds, rules)
    allowed = set(rules.get("types_allowed") or [])
    types = [t for t in FIT_TYPES if t == "detached_new" or t in allowed]
    results = {t: fit.fit_adu(shape, blds, rules_for_type(rules, t), t) for t in types}
    house = _union(x.polygon for x in blds if x.role == "main")
    # The fit never places a new unit in front of the house, so that ground is never buildable.
    front = fit.front_yard(shape, house) if house is not None else None
    fits = {}
    for t, res in results.items():
        d = fit_record(res, epsg, shrink=(t == "detached_new"))
        # The fit copies every rule reason into this note, for each type and scenario. That copy
        # made records bigger than gzip's 32 kB window. The reasons stay in rules.reasons.
        allowed = d["checks"].get("allowed")
        if allowed and allowed.get("note") == "; ".join(rules.get("reasons") or []):
            allowed["note"] = "see rules.reasons"
        d["approval_path"] = by_type.get(t)
        d["max_height_ft"] = rules_for_type(rules, t).get("max_height_ft")
        fits[t] = d
    return buildable_rec(b, epsg, front), fits, results


@functools.lru_cache(maxsize=1)
def _rents() -> tuple[dict[str, dict[int, float]], int | None]:
    """SAFMR rents {zip: {bedrooms: rent}} for Pennsylvania, read once per process."""
    try:
        t = market.load_safmr()
    except (OSError, ValueError):
        return {}, None
    year = int(t["fiscal_year"].max()) if len(t) else None
    return market.rent_table_for_zips(sorted(t["zip"].unique()), t), year


def money_of(r: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
    z = facts_of(r)["zip"]
    table, year = _rents()
    rents = table.get(z) if z else None
    return {
        "zip": z,
        "rent_by_bedroom": {f"b{k}": (rents or {}).get(k) for k in range(4)},
        "rent_source": "hud_safmr" if rents else None,
        "rent_fiscal_year": year if rents else None,
        **ctx.money,
    }


def cost_index(place: Place) -> dict[str, Any]:
    """Place build cost over the reference area, from shared/assumptions.json."""
    path = rulesmod.RULES_DIR.parent / "assumptions.json"
    try:
        table = json.loads(path.read_text())["items"]["cost.area_cost_factor"]["table"]
        return {
            "cost_index": round(table[place.cost_key] / table["reference"], 3),
            "cost_index_key": f"cost.area_cost_factor.{place.cost_key}",
        }
    except (OSError, KeyError, ValueError, ZeroDivisionError):
        return {"cost_index": None, "cost_index_key": None}


def facts_of(r: dict[str, Any]) -> dict[str, Any]:
    sale = r.get("sale_date")
    sale_s = None
    if _present(sale) and not pd.isna(sale):
        ts = pd.Timestamp(sale)
        # a text that reads as "no date" gives NaT, not a Timestamp: leave the sale date empty
        if isinstance(ts, pd.Timestamp):
            sale_s = ts.date().isoformat()
    z = str(r.get("zip") or "").strip()[:5]
    return {
        "year_built": _int(r.get("year_built")),
        "living_sqft": _num(r.get("living_area")),
        "stories": _num(r.get("stories")),
        "assessed_value": _num(r.get("value_total", r.get("market_value"))),
        "last_sale_date": sale_s,
        "last_sale_price": _num(r.get("sale_price")),
        "zip": z if len(z) == 5 and z.isdigit() else None,
    }


def quality_of(r: dict[str, Any], edges: fit.EdgeInfo, notes: list[str], has_main: bool, ctx: Ctx) -> dict[str, Any]:
    conf = "high"
    if (
        edges.confidence == "medium"
        or bool(r.get("main_bldg_split"))
        or bool(r.get("zoning_split"))
        or r.get("building_sane") is False
    ):
        conf = "medium"
    if edges.confidence == "low" or not has_main or any("parts" in n for n in notes):
        conf = "low"
    extra = []
    if bool(r.get("main_bldg_split")):
        extra.append("house outline was cut from a shared outline (twin or row) along the lot line")
    if bool(r.get("zoning_split")):
        extra.append("lot crosses a zoning district line: the larger district is used")
    if not has_main:
        extra.append("no house outline on this lot")
    if r.get("cv_source") is not None and ctx.place in COVER_NOTES:
        extra.append(COVER_NOTES[ctx.place])
    if _bool(r.get("cv_built_after")):
        extra.append("built after the land cover was mapped: cover shows the lot before the house")
    return {
        "imagery_date": ctx.imagery_date,
        "data_dates": dict(ctx.data_dates),
        "confidence": conf,
        "assumptions": list(BASE_ASSUMPTIONS) + extra + notes,
    }


def build_lot(
    r: dict[str, Any], brows: Sequence[dict[str, Any]], near: Near, ctx: Ctx
) -> tuple[dict[str, Any], dict[str, Any]]:
    """One lot record and its index row."""
    epsg = ctx.crs
    notes: list[str] = []
    poly = lot_polygon(r["geometry"], notes)
    pairs = to_buildings(brows, _num(r.get("stories")))
    house = _union(b.polygon for _, b in pairs if b.role == "main")
    if ctx.abc_fronts:
        edges = classify_abc(poly, house if house is not None else shapely.Polygon(), near, notes)
    else:
        edges = classify(poly, house if house is not None else shapely.Polygon(), near, notes, r.get("address"))
    if ctx.strict_garage:
        pairs = tighten_garages(pairs, r, edges, near, notes)
    blds = [b for _, b in pairs]
    walls = mark_party_walls(edges, house, r.get("housing_type"))
    if walls:
        notes.append(f"party wall on {len(walls)} side lot line(s): no side yard there")
    hard = _num(r.get("cv_hard_surface_sqft"))
    shape = fit.LotShape(poly, edges, living_sqft=_num(r.get("living_area")), hard_surface_sqft=hard)
    # A multi-town place names the lot's rule file per lot. Otherwise the place itself is the rule file.
    rule_place = rule_place_of(r, ctx)
    front_mode = dict(ctx.front_by_rule_file).get(rule_place, ctx.front_when_null)
    ctx_front = (
        house_front_setback(edges, house)
        if front_mode == "contextual"
        else house_rear_line_setback(edges, house)
        if front_mode == "behind_house"
        else None
    )
    flags = flags_for(r)
    # The real fact goes to the resolver. Its extra keys keep the rule's own path per type apart
    # from this lot's facts (rule_path_by_type, lot_conditions_by_type).
    has_acc = any(b.role in ("garage", "shed") for b in blds)
    way = edges.alley or (ctx.way_gate_counts_corner and edges.corner)
    if way and not edges.alley:
        notes.append("corner lot: the street side lot line counts as abutting a way for a detached ADU")
    if ctx.abc_fronts and not way and rear_on_street(edges, near):
        way = True
        notes.append("through lot: a street abuts the rear lot line, which counts as access for a detached ADU")
    rlot = resolver_lot(r, flags, way, has_acc, float(poly.area), house_height(r, blds))

    rules_out: dict[str, Any] = {}
    buildable: dict[str, Any] = {}
    fits: dict[str, Any] = {}
    raw_res: dict[str, dict[str, fit.FitResult]] = {}
    cache: dict[str, tuple[Any, Any, Any]] = {}
    for s in SCENARIOS:
        raw = rulesmod.resolve(rule_place, s, rlot, extra=True)
        keep = rulesmod._place_file(rule_place) not in rulesmod.PASS17_HOLD_TOWNS  # pass 17: held lot towns
        resolved = town_extras_to_reasons(raw, keep=keep)
        filled, fill_notes = fill_rules(resolved, rlot["zoning_district"], ctx_front, ctx.not_checked, front_mode)
        notes += [n for n in fill_notes if n not in notes]
        # the record keeps the qualifier and the per-form shares (pass 17). The fit reads the shares from SIZE_BY_TYPE
        fit_in = {k: v for k, v in filled.items() if k not in RECORD_TOWN_KEYS}
        sep = fit_separation(filled)
        if sep is not None:  # the record keeps 0 ft (not checked), the drawn unit keeps clear of the house
            fit_in = {**fit_in, "separation_ft": sep}
            note = NO_DETACHED_FIT_NOTE.format(sep)
            if note not in notes:
                notes.append(note)
        if not ctx.share_cap_from_footprint and filled.get("max_share_of_house") is not None and not shape.living_sqft:
            fit_in = {**fit_in, "max_share_of_house": None}  # the record keeps the cap, the fit skips it
            note = "share-of-house size cap not checked: no living area on file for this house"
            if note not in notes:
                notes.append(note)
        if raw.get("max_size_by_type") or raw.get("max_share_by_type"):
            # Per-form caps of a town file. A share cap needs the house size: the living area, or the
            # footprint where the place allows it or the file's share is of the footprint.
            fp_forms = dict(ctx.footprint_share).get(rule_place, ())
            share_forms = [
                t for t in rulesmod.ALL_TYPES if shape.living_sqft or ctx.share_cap_from_footprint or t in fp_forms
            ]
            fit_in = {
                **fit_in,
                SIZE_BY_TYPE: {
                    "max_size_by_type": raw.get("max_size_by_type"),
                    "max_share_by_type": raw.get("max_share_by_type"),
                    "share_forms": share_forms,
                },
            }
        heights = story_heights(rule_place)
        if heights:
            fit_in = {**fit_in, "story_height_ft": heights}
            filled = {**filled, "story_height_ft": {str(k): v for k, v in heights.items()}}
        key = _rules_key(fit_in)
        if key not in cache:  # scenarios with the same rules (Pittsburgh local reform) share a fit
            cache[key] = run_scenario(shape, blds, fit_in, epsg)
        buildable[s], fits[s], raw_res[s] = cache[key]
        cite_type_paths(filled)
        rules_out[s] = filled
        add_spot_cover(fits[s].get("detached_new"), raw_res[s].get("detached_new"), ctx)

    if any(t == "attached" for s in SCENARIOS for t in rules_out[s]["types_allowed"] or []):
        notes.append("attached ADUs are allowed but not modeled: the internal fit stands in for them")
    clr = (rules_out["today"].get("fire_separation") or {}).get("rated_wall_below_ft") or ACCESSORY_CLEARANCE_FT
    notes.append(
        f"a new unit keeps {clr:.0f} ft from garages and sheds (planning clearance, closer needs a rated wall)"
    )
    record = {
        "schema_version": lotmod.SCHEMA_VERSION,
        "lot": lot_part(r, poly, edges, ctx, notes),
        "buildings": [building_rec(row, b, epsg) for row, b in pairs],
        "cover": cover_of(r, float(poly.area)),
        "objects": [],
        "zoning": {
            "district": rlot["zoning_district"],
            "overlays": rlot["overlays"],
            "council_district": None if rlot["council_district"] is None else str(rlot["council_district"]),
            "flags": flags,
        },
        "rules": rules_out,
        "buildable": buildable,
        "fit": fits,
        "facts": facts_of(r),
        "money": money_of(r, ctx),
        "quality": quality_of(r, edges, notes, house is not None, ctx),
    }
    return record, index_row(r, record, raw_res, blds, edges, ctx)


def lot_part(
    r: dict[str, Any], poly: shapely.Polygon, edges: fit.EdgeInfo, ctx: Ctx, notes: list[str]
) -> dict[str, Any]:
    pin = str(r.get("pin") or r.get("parcel_id") or r["lot_id"])
    lot_id = record_id(r["lot_id"], pin, ctx.county_fips)
    part: dict[str, Any] = {
        "id": lot_id,
        "parcel_id": pin,
        "address": str(r["address"]) if _present(r.get("address")) else None,
        "place": ctx.place,
        "county_fips": ctx.county_fips,
        "tract": str(r["tract"]),
        "crs_local": ctx.crs,
        "polygon": geo(poly, ctx.crs),
        "area_sqft": round(float(poly.area), 1),
    }
    if _present(r.get("rule_file")):  # a county place: the lot's own town
        part["rule_file"] = str(r["rule_file"])
        part["municipality"] = str(r["municipality"]) if _present(r.get("municipality")) else None
    part.update(lotmod.edges_part(edges, ctx.crs))
    part["shape_notes"] = list(part["shape_notes"]) + [n for n in notes if n.startswith("lot has")]
    return part


def record_id(table_id: Any, pin: Any, county_fips: str) -> str:
    """Record lot id. Tables now carry <county FIPS>-<parcel id>. Older Pittsburgh tables used pgh-<pin>."""
    lid = str(table_id)
    return lid if lid.startswith(county_fips + "-") else f"{county_fips}-{pin or lid}"


def building_rec(row: dict[str, Any], b: fit.Building, epsg: int) -> dict[str, Any]:
    return {
        "id": str(row.get("building_id") or ""),
        "polygon": geo(b.polygon, epsg),
        "height_ft": None if b.height_ft is None else round(b.height_ft, 1),
        "height_source": (
            str(row["height_source"]) if _present(row.get("height_source")) and b.height_ft is not None else None
        ),
        "role": b.role,
        "source": b.source,
        "area_sqft": round(b.area_sqft, 1),
    }


# ---------------------------------------------------------------- index row


def _m2(sqft: float | None) -> float | None:
    return None if sqft is None else round(sqft * 0.09290304, 1)


def rule_place_of(r: dict[str, Any], ctx: Ctx) -> str:
    """The rule file a lot resolves on: its own `rule_file` in a multi-town place, else the place."""
    return str(r["rule_file"]) if _present(r.get("rule_file")) else ctx.place


def old_rule_fields(place: str, rules: dict[str, Any]) -> dict[str, str | None]:
    """rule_lot / rule_why in the old app meaning: Philadelphia only, conversion_only where a unit
    inside the house or a conversion has a legal path today, variance otherwise. Null elsewhere."""
    if place != "philadelphia":
        return {"rule_lot": None, "rule_why": None}
    by_type = type_paths(rules)
    ok = any(by_type.get(t) in OK_PATHS for t in ("internal", "garage_conversion", "attached"))
    reasons = [x for x in rules.get("reasons") or [] if x]
    return {"rule_lot": "conversion_only" if ok else "variance", "rule_why": reasons[0] if reasons else None}


def _room(res: fit.FitResult) -> float:
    c = res.checks.get("room")
    return float(c.value or 0.0) if c is not None else 0.0


def index_row(
    r: dict[str, Any],
    rec: dict[str, Any],
    res: dict[str, dict[str, fit.FitResult]],
    blds: list[fit.Building],
    edges: fit.EdgeInfo,
    ctx: Ctx,
) -> dict[str, Any]:
    """Compact row: the current app's field names first, then the new detail beside them."""
    lot = rec["lot"]
    today = res["today"]["detached_new"]
    rules_today = rec["rules"]["today"]
    room_keep = _room(today)
    room_clear = float(today.largest_if_cleared_sqft or room_keep)
    garages = [b for b in blds if b.role == "garage"]
    row: dict[str, Any] = {
        "lot_id": lot["id"],
        "parcel_id": lot["parcel_id"],
        "source_lot_id": str(r.get("legacy_id") or r["lot_id"]),
        "place": ctx.place,
        "tract": lot["tract"],
        "rule_file": rule_place_of(r, ctx),
        "municipality": str(r["municipality"]) if _present(r.get("municipality")) else None,
        "lon": _num(r.get("lon")),
        "lat": _num(r.get("lat")),
        "address": lot["address"],
        "housing_type": r.get("housing_type"),
        "units": _int(r.get("units")),
        "zoning": rec["zoning"]["district"],
        "council_district": rec["zoning"]["council_district"],
        # Old app contract. No land cover yet, so open and tree areas are unknown and
        # "keep trees" means keeping sheds only.
        "lot_m2": round(lot["area_sqft"] * 0.09290304, 1),
        "open_m2": _m2((rec["cover"].get("open") or {}).get("sqft")),
        "tree_m2": _m2((rec["cover"].get("tree") or {}).get("sqft")),
        # Physical fit of the 600 sq ft box, as in the old raster contract. Legality is in rule_lot
        # and the approval_* columns.
        "fits": room_clear >= APP_FIT_SQFT - 1e-6,
        "fits_keep_trees": room_keep >= APP_FIT_SQFT - 1e-6,
        "max_fit_sqft": int(min(round(room_clear), APP_MAX_FIT_SQFT)),
        "max_fit_keep_trees_sqft": int(min(round(room_keep), APP_MAX_FIT_SQFT)),
        **old_rule_fields(ctx.place, rules_today),
        "lot_sqft": lot["area_sqft"],
        "room_sqft": round(room_keep),
    }
    for s in SCENARIOS:
        d = res[s]["detached_new"]
        second = d.second
        row[f"allowed_{s}"] = bool(rec["rules"][s]["allowed"])
        row[f"approval_{s}"] = rec["rules"][s]["approval_path"]
        by_type = type_paths(rec["rules"][s])
        row[f"approval_detached_{s}"] = by_type.get("detached_new")
        row[f"approval_internal_{s}"] = by_type.get("internal")
        row[f"approval_garage_{s}"] = by_type.get("garage_conversion")
        row[f"historic_path_{s}"] = bool(rec["rules"][s].get("historic_path"))
        row[f"detached_fits_{s}"] = bool(d.fits)
        row[f"detached_sqft_{s}"] = int(round(d.largest_sqft)) if d.fits else 0
        row[f"limiting_{s}"] = d.limiting
        row[f"two_units_{s}"] = bool(d.fits and second is not None and second.fits)
        row[f"second_sqft_{s}"] = int(round(second.largest_sqft)) if second is not None and second.fits else 0
    g = res["today"].get("garage_conversion")
    og = res["today"].get("over_garage")
    inn = res["today"].get("internal")
    row.update(
        {
            "garage_present": bool(garages),
            "garage_sqft": round(max(b.area_sqft for b in garages)) if garages else None,
            "garage_conversion_fits_today": bool(g.fits) if g else False,
            "over_garage_fits_today": bool(og.fits) if og else False,
            "internal_fits_today": bool(inn.fits) if inn else False,
            "edge_confidence": edges.confidence,
            "corner": edges.corner,
            "alley": edges.alley,
            "flag_lot": edges.flag_lot,
            "street_edge": edges.street_edge,
            "steep_slope": rec["zoning"]["flags"]["steep_slope"],
            "landslide": rec["zoning"]["flags"]["landslide"],
            "flood": rec["zoning"]["flags"]["flood"],
            "historic": rec["zoning"]["flags"]["historic"],
            "building_split": bool(r.get("main_bldg_split")) if _present(r.get("main_bldg_split")) else False,
            "n_buildings": len(blds),
            "confidence": rec["quality"]["confidence"],
            "party_walls": sum(1 for e in rec["lot"].get("edges", []) if e.get("party_wall")),
            "tree_pct": (rec["cover"].get("tree") or {}).get("pct"),
            "spot_tree_sqft_today": ((rec["fit"]["today"]["detached_new"].get("spot_cover") or {}).get("tree_sqft")),
            "spot_tree_sqft_state_reform": (
                (rec["fit"]["state_reform"]["detached_new"].get("spot_cover") or {}).get("tree_sqft")
            ),
            "impervious_pct": rec["cover"].get("impervious_pct"),
            "cover_source": rec["cover"].get("source"),
            "rent_b1": rec["money"]["rent_by_bedroom"].get("b1"),
            "rent_b2": rec["money"]["rent_by_bedroom"].get("b2"),
        }
    )
    return row


# ---------------------------------------------------------------- tract work unit


@dataclass
class TractJob:
    tract: str
    lots: list[dict[str, Any]]  # lot rows, geometry as WKB
    buildings: dict[str, list[dict[str, Any]]]  # lot_id -> building rows, geometry as WKB
    streets: list[tuple[str, str, bytes]] | list[tuple[str, str, bytes, str]]  # (kind, st_type, WKB[, frontage])
    expected: int  # lots in the tract (a --limit run builds fewer)
    street_names: list[str] = field(default_factory=list)  # one per street row, "" when unnamed


@dataclass
class TractResult:
    tract: str
    expected: int
    ok: int
    errors: list[dict[str, Any]] = field(default_factory=list)
    seconds: float = 0.0
    detail_bytes: int = 0
    split_geometry: bool = False
    files: list[str] = field(default_factory=list)
    data_version: str = ""


class StreetIndex:
    """Street lines of one tract with a spatial index, split into fronts, ways and private roads."""

    def __init__(self, rows: Sequence[tuple[Any, ...]], way_types: Sequence[str] = (), names: Sequence[str] = ()):
        self.geoms = np.array([shapely.from_wkb(r[2]) for r in rows], dtype=object)
        # Street name cores ("INTERBORO" for "Interboro Ave"), to find the street a lot's address is on.
        self.core = np.array([street_core(n) for n in names], dtype=object) if len(names) == len(rows) else None
        self.group = np.array([street_group(r[0], r[1], way_types) for r in rows], dtype=object)
        self.frontage = np.array([r[3] if len(r) > 3 else "" for r in rows], dtype=object)
        self.has_classes = bool(len(rows)) and any(len(r) > 3 for r in rows)
        self.tree = shapely.STRtree(self.geoms) if len(rows) else None

    def near(self, poly: BaseGeometry) -> Near:
        if self.tree is None:
            return Near(None, None, None)
        idx = self.tree.query(poly, predicate="dwithin", distance=STREET_SEARCH_FT)

        def pick(name: str) -> BaseGeometry | None:
            return _union(self.geoms[idx][self.group[idx] == name])

        classes = None
        if self.has_classes:
            street = self.group[idx] == "street"
            classes = {c: _union(self.geoms[idx][street & (self.frontage[idx] == c)]) for c in ("A", "B", "C")}
        by_name: dict[str, BaseGeometry] | None = None
        if self.core is not None:
            groups: dict[str, list[Any]] = {}
            for i in idx:
                if self.group[i] in ("street", "way") and self.core[i]:
                    groups.setdefault(self.core[i], []).append(self.geoms[i])
            by_name = {k: _union(v) for k, v in groups.items()}
        return Near(pick("street"), pick("way"), pick("other"), classes, by_name)


SKIP_KINDS = {"highway", "expressway", "ramp", "walkway"}


def street_group(kind: Any, st_type: Any, way_types: Sequence[str] = ("WAY",)) -> str:
    """street: can be a front. way: an alley, or a street whose suffix names a lane in this place.
    other: private roads and drives, a front only when nothing else is near. Highways, ramps and
    walkways are dropped: no house fronts them."""
    k = str(kind or "").lower()
    t = str(st_type or "").strip().upper()
    if k == "alley" or (k == "street" and t in way_types):
        return "way"
    if k == "street":
        return "street"
    if k in SKIP_KINDS:
        return "skip"
    return "other"


def build_tract(job: TractJob, ctx: Ctx, out: str) -> TractResult:
    """Build, validate and write every lot of one tract. A crash on one lot is recorded and skipped."""
    t0 = time.perf_counter()
    # GEOS sets a harmless floating point flag on some valid unions and simplifies (see fit._quiet).
    warnings.filterwarnings("ignore", "invalid value encountered", RuntimeWarning)
    streets = StreetIndex(job.streets, ctx.way_types, job.street_names)
    records, rows, errors = [], [], []
    for r in job.lots:
        r = {**r, "geometry": shapely.from_wkb(r["geometry"])}
        brows = [{**b, "geometry": shapely.from_wkb(b["geometry"])} for b in job.buildings.get(r["lot_id"], [])]
        try:
            rec, row = build_lot(r, brows, streets.near(r["geometry"]), ctx)
            problems = lotmod.validate(rec)
            if problems:
                raise ValueError("record is not valid: " + " | ".join(problems[:5]))
        except Exception as e:  # noqa: BLE001  one bad lot must not stop the tract
            errors.append(
                {
                    "lot_id": str(r["lot_id"]),
                    "tract": job.tract,
                    "error": f"{type(e).__name__}: {e}",
                    "traceback": traceback.format_exc(),
                }
            )
            continue
        records.append(rec)
        rows.append(row)
    size, split, files = write_tract(Path(out), job.tract, records, rows, ctx)
    return TractResult(
        job.tract, job.expected, len(records), errors, time.perf_counter() - t0, size, split, files, ctx.data_version
    )


def _gz_json(obj: Any) -> bytes:
    return gzip.compress(json.dumps(obj, separators=(",", ":"), allow_nan=False).encode(), compresslevel=6)


def _write_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)


GEOM_KEYS = ("polygon", "edges")


def split_geometry(records: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Move every geometry out of the records into a parallel list keyed by lot id."""
    attrs, geoms = [], []
    for rec in records:
        a = json.loads(json.dumps(rec))
        g = {
            "id": a["lot"]["id"],
            "lot": {k: a["lot"].pop(k) for k in GEOM_KEYS if k in a["lot"]},
            "buildings": [b.pop("polygon") for b in a["buildings"]],
            "buildable": {s: {k: v.pop(k) for k in ("keep", "clear")} for s, v in a["buildable"].items()},
            "spots": {s: {t: _pop_spots(f) for t, f in types.items()} for s, types in a["fit"].items()},
        }
        attrs.append(a)
        geoms.append(g)
    return attrs, geoms


def _pop_spots(f: dict[str, Any]) -> list[Any]:
    out = [f.pop("spot")]
    if f.get("second"):
        out.append(f["second"].pop("spot"))
    return out


def pack_citations(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Move each lot's citations into one table per file, replaced by {"$cite": i}.

    Citations are the same for most lots of a district, and with them a record is over gzip's
    32 kB window, so the repeats from one lot to the next were not compressed at all.
    read_tract() puts them back. Works in place."""
    table: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    for rec in records:
        for r in rec["rules"].values():
            key = json.dumps(r["citations"], sort_keys=True)
            if key not in seen:
                seen[key] = len(table)
                table.append(r["citations"])
            r["citations"] = {"$cite": seen[key]}
    return table


def unpack_citations(lots: list[dict[str, Any]], table: list[dict[str, Any]] | None) -> None:
    if table is None:
        return
    for rec in lots:
        for r in rec["rules"].values():
            ref = r["citations"].get("$cite") if isinstance(r["citations"], dict) else None
            if ref is not None:
                r["citations"] = json.loads(json.dumps(table[ref]))


def _doc(head: dict[str, Any], lots: list[dict[str, Any]], **extra: Any) -> bytes:
    lots = json.loads(json.dumps(lots))
    table = pack_citations(lots)
    return _gz_json({**head, **extra, "citations": table, "lots": lots})


def write_tract(
    out: Path, tract: str, records: list[dict[str, Any]], rows: list[dict[str, Any]], ctx: Ctx
) -> tuple[int, bool, list[str]]:
    """Detail file first, index part last: the part marks the tract as written. Returns the
    head file size, whether geometry was split out, and every detail file name."""
    head = {
        "place": ctx.place,
        "tract": tract,
        "schema_version": lotmod.SCHEMA_VERSION,
        "data_version": ctx.data_version,
        "count": len(records),
    }
    detail = out / "detail"
    for old in detail.glob(f"{tract}.p*.json.gz"):  # chunks of an earlier, bigger build
        old.unlink()
    data = _doc(head, records, geometry="inline", more=[])
    split = False
    names: list[str] = []
    geom_path = detail / f"{tract}.geom.json.gz"
    if len(data) > MAX_TRACT_BYTES:
        # Too big for one browser fetch: attributes in one file, geometry in a second.
        attrs, geoms = split_geometry(records)
        _write_atomic(geom_path, _gz_json({**head, "lots": geoms}))
        data = _doc(head, attrs, geometry=geom_path.name, more=[])
        split = True
        if len(data) > MAX_TRACT_BYTES:
            # Still too big (the largest tracts): cut the attributes into equal chunks by lot.
            n = math.ceil(len(data) * 1.15 / MAX_TRACT_BYTES)
            step = math.ceil(len(attrs) / n)
            chunks = [attrs[i : i + step] for i in range(0, len(attrs), step)]
            names = [f"{tract}.p{k}.json.gz" for k in range(2, len(chunks) + 1)]
            for name, chunk in zip(names, chunks[1:], strict=True):
                _write_atomic(detail / name, _doc(head, chunk, geometry=geom_path.name))
            data = _doc(head, chunks[0], geometry=geom_path.name, more=names)
    elif geom_path.exists():
        geom_path.unlink()
    _write_atomic(detail / f"{tract}.json.gz", data)
    files = [f"{tract}.json.gz"] + ([geom_path.name] if split else []) + names
    part = out / "parts" / f"{tract}.parquet"
    tmp = part.with_name(part.name + ".part")
    pd.DataFrame(rows).to_parquet(tmp, index=False)
    os.replace(tmp, part)
    return len(data), split, files


# ---------------------------------------------------------------- run


def data_version(place: str, paths: dict[str, Path], out: Path | None = None, started: dt.date | None = None) -> str:
    """Changes when an input table, a rule file or this code changes: <place>-<YYYYMMDD>-<hash>. The date is fixed
    once per build: the date a tract was first built with this same hash (read from out's progress log and
    manifest), else the start date of this run (started, default today). So a build or a one-tract rebuild that
    crosses midnight with the same inputs keeps one version, and the tracts built before midnight are not stale."""
    started = started or dt.date.today()
    h = hashlib.sha1()
    for p in sorted(paths.values()):
        if p.exists():
            st = p.stat()
            h.update(f"{p.name}:{st.st_size}:{int(st.st_mtime)}".encode())
    # Only the rule files this place uses. Town files keep arriving in the same folder and must
    # not change this place's version or stop its build.
    for name in _rule_files(place):
        h.update((rulesmod.RULES_DIR / f"{name}.json").read_bytes())
    for mod in (
        Path(__file__),
        Path(fit.__file__),
        Path(lotmod.__file__),
        lotmod.SCHEMA_PATH,
        Path(rulesmod.__file__),
        rulesmod.SCHEMA_PATH,
    ):
        h.update(mod.read_bytes())
    digest = h.hexdigest()[:10]
    date = min([started.strftime("%Y%m%d"), *_version_dates(out, place, digest)])
    return f"{place}-{date}-{digest}"


def _version_dates(out: Path | None, place: str, digest: str) -> list[str]:
    """Dates of the versions with this hash already in out's progress log or manifest."""
    if out is None:
        return []
    pat = re.compile(rf"^{re.escape(place)}-(\d{{8}})-{re.escape(digest)}$")
    found = [e.get("data_version") for e in read_progress(out).values()]
    mpath = out / "manifest.json"
    if mpath.exists():
        with contextlib.suppress(OSError, ValueError):
            found.append(json.loads(mpath.read_text()).get("data_version"))
    return [m.group(1) for v in found if isinstance(v, str) and (m := pat.match(v))]


def rule_dates(place: str) -> dict[str, str | None]:
    """verified_on of the rule files this place uses. Never loads the other files in the folder."""
    out = {}
    for name in _rule_files(place):
        prov = rulesmod.load_rules(name).get("provenance") or {}
        out[name] = prov.get("verified_on")
    return out


def read_progress(out: Path) -> dict[str, dict[str, Any]]:
    path = out / "progress.jsonl"
    done: dict[str, dict[str, Any]] = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if line.strip():
                d = json.loads(line)
                done[d["tract"]] = d
    return done


def is_complete(out: Path, entry: dict[str, Any] | None, expected: int) -> bool:
    if not entry or entry["ok"] + entry["errors"] < expected:
        return False
    return (out / "detail" / f"{entry['tract']}.json.gz").exists() and (
        out / "parts" / f"{entry['tract']}.parquet"
    ).exists()


def _rows(df: Any, cols: Sequence[str]) -> list[dict[str, Any]]:
    """DataFrame rows as plain dicts with geometry as WKB (small to pickle to a worker)."""
    have = [c for c in cols if c in df.columns]
    sub = pd.DataFrame(df[have]).copy()
    if "geometry" in have:
        sub["geometry"] = shapely.to_wkb(np.asarray(df.geometry.values))
    sub = sub.astype(object).where(pd.notna(sub), None)
    return cast(list[dict[str, Any]], sub.to_dict("records"))


def make_jobs(
    lots: Any, blds: Any, streets: Any, tracts: Sequence[str], counts: dict[str, int], limit: int | None
) -> Iterator[TractJob]:
    """One job per tract, built lazily so only a few tracts sit in memory at once."""
    by_tract = lots.groupby("tract").indices
    by_lot = blds.groupby("lot_id").indices
    tree = shapely.STRtree(np.asarray(streets.geometry.values))
    left = limit
    for t in tracts:
        part = lots.iloc[by_tract[t]]
        if left is not None:
            if left <= 0:
                return
            part = part.iloc[:left]
            left -= len(part)
        ids = [i for lid in part["lot_id"] for i in by_lot.get(lid, [])]
        brows = _rows(blds.iloc[ids], BUILDING_COLUMNS) if ids else []
        bmap: dict[str, list[dict[str, Any]]] = {}
        for b in brows:
            bmap.setdefault(b["lot_id"], []).append(b)
        x0, y0, x1, y1 = part.total_bounds
        pad = STREET_SEARCH_FT + 50
        sidx = tree.query(shapely.box(x0 - pad, y0 - pad, x1 + pad, y1 + pad))
        s = streets.iloc[np.sort(sidx)]
        cols = [
            s["kind"].astype(str),
            s["st_type"].fillna("").astype(str),
            shapely.to_wkb(np.asarray(s.geometry.values)),
        ]
        if "frontage" in s.columns:  # A, B, C street classes (Allentown)
            cols.append(s["frontage"].fillna("").astype(str))
        srows: Any = list(zip(*cols, strict=True))
        names = s["name"].fillna("").astype(str).tolist() if "name" in s.columns else []
        yield TractJob(t, _rows(part, LOT_COLUMNS), bmap, srows, counts[t], names)


def progress_note(out: Path, place: str, text: str) -> None:
    """Append a line to the resumable progress note in ops/logs."""
    note = log_dir(create=True) / "build-lots.md"
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    with note.open("a") as f:
        f.write(f"- {stamp} [{place}] {text}\n")


def make_ctx(place: Place, paths: dict[str, Path]) -> Ctx:
    """What every lot of a run shares. The version covers the inputs, the cover file, the rule
    files of this place and the code. It is computed once, at the start of the run, and keeps the date of the
    tracts already built with the same hash (data_version)."""
    cov = cover_path(place.name)
    dem = terrainmod.dem_dir(place.name) / "SOURCES.json"
    vpaths = {**paths, **({"cover": cov} if cov else {}), **({"terrain": dem} if dem.exists() else {})}
    return Ctx(
        place.name,
        place.county_fips,
        place.crs,
        data_version(place.name, vpaths, out_dir(place.name)),
        {
            **{k: file_date(p) for k, p in paths.items()},
            **source_dates(place.name),
            **{f"rules_{k}": v for k, v in rule_dates(place.name).items()},
        },
        place.way_types,
        place.front_when_null,
        place.strict_garage,
        imagery_date(place),
        cost_index(place),
        SPOT_COVER and cover_map_ok(place.name),
        not_checked=place.not_checked,
        share_cap_from_footprint=place.share_cap_from_footprint,
        way_gate_counts_corner=place.way_gate_counts_corner,
        abc_fronts=place.abc_fronts,
        front_by_rule_file=place.front_by_rule_file,
        footprint_share=place.footprint_share,
    )


def cmd_run(args: argparse.Namespace) -> int:
    place = get_place(args.place)
    out = out_dir(place.name, create=True)
    paths = input_paths(place.name)
    t_start = time.perf_counter()
    print("loading inputs", flush=True)
    lots = _read(paths["lots"], LOT_COLUMNS)
    lots = add_cover(place.name, lots)
    if "tract" in lots.columns and lots["tract"].notna().all():
        lots["tract"] = lots["tract"].astype(str)  # the place table already carries tracts
    else:
        lots["tract"] = lot_tracts(place, lots).to_numpy()
    lots = lots.sort_values(["tract", "lot_id"]).reset_index(drop=True)
    blds = _read(paths["buildings"], BUILDING_COLUMNS)
    streets = load_streets(place.name, paths["streets"])
    counts = lots.groupby("tract").size().to_dict()
    tracts = sorted(counts) if not args.tracts else [t for t in args.tracts if t in counts]
    missing = sorted(set(args.tracts or []) - set(counts))
    if missing:
        print(f"no lots in tracts {missing}")
    done = read_progress(out)
    todo = [t for t in tracts if args.force or not is_complete(out, done.get(t), counts[t])]
    print(
        f"{len(lots):,} lots in {len(counts)} tracts. {len(tracts) - len(todo)} tracts already done, "
        f"{len(todo)} to build",
        flush=True,
    )
    ctx = make_ctx(place, paths)
    drop_errors(out, set(todo))
    progress_note(
        out,
        place.name,
        f"run start: {len(todo)} tracts to build, limit {args.limit}, "
        f"workers {args.workers}, version {ctx.data_version}",
    )
    n_ok = n_err = n_tracts = 0
    t_build = time.perf_counter()
    jobs = make_jobs(lots, blds, streets, todo, counts, args.limit)
    for res in run_jobs(jobs, ctx, out, args.workers):
        n_ok += res.ok
        n_err += len(res.errors)
        n_tracts += 1
        record_result(out, res)
        print(
            f"  {res.tract}: {res.ok}/{res.expected} ok, {len(res.errors)} errors, {res.seconds:.1f} s, "
            f"{res.detail_bytes / 1e3:.0f} kB{' (split)' if res.split_geometry else ''}",
            flush=True,
        )
    wall = time.perf_counter() - t_build
    print("writing index, app files and manifest", flush=True)
    finish(place, out, ctx, paths)
    total = time.perf_counter() - t_start
    built = n_ok + n_err
    msg = (
        f"run done: {n_ok:,} lots ok, {n_err} errors in {n_tracts} tracts. Build {wall / 60:.1f} min, "
        f"{(wall / built * 1e3 * args.workers) if built else 0:.0f} ms per lot per worker, total {total / 60:.1f} min"
    )
    print(msg)
    progress_note(out, place.name, msg)
    return 0


def _sources(place: str) -> dict[str, Any]:
    path = data_root() / "raw" / place / "SOURCES.json"
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def source_dates(place: str) -> dict[str, dict[str, str]]:
    """Date each raw source was pulled, from raw/<place>/SOURCES.json, grouped under 'sources'."""
    out = {}
    for k, v in _sources(place).items():
        d = v.get("pulled") if isinstance(v, dict) else None
        if isinstance(d, str) and len(d) >= 4 and d[:4].isdigit():
            out[k] = d[:10]
    return {"sources": out} if out else {}


def imagery_date(place: Place) -> str | None:
    """Year of the imagery named for the place (no land cover uses it yet). From the source key,
    which carries the flight year, for example city_2025_3in."""
    img = _sources(place.name).get("imagery") or {}
    if place.imagery_key and place.imagery_key in img:
        years = [w for w in place.imagery_key.split("_") if len(w) == 4 and w.isdigit()]
        return years[0] if years else None
    return None


OTHER_STATE_BILLS = ("sb1346",)


def _rule_files(place: str) -> list[str]:
    """The place file, its local bill, the defaults and the state bills. Checked by file name only,
    so a half-written town file elsewhere in the folder is never read."""
    towns = PLACES[place].rule_files if place in PLACES else ()
    names = {
        place,
        *towns,  # a multi-town place reads each town's file
        rulesmod._place_file(place),  # a town place reads its pa_<county>_<town> file
        rulesmod.DEFAULT,
        rulesmod.STATE_REFORM,
        *rulesmod.LOCAL_REFORM.get(place, []),
        *OTHER_STATE_BILLS,
    }
    return sorted(n for n in names if (rulesmod.RULES_DIR / f"{n}.json").exists())


def run_jobs(jobs: Iterator[TractJob], ctx: Ctx, out: Path, workers: int) -> Iterator[TractResult]:
    """Run tract jobs on up to `workers` processes, keeping at most two jobs per worker in flight."""
    if workers <= 1:
        for job in jobs:
            yield build_tract(job, ctx, str(out))
        return
    import multiprocessing as mp

    with cf.ProcessPoolExecutor(max_workers=workers, mp_context=mp.get_context("spawn")) as pool:
        pending: set[cf.Future[TractResult]] = set()
        for job in jobs:
            pending.add(pool.submit(build_tract, job, ctx, str(out)))
            if len(pending) >= 2 * workers:
                finished, pending = cf.wait(pending, return_when=cf.FIRST_COMPLETED)
                yield from (f.result() for f in finished)
        for f in cf.as_completed(pending):
            yield f.result()


def drop_errors(out: Path, tracts: set[str]) -> None:
    """Forget old errors of tracts about to be rebuilt."""
    path = out / "errors.jsonl"
    if not path.exists() or not tracts:
        return
    keep = [ln for ln in path.read_text().splitlines() if ln.strip() and json.loads(ln)["tract"] not in tracts]
    path.write_text("".join(ln + "\n" for ln in keep))


def record_result(out: Path, res: TractResult) -> None:
    if res.errors:
        with (out / "errors.jsonl").open("a") as f:
            for e in res.errors:
                f.write(json.dumps(e) + "\n")
    with (out / "progress.jsonl").open("a") as f:
        f.write(
            json.dumps(
                {
                    "tract": res.tract,
                    "expected": res.expected,
                    "ok": res.ok,
                    "errors": len(res.errors),
                    "seconds": round(res.seconds, 1),
                    "detail_bytes": res.detail_bytes,
                    "split": res.split_geometry,
                    "files": res.files,
                    "data_version": res.data_version,
                    "at": dt.datetime.now().isoformat(timespec="seconds"),
                }
            )
            + "\n"
        )


# ---------------------------------------------------------------- index, app files, manifest


def load_index_parts(out: Path) -> pd.DataFrame:
    parts = sorted((out / "parts").glob("*.parquet"))
    if not parts:
        return pd.DataFrame()
    return pd.concat([pd.read_parquet(p) for p in parts], ignore_index=True)


APP_FIELDS = (
    "lot_id",
    "lon",
    "lat",
    "lot_m2",
    "open_m2",
    "tree_m2",
    "fits",
    "fits_keep_trees",
    "max_fit_sqft",
    "max_fit_keep_trees_sqft",
    "rule_lot",
    "rule_why",
)
APP_EXTRA = (
    "allowed_today",
    "approval_today",
    "detached_sqft_today",
    "detached_sqft_state_reform",
    "limiting_today",
    "two_units_today",
    "garage_present",
    "edge_confidence",
    "steep_slope",
    "landslide",
    "flood",
    "historic",
    "housing_type",
    "zoning",
    # From the terrain refresh (absent before it runs).
    "steep_site",
    "slope_class",
    "slope_spot_mean_today",
    "gentle_fits_today",
)


def write_app_files(out: Path, index: pd.DataFrame) -> None:
    """Per-tract lists in the current app's format, with the new fields beside the old ones."""
    cols = [c for c in APP_FIELDS + APP_EXTRA if c in index.columns]
    for tract, g in index.groupby("tract"):
        rows = g[cols].astype(object).where(pd.notna(g[cols]), None).to_dict("records")
        for r in rows:
            for k in ("lon", "lat"):
                if r[k] is not None:
                    r[k] = round(float(r[k]), 6)
        _write_atomic(
            out / "app" / f"{tract}.json", json.dumps(rows, separators=(",", ":"), default=_json_default).encode()
        )


def _json_default(o: Any) -> Any:
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    raise TypeError(type(o))


def finish(place: Place, out: Path, ctx: Ctx, paths: dict[str, Path]) -> None:
    index = load_index_parts(out)
    if index.empty:
        return
    tmp = out / "index.parquet.part"
    index.to_parquet(tmp, index=False)
    os.replace(tmp, out / "index.parquet")
    write_app_files(out, index)
    write_lot_tract(out, index)
    write_manifest(place, out, ctx, paths, index)


def write_lot_tract(out: Path, index: pd.DataFrame) -> None:
    """Small lookup for the app: which tract file holds a lot."""
    lt = index[["lot_id", "tract"]].sort_values("lot_id")
    tmp = out / "lot_tract.parquet.part"
    lt.to_parquet(tmp, index=False)
    os.replace(tmp, out / "lot_tract.parquet")
    _write_atomic(
        out / "lot_tract.json",
        json.dumps(dict(zip(lt["lot_id"], lt["tract"], strict=True)), separators=(",", ":")).encode(),
    )


def dir_size(path: Path, pattern: str) -> tuple[int, int, str | None]:
    files = list(path.glob(pattern))
    sizes = {f.name: f.stat().st_size for f in files}
    big = max(sizes, key=lambda k: sizes[k]) if sizes else None
    return sum(sizes.values()), (sizes[big] if big else 0), big


def manifest_towns(index: pd.DataFrame) -> list[dict[str, Any]]:
    """The towns of a county place: rule file, Census name and GEOID (shared/rules/towns_index.json), lots."""
    try:
        towns = json.loads(rulesmod.TOWNS_INDEX.read_text()).get("towns") or []
    except (OSError, ValueError):
        towns = []
    geoid = {t.get("file"): t.get("geoid") for t in towns if t.get("file")}
    out = []
    for (rule_file, town), g in index.groupby(["rule_file", "municipality"], dropna=False, sort=True):
        if not isinstance(rule_file, str):
            continue
        out.append(
            {
                "rule_file": rule_file,
                "municipality": town if isinstance(town, str) else None,
                "geoid": geoid.get(rule_file),
                "lots": int(len(g)),
            }
        )
    return out


def write_manifest(place: Place, out: Path, ctx: Ctx, paths: dict[str, Path], index: pd.DataFrame) -> None:
    progress = read_progress(out)
    errors = (
        sum(1 for ln in (out / "errors.jsonl").read_text().splitlines() if ln.strip())
        if (out / "errors.jsonl").exists()
        else 0
    )
    total, _, _ = dir_size(out / "detail", "*.json.gz")
    files = [f for f in (out / "detail").glob("*.json.gz") if not f.name.endswith(".geom.json.gz")]  # heads and chunks
    big_f = max(files, key=lambda f: f.stat().st_size) if files else None
    big, big_name = (big_f.stat().st_size, big_f.name) if big_f else (0, None)
    geom_total, geom_big, geom_big_name = dir_size(out / "detail", "*.geom.json.gz")
    manifest = {
        "place": place.name,
        "county_fips": place.county_fips,
        "crs_local": place.crs,
        "data_version": ctx.data_version,
        "schema_version": lotmod.SCHEMA_VERSION,
        "built_at": dt.datetime.now().isoformat(timespec="seconds"),
        "inputs": {k: {"file": str(p), "modified": file_date(p)} for k, p in paths.items()},
        "rule_files_verified_on": rule_dates(place.name),
        **(
            {"towns": manifest_towns(index)}
            if "rule_file" in index.columns and index["rule_file"].notna().any()
            else {}
        ),
        "counts": {
            "lots": int(len(index)),
            "tracts": int(index["tract"].nunique()),
            "errors": errors,
            "tracts_in_progress_log": len(progress),
            **{f"allowed_{s}": int(index[f"allowed_{s}"].sum()) for s in SCENARIOS},
            **{f"detached_fits_{s}": int(index[f"detached_fits_{s}"].sum()) for s in SCENARIOS},
        },
        "files": {
            "detail": "detail/<GEOID>.json.gz",
            "detail_geometry_when_split": "detail/<GEOID>.geom.json.gz",
            "detail_format": (
                "each file has 'lots' and a 'citations' table. A lot's rules.<scenario>.citations "
                "is {'$cite': i}, meaning citations[i]. Big tracts list more files in 'more' and "
                "keep geometry in the file named by 'geometry'. build_lots.read_tract rebuilds "
                "full records"
            ),
            "index": "index.parquet",
            "app": "app/<GEOID>.json",
        },
        "sizes": {
            "detail_total_bytes": total,
            "largest_detail_bytes": big,
            "largest_detail_file": big_name,
            "geometry_files_bytes": geom_total,
            "largest_geometry_bytes": geom_big,
            "largest_geometry_file": geom_big_name,
            "split_tracts": sorted(t for t, e in progress.items() if e.get("split")),
        },
        # Each tract carries the version it was built with, so a partial rebuild shows which
        # tracts are newer instead of looking inconsistent.
        "tracts": {
            t: {
                "data_version": e.get("data_version"),
                "files": e.get("files") or [f"{t}.json.gz"],
                "lots": e.get("ok"),
                "errors": e.get("errors"),
                "built_at": e.get("at"),
            }
            for t, e in sorted(progress.items())
        },
        "lot_tract": "lot_tract.parquet and lot_tract.json (lot id -> tract GEOID)",
        # Tracts built by an earlier version (a partial rebuild). Empty after a full run.
        "stale_tracts": sorted(t for t, e in progress.items() if e.get("data_version") != ctx.data_version),
        "assumptions": {
            "steep_slope_min_share": STEEP_SLOPE_MIN_SHARE,
            "landslide_min_share": LANDSLIDE_MIN_SHARE,
            "undermined_min_share": UNDERMINED_MIN_SHARE,
            "flood_min_share": FLOOD_MIN_SHARE,
            "historic_min_share": HISTORIC_MIN_SHARE,
            "garage_min_sqft": GARAGE_MIN_SQFT,
            "fallback_setbacks_ft": FALLBACK_SETBACKS_FT,
            "app_fit_sqft": APP_FIT_SQFT,
            **(
                {
                    "terrain_moderate_slope_pct": terrainmod.thresholds().moderate_pct,
                    "terrain_steep_slope_pct": terrainmod.thresholds().steep_pct,
                }
                if "steep_site" in index.columns
                else {}
            ),
        },
        **({"terrain": _terrain_manifest(place.name, out)} if "steep_site" in index.columns else {}),
    }
    _write_atomic(out / "manifest.json", json.dumps(manifest, indent=1).encode())


# ---------------------------------------------------------------- validate


def _read_gz(path: Path) -> dict[str, Any]:
    return json.loads(gzip.decompress(path.read_bytes()))


def join_geometry(attrs: list[dict[str, Any]], geoms: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Put split-out geometry back into full records (the inverse of split_geometry)."""
    by_id = {g["id"]: g for g in geoms}
    for a in attrs:
        g = by_id[a["lot"]["id"]]
        a["lot"].update(g["lot"])
        for b, poly in zip(a["buildings"], g["buildings"], strict=True):
            b["polygon"] = poly
        for s, v in g["buildable"].items():
            a["buildable"][s].update(v)
        for s, types in g["spots"].items():
            for t, spots in types.items():
                f = a["fit"][s][t]
                f["spot"] = spots[0]
                if f.get("second"):
                    f["second"]["spot"] = spots[1]
    return attrs


def read_tract(out: Path, tract: str) -> list[dict[str, Any]]:
    """Every full record of one tract, whatever way the files were split."""
    detail = out / "detail"
    head = _read_gz(detail / f"{tract}.json.gz")
    lots = list(head["lots"])
    unpack_citations(lots, head.get("citations"))
    for name in head.get("more") or []:
        part = _read_gz(detail / name)
        unpack_citations(part["lots"], part.get("citations"))
        lots += part["lots"]
    if head.get("geometry", "inline") != "inline":
        lots = join_geometry(lots, _read_gz(detail / head["geometry"])["lots"])
    return lots


def iter_detail(out: Path) -> Iterator[tuple[str, list[dict[str, Any]]]]:
    for path in sorted((out / "detail").glob("*.json.gz")):
        if path.name.count(".") == 2:  # <GEOID>.json.gz only, not geometry or chunk files
            tract = path.name.split(".")[0]
            yield tract, read_tract(out, tract)


def cmd_validate(args: argparse.Namespace) -> int:
    out = out_dir(get_place(args.place).name)
    rng = random.Random(args.seed)
    index = pd.read_parquet(out / "index.parquet") if (out / "index.parquet").exists() else pd.DataFrame()
    n = bad = mismatch = 0
    for tract, lots in iter_detail(out):
        if not index.empty and (index["tract"] == tract).sum() != len(lots):
            mismatch += 1
            print(f"{tract}: index rows and detail records differ")
        pick = lots if args.sample is None else rng.sample(lots, min(args.sample, len(lots)))
        for rec in pick:
            errs = lotmod.validate(rec)
            n += 1
            if errs:
                bad += 1
                print(f"{rec['lot']['id']}: {errs[:3]}")
    print(f"validated {n:,} records: {bad} invalid, {mismatch} tracts where index and detail differ")
    return 1 if bad or mismatch else 0


# ---------------------------------------------------------------- stats


def group_stats(g: pd.DataFrame) -> dict[str, Any]:
    allowed = g["allowed_today"]
    fits = g["detached_fits_today"] & allowed
    sq = g["detached_sqft_today"]
    out: dict[str, Any] = {"lots": int(len(g)), "allowed_today": _share(allowed)}
    for size in FIT_SIZES:
        out[f"fit_{size}"] = _share(fits & (sq >= size))
    # Each lot held to the reporting ceiling, so a yard with no size cap reads as the ceiling, not as the yard
    out["median_largest_sqft"] = float(sq[fits].clip(upper=LARGEST_CEILING_SQFT).median()) if fits.any() else 0.0
    out["largest_over_ceiling"] = _share(fits & (sq > LARGEST_CEILING_SQFT))
    out["garage_candidate"] = _share(g["garage_present"])
    out["two_units"] = _share(g["two_units_today"] & allowed)
    out["fit_600_state_reform"] = _share(
        g["detached_fits_state_reform"] & g["allowed_state_reform"] & (g["detached_sqft_state_reform"] >= 600)
    )
    lim = g["limiting_today"].value_counts(normalize=True).head(5)
    out["top_limiting"] = {k: round(float(v), 3) for k, v in lim.items()}
    out["edge_confidence"] = {
        k: round(float(v), 3) for k, v in g["edge_confidence"].value_counts(normalize=True).items()
    }
    out["steep_slope"] = _share(g["steep_slope"].fillna(False).astype(bool))
    out["landslide"] = _share(g["landslide"].fillna(False).astype(bool))
    out["steep_or_landslide"] = _share(
        g["steep_slope"].fillna(False).astype(bool) | g["landslide"].fillna(False).astype(bool)
    )
    out["alley_rear"] = _share(g["alley"])
    out["paths"] = path_stats(g)
    if "steep_site" in g.columns:
        out["terrain"] = terrain_stats(g)
    return out


def terrain_stats(g: pd.DataFrame) -> dict[str, Any]:
    """Per scenario: share of lots where a detached unit fits and the best spot is steep, and the
    fit share when the spot may only use ground under the steep threshold (gentle fit)."""
    known = g["slope_class"].notna()
    out: dict[str, Any] = {
        "with_terrain": _share(known),
        "steep_site": _share(g["steep_site"].fillna(False).astype(bool)),
        "slope_class": {
            k: round(float(v), 3) for k, v in g.loc[known, "slope_class"].value_counts(normalize=True).items()
        },
    }
    for s in SCENARIOS:
        fits = g[f"detached_fits_{s}"] & g[f"allowed_{s}"]
        cls = g.get(f"slope_spot_class_{s}")
        steep = (cls == "steep") if cls is not None else pd.Series(False, index=g.index)
        moderate = (cls == "moderate") if cls is not None else pd.Series(False, index=g.index)
        gentle = g[f"gentle_fits_{s}"].fillna(False).astype(bool) & g[f"allowed_{s}"]
        out[s] = {
            "fits": _share(fits),
            "fits_spot_steep": _share(fits & steep),
            "fits_spot_moderate": _share(fits & moderate),
            "fits_gentle": _share(gentle),
            "steep_among_fits": round(float((fits & steep).sum() / fits.sum()), 3) if fits.any() else 0.0,
        }
    return out


def legal_type_mask(g: pd.DataFrame, name: str, s: str) -> pd.Series:
    """Lots where one ADU form has a legal path under scenario s. The per-type path counts only on a lot the
    resolver allows: on a not-addressed town whose path is a special exception for an unlisted ('similar') use, the
    resolver keeps that path per type but reads the lot as not allowed, with a path to ask (TOWNS.md). The one
    exception is a garage form held back only by the lot having no garage (type_paths), which the fit reports as
    no_garage: it counts when no other form is open on the lot, so the lot is not a path-to-ask lot."""
    ok = g[f"approval_{name}_{s}"].isin(OK_PATHS)
    allowed = g[f"allowed_{s}"].astype(bool)
    if name != "garage":
        return ok & allowed
    others = pd.Series(False, index=g.index)
    for other in ("detached", "internal"):
        col = f"approval_{other}_{s}"
        if col in g.columns:
            others |= g[col].isin(OK_PATHS)
    no_garage = ~g["garage_present"].astype(bool) if "garage_present" in g.columns else pd.Series(False, index=g.index)
    return ok & (allowed | (no_garage & ~others))


def path_stats(g: pd.DataFrame) -> dict[str, dict[str, float]]:
    """Per scenario: share with any legal path, per ADU type, and through the historic path. A per-type share
    counts a lot only where that form is legal on the lot (legal_type_mask), so it never exceeds 'allowed' except
    for a garage form on a lot with no garage."""
    out = {}
    for s in SCENARIOS:
        row = {"allowed": _share(g[f"allowed_{s}"])}
        for name in ("detached", "internal", "garage"):
            col = f"approval_{name}_{s}"
            if col in g.columns:
                legal = legal_type_mask(g, name, s)
                row[f"{name}_legal"] = _share(legal)
                row[f"{name}_by_right"] = _share(legal & (g[col] == "by_right"))
        if f"historic_path_{s}" in g.columns:
            row["historic_path"] = _share(g[f"historic_path_{s}"])
        row["detached_fits"] = _share(g[f"detached_fits_{s}"] & g[f"allowed_{s}"])
        out[s] = row
    return out


def _share(mask: pd.Series) -> float:
    return round(float(mask.astype(bool).mean()), 3) if len(mask) else 0.0


# What each stats share means. The approval path comes from the rule files, which can lag the code.
STATS_LABELS = {
    "allowed_today": "an ADU of some type has a legal path today (by right, administrator or special exception)",
    "paths": "per scenario: share with a legal path (by right, administrator or special exception) by ADU type, "
    "by right only, through the historic path, and where a detached unit fits",
    "fit_N": "a detached unit of N sq ft fits the yard and today's size cap",
    "median_largest_sqft": "median largest detached footprint where one fits, each lot held to "
    f"{LARGEST_CEILING_SQFT:,.0f} sq ft (lots.largest_report_ceiling_sqft): with no size cap binding the unit the "
    "largest is the whole open yard",
    "largest_over_ceiling": f"a detached unit fits today and the largest is over {LARGEST_CEILING_SQFT:,.0f} sq ft "
    "(no size cap holds it, so the yard is the limit)",
    "garage_candidate": "an accessory building of the garage size is on the lot",
    "two_units": "two detached units fit today",
    "top_limiting": "what stops the detached unit growing or fitting today",
}
# Approval caveats by place that the rule files do not carry yet.
STATS_CAVEATS = {
    "allegheny_county": [
        "Six suburban towns of Allegheny County (Pittsburgh is its own place), each on its own rule file and its own "
        "town zoning layer (Moon's dated 2021-12). Four have no ADU text in their code (Penn Hills, Bethel Park, Mount "
        "Lebanon, Moon): their lots read a use variance today. Monroeville's dependent dwelling (family only) is a "
        "special exception in R-1, S, C-3 and BLVD; its R-2 to R-4 and C-1 lots (a conditional use) are left out, as "
        "are lots in a district the town's rule file does not name.",
        "Pine's code conflicts on the forms open to a lot, read as a use variance. Left out: McCandless (no confirmed "
        "public layer of the 2023 districts), Harrison (layer needs a token) and the verified towns with no public "
        "zoning layer. County roof outlines plus Microsoft, no heights. Living area from the county assessment.",
    ],
    "chester_county": [
        "22 towns, each on its own rule file (by_town). Zoning from the county's compiled 'working' layer: "
        "map dates by town 2002 (East Fallowfield), 2005 (East Goshen), 2007 (North Coventry; West Caln, whose code "
        "was replaced in 2026), 2008 (East Nottingham), 2009 (Uwchlan), 2013 (Phoenixville, whose code was "
        "replaced in 2025; Tredyffrin), 2014 (West Vincent), 2017 (Westtown, Downingtown), 2018 (Malvern, Honey "
        "Brook), 2019 (East Coventry, Schuylkill, West Goshen), 2021 (West Chester, West Bradford), 2023 (West "
        "Brandywine, Upper Uwchlan), 2024 (East Brandywine, West Whiteland). Lots in a district where the ADU is a conditional use "
        "(West Vincent BV; West Caln SRR, RR, RC and MP; East Fallowfield MU; West Bradford R-1 and R-1C single "
        "family; West Brandywine lots of 10 acres or more in R-1 to R-4, RM, L-2 and LI) are left out. Seven towns "
        "(Tredyffrin, West Whiteland, Uwchlan, Downingtown, East Fallowfield, West Brandywine, West Bradford) have "
        "no ADU rule a lot record holds: a use variance. Upper Uwchlan's quarters for guests or employees "
        "(200-62B) read not eligible in R-4 (200-62B(6)(2) names R-2 and R-3 only). New Garden is left out: the "
        "county layer still draws its 2016 map.",
        "No living area in the open data: share-of-house caps are not checked, except Phoenixville's two thirds of "
        "the house footprint for an accessory building. House heights are DVRPC 2015 lidar estimates.",
    ],
    "centre_county": [
        "College Township, State College borough, Ferguson and Patton townships, each on its own rule file "
        "(by_town). Zoning from the county's unofficial combined layer. Ferguson allows an ADU today only in the "
        "TTD: its other lots read a use variance. Patton's ADU (Ord. No. 2026-658, October 2026, owner occupied) "
        "is by right in R-1, R-2, R-3, R-M, R-MHP and A-1; its other districts bar the variance and read not "
        "allowed today. Residential parcels are read as one unit houses (the open data has no unit "
        "count), so a duplex reads as a house.",
    ],
    "montgomery_county": [
        "29 towns, each on its own rule file (by_town); Abington, Lower Salford, New Hanover, Towamencin and "
        "Worcester joined on 2026-11-29. Lower Providence is left out: it adopted a new zoning "
        "ordinance and map on 2026-11-05 and its rule file reads the old one. Zoning from the county's aggregated municipal zoning layer, "
        "map dates by town from 2014 (Norristown, West Norriton) to 2025 (Douglass). Lots whose path is a conditional "
        "use (Skippack VC, GC and LI; Conshohocken R-O; Upper Gwynedd IN) are left out. Nine towns (Cheltenham, "
        "Norristown, Upper Merion, Horsham, Springfield, Skippack, Conshohocken, Lower Salford, New Hanover) have "
        "no ADU rule: a use variance. Worcester's ADU is only in Option 3 conservation subdivisions in AGR "
        "(150-110.3C): a large AGR lot reads by right with that condition left open (the open data does not say "
        "which lots are Option 3), its other lots a use variance. Abington's ADU (A-1, R1 to R4) and Towamencin's family "
        "apartment inside the house (153-502H(1), R-200 to R-125) are special exceptions.",
        "Building outlines are Microsoft's only; their model heights "
        "are not used. House heights are DVRPC 2015 lidar estimates of the matching outline; a house with no match "
        "(new since 2015, or outlines that disagree) has no height, so tests against it read not checked. No living "
        "area: share-of-house caps are not checked.",
    ],
    "lancaster_county": [
        "Twelve towns, each on its own rule file (by_town), zoning from the county's compiled layer "
        "(Zoning_Authoritative, map dates 2018 to 2026 by town). East Donegal is left out: its ADU path is a "
        "conditional use, or a reading its rule file marks secondary. East Hempfield's accessory dwelling is for "
        "immediate family only (270-5.2A). Lots in a district a town's rule file does not name (West Hempfield RA, West Lampeter TV, "
        "Warwick R-1, R-2 and RE) take the file's fallback, often a variance. Lancaster city and West Earl have no ADU "
        "text in their codes: their lots read the code's unlisted-use path (Lancaster city 300-17), not an ADU rule.",
        "Units from the assessor's land use code; Lancaster city rows are cut from outlines drawn across a whole row. "
        "No living area and no building height in the open data: share-of-house caps and height tests read not "
        "checked. The city's Heritage Conservation District is a flag only.",
    ],
    "erie_county": [
        "Erie city only. Millcreek and Harborcreek are left out: no public layer of their current zoning. "
        "Zoning from the city's 2023 layer. Microsoft outlines (they miss many small garages). Living area from "
        "the county assessor layer. No building heights: height tests read not checked. By right rests on one "
        "reading of the lot area per family rule (205 table), held as secondary in the rule file. A fit is any unit at "
        "least 12 ft wide, so small units count; Microsoft outlines miss many small garages.",
    ],
    "cumberland_county": [
        "Five towns on the county's zoning layers (one per town; the county says they may not be the adopted map): "
        "Upper Allen, Lower Allen, Camp Hill, Carlisle and Hampden. Lots in a district the town's rule file has no row "
        "for are left out (Upper Allen PRD, VIL, PO; Lower Allen R3; Camp Hill DT, CN; Carlisle commercial, "
        "industrial and institutional districts; Hampden PRD, whose figures come from each approved plan, and its "
        "commercial and industrial districts). Carlisle and Hampden have no ADU text in their codes: their lots read "
        "a use variance today.",
        "Microsoft outlines; about 12% of Upper and Lower Allen parcels have none and are left out. Living area from "
        "the assessor. No building heights: height tests read not checked.",
    ],
    "berks_county": [
        "Amity township only: its family member suite is by right inside or attached to the house in RC, LDR, MDR and "
        "RV. PBOI lots (conditional use) are left out. Reading (prohibited), Spring and Exeter (no ADU text) and "
        "Maidencreek (conditional use) have no lot path and are left out.",
        "Information is based on geospatial data from the County of Berks. Microsoft outlines, no heights; living "
        "area from the county assessment file.",
    ],
    "northampton_county": [
        "Six towns on their own rule files. Zoning: Bethlehem city layer, Easton General Code 2022 map, LVPC regional "
        "layer for Bethlehem township, Lower Saucon, Wilson and Hanover. Bethlehem's Lehigh County part (about 5,400 "
        "houses) and its RR-F, RR-T and RT-SH overlay lots are not included. Forks (conditional use) is left out. "
        "Easton has no ADU text in its code. Hanover has none either and bars a use variance (185-52D(2)), so its "
        "lots read no path today. Bethlehem's path is a family-only 'Unit for Care of "
        "Relative' (detached only as a removable modular cottage, deed restriction, permit renewed each year).",
        "Microsoft outlines, no heights; living area from the county assessor.",
    ],
    "bucks_county": [
        "Eighteen towns on the county Planning Commission's compiled zoning layer, each on its own rule file. Lots in "
        "a district the town's rule file does not name are left out (among them Warrington RA-2 and R-1C, which are "
        "not districts of its code, and Newtown's nonresidential and PC districts). Eight have no ADU text in their "
        "code (Bensalem, Middletown, Northampton, Falls, Lower Makefield, Bristol borough, Quakertown and Perkasie): "
        "their lots read a use variance today (Quakertown bars one, so no path).",
        "Microsoft outlines with DVRPC 2015 lidar heights. Units from the assessor's land use code; no living area, so "
        "share-of-house caps are not checked. County data: not for commercial use or resale.",
    ],
    "butler_county": [
        "Four towns on the county's compiled zoning item (Butler_County_Zoning_Sept_2025), each on its own rule file, "
        "with old map years for some: Middlesex 2012, Adams 2018, Butler city 2021, Cranberry 2025. Lots in a district "
        "the town's rule file does not name are left out (Cranberry's planned districts PN, PRD, CCD and MU among "
        "them). Adams' temporary second dwelling (family hardship, Board finding) is a conditional use: its RC, RAL "
        "and RAM single family lots of an acre or more are left out, its other districts read not allowed today. "
        "Butler city has no ADU text and bars a use variance: its lots read no today.",
        "Parcels, address points and roads are the county's April 2023 layers on PASDA. Units from the assessor's "
        "land use code (houses, modular homes, duplexes, triplexes; mobile homes and farms left out). No living "
        "area, year built or ZIP in the county data (ZIP from the 2020 ZCTA), so share-of-house caps are not checked. "
        "Microsoft outlines, no heights.",
    ],
    "delaware_county": [
        "Twenty towns on the county's compiled zoning layer (map dates by town, some old: Upper Darby 2010, Glenolden "
        "2004, Yeadon 2002, Lansdowne 2008). Fourteen have no ADU text in their code: their lots read a use variance "
        "today. Newtown (drafted rule file) is left out.",
        "No assessor data (the county's service needs a token): no address, unit count or living area. House type from "
        "DVRPC Land Use 2023 and the outlines; a twin or row in a multifamily area is assumed to be one unit, and "
        "free-standing houses there are left out. Microsoft outlines with DVRPC 2015 lidar heights.",
    ],
    "westmoreland_county": [
        "Two towns, each on its own government's public layers: Hempfield township ('2025 Zoning Layer', district "
        "names mapped to the code's A, RR, SR, VR and CR) and Murrysville (municipal zoning layer, 2025). Hempfield's "
        "accessory apartment (family only, special exception) applies only in the TND overlay (TC-R), which the layer "
        "does not draw: every Hempfield lot reads the code outside the TND (no ADU text). Corridor Residential (CR) has "
        "no row in the rule file. Murrysville has no ADU text: a use variance today. Greensburg and Penn are left out "
        "(no usable public parcel layer: the county's parcel data needs a token or limits copying to county staff, and "
        "Penn's only public layer predates its 2025 zoning amendment); North Huntingdon's rule file is drafted.",
        "No assessor field is used, though the town layers carry copies of them (the county calls its GIS data an "
        "enhanced data set outside the Right-to-Know Law): no address, unit count, living area or year built. House "
        "type from the outlines only: a lot in a residential district whose largest Microsoft outline is 400 to 5,000 "
        "sq ft is read as one unit house (detached, twin or row by shared walls); duplexes read as one unit. Lots in "
        "business, industrial and public districts are left out. No building heights.",
    ],
    "york_county": [
        "Eleven towns on the county Planning Commission's zoning layer, each on its own rule file: York city, York "
        "township, Springettsbury, Hanover, Newberry, East Manchester, Lower Windsor, Dover, West Manchester, Spring "
        "Garden and Carroll. West Manchester, Spring Garden and Carroll have no ADU text in their code: their lots read a use "
        "variance today (Spring Garden a special exception, its unlisted use path). Penn township is left out: it "
        "replaced its zoning map in 2025 and the county layer still draws the old one. West Manheim (conditional use) "
        "is left out.",
        "County outlines (no heights) plus Microsoft outlines where the county misses one. Living area from the "
        "assessor. Few York city alleys are in the street data, so many lots that back onto an alley read no alley.",
    ],
    "dauphin_county": [
        "Four towns, each on its own rule file (by_town) and its own government's zoning layer: Harrisburg (city "
        "'Zoning 2025'), Lower Paxton (township layer, edited 2025), Swatara (General Code map of 2026-04-22), "
        "Susquehanna (township layer, edited 2021). Lots in districts the rule file does not name (Lower Paxton OSD "
        "and TND; Susquehanna CN, COL, MU-2 and TND-1) are left out. Susquehanna has no ADU text in its code: its "
        "lots read a use variance today.",
        "Units from the assessor's land use code: one unit houses only, split into detached, twin and row by the "
        "outlines. No living area and no building height in the open data: share-of-house caps and height tests "
        "read not checked.",
    ],
    "blair_county": [
        "Altoona city only, on the city's zoning layer of Chapter 800 (adopted 2025-09-08; the service is still named "
        "'Proposed_Zoning'). ADUs are by right in RN-A and RN-B only, attached to or inside the house or inside an "
        "existing accessory building: no new detached unit today. Lots in other districts read the file's fallback, a "
        "variance. Logan township (no ADU text in its code) is left out: no public layer of its zoning.",
        "Units from the county's property type (R, residential): one unit houses only, split into detached, twin and "
        "row by the outlines; RA (apartments) and the other types are left out. Living area from the county assessor "
        "layer. Microsoft outlines, no heights: height tests read not checked.",
    ],
    "pittsburgh": [
        "A detached ADU in a side or rear yard needs an Administrator's Exception (925.06.G), "
        "except above an existing garage on a way. Internal and attached units are by right. "
        "The fit_N shares count detached units on any legal path, not by right only."
    ],
}


def cmd_stats(args: argparse.Namespace) -> int:
    out = out_dir(get_place(args.place).name)
    index = pd.read_parquet(out / "index.parquet")
    towns = "municipality" in index.columns and index["municipality"].notna().any()
    if towns:  # a multi-town place: district codes are per town ("West Chester borough NC-2")
        index = index.assign(zoning=index["municipality"].fillna("") + " " + index["zoning"].fillna("unknown"))
    top_zones = index["zoning"].value_counts()
    zones = top_zones[top_zones >= args.min_lots].index
    stats = {
        "place": args.place,
        "lots": int(len(index)),
        "labels": STATS_LABELS,
        "caveats": STATS_CAVEATS.get(args.place, []),
        "all": group_stats(index),
        "by_type": {t: group_stats(g) for t, g in index.groupby("housing_type")},
        "by_zoning": {z: group_stats(index[index["zoning"] == z]) for z in zones},
        "by_council_district": {str(c): group_stats(g) for c, g in index.groupby("council_district")},
    }
    if towns:
        stats["by_town"] = {str(t): group_stats(g) for t, g in index.groupby("municipality")}
    _write_atomic(out / "stats.json", json.dumps(stats, indent=1).encode())
    print_stats(stats)
    print_paths(stats)
    for c in stats["caveats"]:
        print("note:", c)
    return 0


def print_paths(stats: dict[str, Any]) -> None:
    """Legal path shares, the three scenarios side by side."""
    keys = (
        "allowed",
        "internal_legal",
        "garage_legal",
        "detached_legal",
        "detached_by_right",
        "historic_path",
        "detached_fits",
    )
    print(f"\n{'group':26s} {'scenario':13s} " + " ".join(f"{k:>17s}" for k in keys))
    rows = (
        [("all", stats["all"])]
        + [(f"type {k}", v) for k, v in stats["by_type"].items()]
        + [(f"council {k}", v) for k, v in stats["by_council_district"].items()]
    )
    for name, st in rows:
        for s, vals in st["paths"].items():
            print(f"{name:26s} {s:13s} " + " ".join(f"{vals.get(k, float('nan')):17.1%}" for k in keys))


def print_stats(stats: dict[str, Any]) -> None:
    head = (
        f"{'group':26s} {'lots':>7s} {'allow':>6s} "
        + " ".join(f"{'f' + str(s):>6s}" for s in FIT_SIZES)
        + f" {'med':>6s} {'garage':>6s} {'two':>6s} {'steep|ls':>8s}  top limiting"
    )
    print(head)
    rows = (
        [("all", stats["all"])]
        + [(f"type {k}", v) for k, v in stats["by_type"].items()]
        + [(f"zone {k}", v) for k, v in stats["by_zoning"].items()]
    )
    for name, s in rows:
        lim = ", ".join(f"{k} {v:.0%}" for k, v in list(s["top_limiting"].items())[:3])
        print(
            f"{name:26s} {s['lots']:7d} {s['allowed_today']:6.1%} "
            + " ".join(f"{s[f'fit_{x}']:6.1%}" for x in FIT_SIZES)
            + f" {s['median_largest_sqft']:6.0f} {s['garage_candidate']:6.1%} {s['two_units']:6.1%}"
            f" {s['steep_or_landslide']:8.1%}  {lim}"
        )


# ---------------------------------------------------------------- visual check


def cmd_qa(args: argparse.Namespace) -> int:
    """Contact sheet of random lots: lot, buildings, buildable ground, spots, front and rear lines."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    out = out_dir(get_place(args.place).name, create=True)
    index = pd.read_parquet(out / "index.parquet")
    pick = index.sample(n=min(args.n, len(index)), random_state=args.seed)
    want = dict(zip(pick["lot_id"], pick["tract"], strict=True))
    recs: dict[str, dict[str, Any]] = {}
    for tract in sorted(set(want.values())):
        recs.update({r["lot"]["id"]: r for r in read_tract(out, tract) if r["lot"]["id"] in want})
    cols = 5
    rows = math.ceil(len(pick) / cols)
    fig, axes = plt.subplots(rows, cols, figsize=(cols * 3.6, rows * 4.0))
    lines = []
    # The grid can have more cells than lots. Empty cells stay blank.
    for ax, lid in zip(np.ravel(axes), pick["lot_id"], strict=False):
        rec = recs[lid]
        draw_lot(ax, rec)
        lines.append(describe(rec))
    for ax in np.ravel(axes)[len(pick) :]:
        ax.axis("off")
    fig.tight_layout()
    path = out / "qa" / f"contact_seed{args.seed}.png"
    fig.savefig(path, dpi=110)
    (out / "qa" / f"contact_seed{args.seed}.txt").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    print(path)
    return 0


def _plot_geom(ax: Any, g: dict[str, Any] | None, kx: float, **kw: Any) -> None:
    if not g:
        return
    shp = shapely.geometry.shape(g)
    for p in shapely.get_parts(shp):
        if p.geom_type == "Polygon":
            x, y = p.exterior.xy
            ax.fill(np.asarray(x) * kx, y, **kw)
        elif p.geom_type == "LineString":
            x, y = p.xy
            ax.plot(np.asarray(x) * kx, y, **kw)


def draw_lot(ax: Any, rec: dict[str, Any]) -> None:
    lat = shapely.geometry.shape(rec["lot"]["polygon"]).centroid.y
    kx = math.cos(math.radians(lat))  # equal scale in x and y
    _plot_geom(ax, rec["lot"]["polygon"], kx, facecolor="#f4f1ea", edgecolor="black", lw=1)
    _plot_geom(ax, rec["buildable"]["today"]["keep"], kx, facecolor="#b9e4b0", edgecolor="none", alpha=0.9)
    colors = {"main": "#888888", "garage": "#a0522d", "shed": "#deb887", "other": "#555555"}
    for b in rec["buildings"]:
        _plot_geom(ax, b["polygon"], kx, facecolor=colors[b["role"]], edgecolor="black", lw=0.4)
    d = rec["fit"]["today"]["detached_new"]
    _plot_geom(ax, d["spot"], kx, facecolor="#2f6fdf", edgecolor="navy", alpha=0.8)
    if d.get("second"):
        _plot_geom(ax, d["second"]["spot"], kx, facecolor="#9b59b6", edgecolor="purple", alpha=0.8)
    style = {"front": dict(color="red", lw=2.5), "rear": dict(color="orange", lw=2.5)}
    for e in rec["lot"].get("edges", []):
        if e["role"] in style:
            kw = dict(style[e["role"]])
            if e["role"] == "rear" and rec["lot"]["alley"]:
                kw["ls"] = "--"
            _plot_geom(ax, e["line"], kx, **kw)
    ax.set_aspect("equal")
    ax.set_xticks([])
    ax.set_yticks([])
    z = rec["zoning"]["district"]
    ax.set_title(
        f"{rec['lot']['parcel_id']} {z}\n{rec['lot']['area_sqft']:.0f} sf, fit {d['largest_sqft']} sf, "
        f"{d['limiting']}, edges {rec['lot']['shape_confidence']}",
        fontsize=7,
    )


def describe(rec: dict[str, Any]) -> str:
    d = rec["fit"]["today"]["detached_new"]
    lot = rec["lot"]
    roles = ",".join(sorted(b["role"] for b in rec["buildings"]))
    return (
        f"{lot['id']} {lot.get('address')} | {rec['zoning']['district']} | lot {lot['area_sqft']:.0f} sf | "
        f"buildings {roles or 'none'} | buildable {rec['buildable']['today']['keep_sqft']:.0f} sf | "
        f"detached {d['largest_sqft']} sf fits={d['fits']} ({d['limiting']}: {d['note']}) | "
        f"edges {lot['shape_confidence']} corner={lot.get('corner')} alley={lot['alley']} "
        f"notes={'; '.join(lot.get('shape_notes') or [])}"
    )


# ---------------------------------------------------------------- cover refresh

COVER_NOTE_PREFIXES = ("land cover", "built after the land cover")


def refresh_cover_tract(tract: str, out: str, ctx: Ctx, cover: dict[str, dict[str, Any]]) -> TractResult:
    """Swap in new land cover for one built tract: cover block, spot cover, cover notes and the
    index columns that follow cover. Geometry, rules and fits are left as built."""
    t0 = time.perf_counter()
    warnings.filterwarnings("ignore", "invalid value encountered", RuntimeWarning)
    o = Path(out)
    records = read_tract(o, tract)
    rows = pd.read_parquet(o / "parts" / f"{tract}.parquet").set_index("lot_id")
    # Cover columns may be all null (float) from the first build: allow text and numbers.
    for col in (
        "open_m2",
        "tree_m2",
        "tree_pct",
        "impervious_pct",
        "cover_source",
        "spot_tree_sqft_today",
        "spot_tree_sqft_state_reform",
    ):
        rows[col] = rows[col].astype(object) if col in rows else None
    for rec in records:
        r = cover.get(rec["lot"]["id"], {})
        rec["cover"] = cover_of(r, float(rec["lot"]["area_sqft"]))
        q = rec["quality"]
        q["assumptions"] = [
            a for a in q["assumptions"] if not a.startswith(COVER_NOTE_PREFIXES) and a not in COVER_NOTES.values()
        ]
        q["assumptions"].insert(0, BASE_ASSUMPTIONS[0])
        if r.get("cv_source") is not None and ctx.place in COVER_NOTES:
            q["assumptions"].append(COVER_NOTES[ctx.place])
        if _bool(r.get("cv_built_after")):
            q["assumptions"].append("built after the land cover was mapped: cover shows the lot before the house")
        for types in rec["fit"].values():
            d = types.get("detached_new")
            for part in (d, (d or {}).get("second")):
                if part is not None and part.get("spot") and ctx.spot_cover:
                    hit = _spot_cover_cached(ctx.place, shapely.to_wkb(shapely.geometry.shape(part["spot"])))
                    part["spot_cover"] = None if hit is None else dict(hit)
        lid = rec["lot"]["id"]
        if lid in rows.index:
            c = rec["cover"]
            rows.loc[lid, "open_m2"] = _m2((c.get("open") or {}).get("sqft"))
            rows.loc[lid, "tree_m2"] = _m2((c.get("tree") or {}).get("sqft"))
            rows.loc[lid, "tree_pct"] = (c.get("tree") or {}).get("pct")
            rows.loc[lid, "impervious_pct"] = c.get("impervious_pct")
            rows.loc[lid, "cover_source"] = c.get("source")
            for s in ("today", "state_reform"):
                sc = rec["fit"][s]["detached_new"].get("spot_cover") or {}
                rows.loc[lid, f"spot_tree_sqft_{s}"] = sc.get("tree_sqft")
    size, split, files = write_tract(
        o, tract, records, cast(list[dict[str, Any]], rows.reset_index().to_dict("records")), ctx
    )
    return TractResult(
        tract, len(records), len(records), [], time.perf_counter() - t0, size, split, files, ctx.data_version
    )


def cmd_cover(args: argparse.Namespace) -> int:
    """Refresh land cover in built tracts from the current cover file, without a fit rerun."""
    place = get_place(args.place)
    out = out_dir(place.name)
    paths = input_paths(place.name)
    path = cover_path(place.name)
    if path is None:
        print("no cover file")
        return 1
    ctx = make_ctx(place, paths)
    import pyarrow.parquet as pq

    have = set(pq.read_schema(paths["lots"]).names)
    lots = pd.read_parquet(paths["lots"], columns=[c for c in ("lot_id", "pin", "parcel_id") if c in have])
    cov = add_cover(place.name, lots)
    pins = cov["pin"] if "pin" in cov else cov.get("parcel_id", cov["lot_id"])
    cov["lot_id"] = [record_id(a, b, place.county_fips) for a, b in zip(cov["lot_id"], pins, strict=True)]
    cov = cov.drop(columns=[c for c in ("pin", "parcel_id") if c in cov]).set_index("lot_id")
    cov = cov.astype(object).where(pd.notna(cov), None)
    cover = cov.to_dict("index")
    tracts = sorted(read_progress(out))
    print(f"cover from {path.name} into {len(tracts)} tracts, version {ctx.data_version}", flush=True)
    progress_note(out, place.name, f"cover refresh start from {path.name}, {len(tracts)} tracts")
    import multiprocessing as mp

    with cf.ProcessPoolExecutor(max_workers=args.workers, mp_context=mp.get_context("spawn")) as pool:
        futs = []
        for t in tracts:
            ids = [i for i in pd.read_parquet(out / "parts" / f"{t}.parquet", columns=["lot_id"])["lot_id"]]
            futs.append(pool.submit(refresh_cover_tract, t, str(out), ctx, {i: cover.get(i, {}) for i in ids}))
        for f in cf.as_completed(futs):
            res = f.result()
            record_result(out, res)
            print(f"  {res.tract}: {res.ok} lots, {res.seconds:.1f} s", flush=True)
    finish(place, out, ctx, paths)
    progress_note(out, place.name, f"cover refresh done from {path.name}")
    return 0


# ---------------------------------------------------------------- terrain refresh

# Lots are read against the DEM in square blocks of this size, so a large tract never needs one
# huge grid in memory.
TERRAIN_BLOCK_FT = 4000.0


@functools.lru_cache(maxsize=4)
def _from_wgs84(epsg: int) -> Any:
    from pyproj import Transformer

    return Transformer.from_crs(4326, epsg, always_xy=True)


def to_local(g: dict[str, Any] | None, epsg: int) -> BaseGeometry | None:
    """A stored GeoJSON geometry (WGS84) back in the local feet CRS."""
    if not g:
        return None
    t = _from_wgs84(epsg)
    shp = shapely.geometry.shape(g)
    out = shapely.transform(shp, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1])))
    return out if out.is_valid else shapely.make_valid(out)


def terrain_row(t: dict[str, Any]) -> dict[str, Any]:
    """Index columns from one terrain block."""

    def get(block: dict[str, Any] | None, key: str) -> Any:
        return None if block is None else block.get(key)

    row: dict[str, Any] = {
        "terrain_source": t.get("source"),
        "steep_site": t.get("steep_site"),
        "slope_class": t.get("slope_class"),
        "slope_basis": t.get("basis"),
        "slope_lot_mean_pct": get(t.get("lot"), "mean_pct"),
        "slope_lot_p90_pct": get(t.get("lot"), "p90_pct"),
        "lot_drop_ft": get(t.get("lot"), "drop_ft"),
    }
    for s in SCENARIOS:
        b = (t.get("buildable") or {}).get(s)
        sp = (t.get("spot") or {}).get(s)
        gf = (t.get("gentle_fit") or {}).get(s) or {}
        row[f"slope_buildable_mean_{s}"] = get(b, "mean_pct")
        row[f"slope_buildable_p90_{s}"] = get(b, "p90_pct")
        row[f"slope_buildable_over15_{s}"] = get(b, "share_over_15")
        row[f"slope_buildable_over25_{s}"] = get(b, "share_over_25")
        row[f"slope_spot_mean_{s}"] = get(sp, "mean_pct")
        row[f"slope_spot_p90_{s}"] = get(sp, "p90_pct")
        row[f"slope_spot_class_{s}"] = get(sp, "class")
        row[f"spot_drop_ft_{s}"] = get(sp, "drop_ft")
        row[f"gentle_fits_{s}"] = gf.get("fits")
        row[f"gentle_sqft_{s}"] = gf.get("largest_sqft")
    return row


def empty_terrain(base: dict[str, Any]) -> dict[str, Any]:
    return {
        **base,
        "lot": None,
        "buildable": {},
        "spot": {},
        "gentle_fit": {},
        "basis": None,
        "slope_class": None,
        "steep_site": None,
    }


def _terrain_blocks(records: list[dict[str, Any]], epsg: int) -> dict[tuple[int, int], list[int]]:
    blocks: dict[tuple[int, int], list[int]] = {}
    for i, rec in enumerate(records):
        poly = to_local(rec["lot"]["polygon"], epsg)
        c = poly.centroid if poly is not None else None
        key = (0, 0) if c is None or c.is_empty else (int(c.x // TERRAIN_BLOCK_FT), int(c.y // TERRAIN_BLOCK_FT))
        blocks.setdefault(key, []).append(i)
    return blocks


def add_terrain(records: list[dict[str, Any]], place: str, epsg: int) -> int:
    """Put a terrain block on every record (in place). Returns the number of lots that failed and
    got an empty block."""
    warnings.filterwarnings("ignore", "invalid value encountered", RuntimeWarning)
    base = terrainmod.source_block(place)
    note = terrainmod.note(place)
    dem = terrainmod.dem_vrt(place)
    errors = 0
    for idx in _terrain_blocks(records, epsg).values():
        geoms = []
        for i in idx:
            rec = records[i]
            lot = to_local(rec["lot"]["polygon"], epsg)
            keeps = {s: to_local((rec["buildable"].get(s) or {}).get("keep"), epsg) for s in rec["fit"]}
            spots = {s: to_local(rec["fit"][s]["detached_new"].get("spot"), epsg) for s in rec["fit"]}
            geoms.append((i, lot, keeps, spots))
        polys = [g[1] for g in geoms if g[1] is not None]
        surf = terrainmod.Surface.read(dem, shapely.union_all(polys).bounds, epsg) if polys else None
        for i, lot, keeps, spots in geoms:
            rec = records[i]
            try:
                if surf is None or lot is None:
                    raise ValueError("lot has no polygon")
                rec["terrain"] = terrainmod.lot_terrain(
                    surf,
                    lot,
                    keeps,
                    spots,
                    {s: rec["fit"][s]["detached_new"] for s in rec["fit"]},
                    {s: rec["rules"][s].get("min_size_sqft") for s in rec["fit"]},
                    base,
                )
            except Exception:  # noqa: BLE001  one bad lot must not stop the tract
                rec["terrain"] = empty_terrain(base)
                errors += 1
            q = rec["quality"]
            q["assumptions"] = [a for a in q["assumptions"] if not a.startswith(terrainmod.NOTE_PREFIX)]
            q["assumptions"].append(note)
    return errors


def refresh_terrain_tract(tract: str, out: str, ctx: Ctx) -> TractResult:
    """Fold a terrain block into one built tract and the index columns that follow it. Geometry,
    rules, cover and fits are left as built."""
    t0 = time.perf_counter()
    o = Path(out)
    records = read_tract(o, tract)
    rows = pd.read_parquet(o / "parts" / f"{tract}.parquet").set_index("lot_id")
    errors = add_terrain(records, ctx.place, ctx.crs)
    for rec in records:  # the measured slope class is known now: say the steep slope rows
        add_site_lines(rec, ctx)
    trows = pd.DataFrame([terrain_row(r["terrain"]) for r in records], index=[r["lot"]["id"] for r in records])
    rows = rows.drop(columns=[c for c in trows.columns if c in rows.columns])
    rows = rows.join(trows.astype(object).where(pd.notna(trows), None), how="left")
    size, split, files = write_tract(
        o, tract, records, cast(list[dict[str, Any]], rows.reset_index().to_dict("records")), ctx
    )
    res = TractResult(
        tract, len(records), len(records), [], time.perf_counter() - t0, size, split, files, ctx.data_version
    )
    if errors:
        print(f"  {tract}: {errors} lots without terrain (empty block)", flush=True)
    return res


TOP_FILES = ("index.parquet", "manifest.json", "progress.jsonl", "lot_tract.parquet", "lot_tract.json", "stats.json")


def terrain_backup_dir(out: Path) -> Path:
    """Backup folder for the files the terrain refresh rewrites, fixed at its first start so a
    resumed run keeps writing to the same place."""
    mark = out / "terrain_backup.txt"
    if mark.exists():
        return Path(mark.read_text().strip())
    try:
        old = json.loads((out / "manifest.json").read_text()).get("data_version") or "unknown"
    except (OSError, ValueError):
        old = "unknown"
    path = data_root() / "backups" / f"lots-{out.name}-pre-terrain-{old}"
    mark.write_text(str(path) + "\n")
    return path


def backup_top(out: Path, dest: Path) -> None:
    import shutil

    dest.mkdir(parents=True, exist_ok=True)
    for name in TOP_FILES:
        if (out / name).exists() and not (dest / name).exists():
            shutil.copy2(out / name, dest / name)
    if (out / "app").exists() and not (dest / "app").exists():
        shutil.copytree(out / "app", dest / "app.part")
        (dest / "app.part").rename(dest / "app")


def backup_tract(out: Path, dest: Path, tract: str) -> None:
    """Detail files and index part of one tract, unless already saved."""
    import shutil

    (dest / "detail").mkdir(parents=True, exist_ok=True)
    (dest / "parts").mkdir(parents=True, exist_ok=True)
    if (dest / "parts" / f"{tract}.parquet").exists():
        return
    for f in (out / "detail").glob(f"{tract}.*"):
        if not f.name.endswith(".part"):
            shutil.copy2(f, dest / "detail" / f.name)
    shutil.copy2(out / "parts" / f"{tract}.parquet", dest / "parts" / f"{tract}.parquet.part")
    (dest / "parts" / f"{tract}.parquet.part").rename(dest / "parts" / f"{tract}.parquet")


def read_terrain_progress(out: Path) -> dict[str, str]:
    path = out / "terrain_progress.jsonl"
    done: dict[str, str] = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if line.strip():
                d = json.loads(line)
                done[d["tract"]] = d["terrain_version"]
    return done


def _terrain_manifest(place: str, out: Path) -> dict[str, Any]:
    info = terrainmod.dem_info(place) or {}
    mark = out / "terrain_backup.txt"
    return {
        "source": info.get("source_key"),
        "title": info.get("title"),
        "flown_from": info.get("flown_from"),
        "flown_to": info.get("flown_to"),
        "license": info.get("license"),
        "version": terrainmod.version(place) if terrainmod.available(place) else None,
        "tracts_done": len(read_terrain_progress(out)),
        "backup_before_terrain": mark.read_text().strip() if mark.exists() else None,
    }


def cmd_terrain(args: argparse.Namespace) -> int:
    """Fold ground slope into built tracts from the DEM, without a fit rerun. Resumable by tract."""
    place = get_place(args.place)
    out = out_dir(place.name)
    if not terrainmod.available(place.name):
        print(f"no DEM for {place.name} in {terrainmod.dem_dir(place.name)} (SOURCES.json 'dem' and tiles)")
        return 1
    paths = input_paths(place.name)
    ctx = make_ctx(place, paths)
    tv = terrainmod.version(place.name)
    terrainmod.dem_vrt(place.name)  # build the mosaic once, before the workers open it
    built = sorted(read_progress(out))
    tracts = built if not args.tracts else [t for t in args.tracts if t in built]
    done = read_terrain_progress(out)
    todo = [t for t in tracts if args.force or done.get(t) != tv]
    dest = None if args.no_backup else terrain_backup_dir(out)
    if dest is not None:
        backup_top(out, dest)
    msg = (
        f"terrain refresh start: {len(todo)} of {len(tracts)} tracts, terrain {tv}, version {ctx.data_version}, "
        f"backup {dest}"
    )
    print(msg, flush=True)
    progress_note(out, place.name, msg)
    import multiprocessing as mp

    t_start = time.perf_counter()
    with cf.ProcessPoolExecutor(max_workers=max(1, args.workers), mp_context=mp.get_context("spawn")) as pool:
        futs = []
        for t in todo:
            if dest is not None:
                backup_tract(out, dest, t)
            futs.append(pool.submit(refresh_terrain_tract, t, str(out), ctx))
        for f in cf.as_completed(futs):
            res = f.result()
            record_result(out, res)
            with (out / "terrain_progress.jsonl").open("a") as fh:
                fh.write(
                    json.dumps(
                        {
                            "tract": res.tract,
                            "terrain_version": tv,
                            "at": dt.datetime.now().isoformat(timespec="seconds"),
                        }
                    )
                    + "\n"
                )
            print(f"  {res.tract}: {res.ok} lots, {res.seconds:.1f} s", flush=True)
    finish(place, out, ctx, paths)
    msg = f"terrain refresh done: {len(todo)} tracts in {(time.perf_counter() - t_start) / 60:.1f} min"
    print(msg, flush=True)
    progress_note(out, place.name, msg)
    return 0


# ---------------------------------------------------------------- CLI


def cmd_addresses(args: argparse.Namespace) -> int:
    from pipeline.address_index import build_place

    build_place(get_place(args.place).name)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m pipeline.build_lots", description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="build lot records per tract (skips finished tracts)")
    r.add_argument("--place", required=True)
    r.add_argument("--tracts", nargs="*", help="only these tract GEOIDs")
    r.add_argument("--limit", type=int, help="build at most N lots (a smoke test)")
    r.add_argument("--workers", type=int, default=4)
    r.add_argument("--force", action="store_true", help="rebuild tracts that are already done")
    v = sub.add_parser("validate", help="check detail files against the schema and the index")
    v.add_argument("--place", required=True)
    v.add_argument("--sample", type=int, help="records per tract to check (default all)")
    v.add_argument("--seed", type=int, default=0)
    s = sub.add_parser("stats", help="shares by type and zoning district, written to stats.json")
    s.add_argument("--place", required=True)
    s.add_argument("--min-lots", type=int, default=300, help="smallest zoning district to list")
    q = sub.add_parser("qa", help="contact sheet of random lots for a visual check")
    q.add_argument("--place", required=True)
    q.add_argument("--n", type=int, default=20)
    q.add_argument("--seed", type=int, default=7)
    c = sub.add_parser("cover", help="refresh land cover in built tracts (no fit rerun)")
    c.add_argument("--place", required=True)
    c.add_argument("--workers", type=int, default=4)
    tr = sub.add_parser("terrain", help="fold ground slope from the DEM into built tracts (no fit rerun, resumable)")
    tr.add_argument("--place", required=True)
    tr.add_argument("--workers", type=int, default=4)
    tr.add_argument("--tracts", nargs="*", help="only these tract GEOIDs")
    tr.add_argument("--force", action="store_true", help="redo tracts already done with this terrain version")
    tr.add_argument("--no-backup", action="store_true", help="do not copy the files it rewrites first")
    ad = sub.add_parser(
        "addresses", help="address index for the assistant's find_lot (reads index.parquet, safe to rerun)"
    )
    ad.add_argument("--place", required=True)
    args = p.parse_args(argv)
    if args.cmd in ("run", "cover", "terrain") and args.workers > 4:
        print("note: other jobs share this machine. Using 4 workers at most is advised")
    cmds = {
        "run": cmd_run,
        "validate": cmd_validate,
        "stats": cmd_stats,
        "qa": cmd_qa,
        "cover": cmd_cover,
        "terrain": cmd_terrain,
        "addresses": cmd_addresses,
    }
    return cmds[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
