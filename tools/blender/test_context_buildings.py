"""Tests for context_buildings.py (pure parts): python3 -m pytest tools/blender/test_context_buildings.py"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import context_buildings as C  # noqa: E402

LON, LAT = -80.02132, 40.49310


def sq(cx, cy, d=0.00005):
    return [[cx - d, cy - d], [cx + d, cy - d], [cx + d, cy + d], [cx - d, cy + d]]


def test_tile_of_matches_known_tile():
    # z16 tile of downtown Pittsburgh (slippy-map numbering, as the place's tree tiles and trees.ts)
    assert C.tile_of(-80.0, 40.44, 16) == (18204, 24705)
    assert C.tile_of(0.0, 0.0, 1) == (1, 1)


def test_tiles_in_box_covers_corners():
    w, s, e, n = C.box_around(LON, LAT, 300)
    keys = set(C.tiles_in_box(w, s, e, n))
    for lon, lat in [(w, s), (w, n), (e, s), (e, n), (LON, LAT)]:
        x, y = C.tile_of(lon, lat)
        assert f"{x}/{y}" in keys
    assert len(keys) <= 9  # 600 m square at z16 (~470 m tiles here)


def test_select_near_keeps_inside_drops_far_and_repeats():
    near = {"id": "A:0", "cls": "C", "h": 40, "r": sq(LON + 0.0004, LAT - 0.0003)}  # ~35 m east, ~35 m south
    far = {"id": "B:0", "cls": "C", "h": 20, "r": sq(LON + 0.01, LAT)}  # ~850 m east
    bad = {"id": "D:0", "r": [[LON, LAT]]}
    got = C.select_near([near, far, near, bad], LON, LAT, 100)
    assert [b["id"] for b in got] == ["A:0"]


def test_height_and_role():
    assert C.height_ft({"h": 48.0, "cls": "C"}) == 48.0
    assert C.height_ft({"h": 0, "cls": "C"}) == C.DEFAULT_FT["C"]
    assert C.height_ft({"h": 2000, "cls": "X"}) == C.DEFAULT_OTHER_FT
    nb = C.as_neighbour({"id": "0162R00313000000:1", "cls": "C", "h": 48.0, "r": sq(LON, LAT)})
    assert nb["lot_id"] is None and nb["role"] == "other" and nb["source"] == "context"
    assert nb["ring"][0] == nb["ring"][-1] and len(nb["ring"]) == 5
    assert C.as_neighbour({"id": "x:0", "cls": "R", "h": 0, "r": sq(LON, LAT)})["role"] == "main"


def test_scene_tracts_every_neighbour_tract_but_own_and_none_for_context():
    tract_of = {"L1": "T1", "L2": "T2", "L3": "T3"}
    nb = [
        {"lot_id": "L1"},
        {"lot_id": "L2"},
        {"lot_id": "L3"},
        {"lot_id": "L2"},
        {"lot_id": None},
        {"lot_id": "unknown"},
    ]
    assert C.scene_tracts(nb, tract_of, "T1") == ["T2", "T3"]


def test_load_near_reads_only_listed_tiles(tmp_path: Path):
    a = {"id": "A:0", "cls": "C", "h": 40, "r": sq(LON + 0.0004, LAT)}
    b = {"id": "B:0", "cls": "R", "h": 30, "r": sq(LON - 0.0004, LAT)}
    ka = "/".join(map(str, C.tile_of(*C.centre(a["r"]))))
    kb = "/".join(map(str, C.tile_of(*C.centre(b["r"]))))
    root = tmp_path / "context"
    files: dict = {}
    files.setdefault(ka, []).append(a)
    files.setdefault(kb, []).append(b)
    for k, recs in files.items():
        (root / "16" / k).parent.mkdir(parents=True, exist_ok=True)
        (root / "16" / f"{k}.json").write_text(json.dumps({"b": recs}))
    (root / "index.json").write_text(json.dumps({"version": 1, "z": 16, "tiles": [ka]}))
    got = C.load_near(tmp_path, LON, LAT, 100)
    assert {x["id"] for x in got} == ({"A:0"} if ka != kb else {"A:0", "B:0"})
    assert C.load_near(tmp_path / "nowhere", LON, LAT, 100) == []
