"""Per-lot "look records" from the Allegheny County property assessments (WPRDC), for the 3D buildings.

Every lot record of an Allegheny County place (<lots>/<place>/detail/<tract>.json.gz, lot.parcel_id) is joined to
the county's assessment row of the same parcel (PARID) and turned into what the house looks like on the assessor's
card: wall material, roof material, style, stories, year built, basement, grade, condition, living area, bedrooms.
The 3D view draws the buildings of the loaded lot records only (render/buildings.ts neighbourBuildings, keyed
`<lot id>/...`), so a look record per lot covers every building it draws; the look describes the lot's main dwelling.

Writes <lots>/<place>/look/<tract>.json  {"<lot id>": Look, ...}  (one file per tract, {} when none matched)
and    <lots>/<place>/look/index.json   counts, coverage, source and dates.
Read in the app by app/src/tool/render/look.ts (loadLook).

Source: WPRDC "Property Assessments Parcel Data (for downloads)" CSV, package property-assessments
(https://data.wprdc.org/dataset/property-assessments), plus its data dictionary. Download them by hand into their own
folder; this script only reads the CSV.

    python3 tools/look/build_look.py --place pittsburgh
    python3 tools/look/build_look.py --place allegheny_county
      [--csv ~/musa-drive/raw/wprdc-assessments/assessments.csv] [--lots ~/musa-drive/lots]
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import json
import os
import sys
from collections import Counter
from pathlib import Path

COUNTY_FIPS = "42003"
SOURCE_URL = "https://data.wprdc.org/dataset/property-assessments"

# Mapped from the value counts of the 30 Nov 2026 file (every value there is listed; anything new is "other").
WALL = {
    "brick": "brick",
    "frame": "frame",
    "masonry frame": "masonry_frame",
    "stone": "stone",
    "stucco": "stucco",
    "concrete block": "concrete",
    "concrete": "concrete",
    "log": "log",
}
# RUBBER (EPDM membrane, flat roofs) has no class of its own: "other", the raw value kept in roof_raw.
ROOF = {"shingle": "shingle", "slate": "slate", "roll": "roll", "metal": "metal", "tile": "tile"}
# STYLEDESC -> (class, party walls when the style says so). Semi detached (a twin) shares one wall, as an end row.
STYLE = {
    "old style": ("old_style", None),
    "colonial": ("colonial", None),
    "ranch": ("ranch", None),
    "cape cod": ("cape_cod", None),
    "multi-family": ("multi_family", None),
    "townhouse": ("townhouse", None),
    "bi-level": ("split_level", None),
    "split level": ("split_level", None),
    "semi detached": ("end_row", 1),
    "bungalow": ("bungalow", None),
    "row interior": ("rowhouse", 2),
    "row end": ("end_row", 1),
    "contemporary": ("contemporary", None),
    "victorian": ("victorian", None),
    "condo int": ("townhouse", 2),
    "condo end": ("townhouse", 1),
    "condo pat/carg": ("townhouse", None),
    "condo grdn": ("multi_family", None),
    "condo hr": ("multi_family", None),
    "condo conv": ("multi_family", None),
    "condo": ("multi_family", None),
}
BASEMENT = {"full": ("full", True), "part": ("part", True), "crawl": ("crawl", False), "slab/piers": ("slab", False)}
NONRES_CLASS = {"COMMERCIAL", "INDUSTRIAL", "GOVERNMENT", "UTILITIES"}

COLS = [
    "PARID",
    "CLASSDESC",
    "USEDESC",
    "STYLEDESC",
    "STORIES",
    "YEARBLT",
    "EXTFINISH_DESC",
    "ROOFDESC",
    "BASEMENTDESC",
    "GRADEDESC",
    "CONDITIONDESC",
    "FINISHEDLIVINGAREA",
    "BEDROOMS",
    "ASOFDATE",
]


def num(s: str | None) -> float | None:
    try:
        v = float(s) if s not in (None, "") else None
    except ValueError:
        return None
    return v


def look_of(r: dict[str, str], source: str) -> dict:
    """One assessment row -> a look record (fields with no value left out)."""
    low = lambda k: (r.get(k) or "").strip().lower()
    out: dict = {}
    w = low("EXTFINISH_DESC")
    if w:
        out["wall"] = WALL.get(w, "other")
    rf = low("ROOFDESC")
    if rf:
        out["roof_mat"] = ROOF.get(rf, "other")
        if rf not in ROOF:
            out["roof_raw"] = rf
    st = low("STYLEDESC")
    cls = (r.get("CLASSDESC") or "").strip().upper()
    if st:
        out["style"] = st
        c, pw = STYLE.get(st, ("other", None))
        out["style_class"] = c
        if pw is not None:
            out["party_walls"] = pw
    elif cls in NONRES_CLASS:
        out["style_class"] = "commercial"
    elif "APART" in low("USEDESC"):
        out["style_class"] = "multi_family"
    s = num(r.get("STORIES"))
    if s and 0 < s < 60:
        out["stories"] = s
    y = num(r.get("YEARBLT"))
    if y and 1700 <= y <= 2030:
        out["year"] = int(y)
    b = BASEMENT.get(low("BASEMENTDESC"))
    if b:
        out["basement_kind"], out["basement"] = b
    for k, f in (("grade", "GRADEDESC"), ("condition", "CONDITIONDESC"), ("use", "USEDESC")):
        if low(f):
            out[k] = low(f)
    if cls:
        out["class"] = cls.lower()
    a = num(r.get("FINISHEDLIVINGAREA"))
    if a and a > 0:
        out["living_sqft"] = int(a)
    bd = num(r.get("BEDROOMS"))
    if bd is not None and bd >= 0:
        out["bedrooms"] = int(bd)
    out["source"] = source
    return out


def as_of(raw: str) -> str:
    """ASOFDATE '30-NOV-26' -> '2026-11-30' (raw back if it does not parse)."""
    try:
        return dt.datetime.strptime(raw.strip(), "%d-%b-%y").date().isoformat()
    except ValueError:
        return raw.strip()


def lot_files(detail: Path) -> list[Path]:
    return sorted(p for p in detail.glob("*.json.gz") if not p.name.endswith(".geom.json.gz"))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--place", required=True)
    ap.add_argument("--lots", default="~/musa-drive/lots")
    ap.add_argument("--csv", default="~/musa-drive/raw/wprdc-assessments/assessments.csv")
    a = ap.parse_args(argv)
    lots_root = Path(os.path.expanduser(a.lots))
    place_dir = lots_root / a.place
    csv_path = Path(os.path.expanduser(a.csv))
    manifest = json.loads((place_dir / "manifest.json").read_text())
    if manifest.get("county_fips") != COUNTY_FIPS:
        sys.exit(f"{a.place} is in county {manifest.get('county_fips')}, the assessments cover {COUNTY_FIPS} only")

    # lots by tract: (lot id, parcel id)
    tracts: dict[str, list[tuple[str, str]]] = {}
    for f in lot_files(place_dir / "detail"):
        with gzip.open(f) as fh:
            doc = json.load(fh)
        tracts[f.name.removesuffix(".json.gz")] = [
            (lot["lot"]["id"], lot["lot"].get("parcel_id") or "") for lot in doc["lots"]
        ]
    want = {p for rows in tracts.values() for _, p in rows if p}

    rows: dict[str, dict[str, str]] = {}
    asof = Counter()
    with open(csv_path, newline="", encoding="latin-1") as fh:
        for r in csv.DictReader(fh):
            asof[r.get("ASOFDATE", "")] += 1
            if r["PARID"] in want:
                rows[r["PARID"]] = {k: r.get(k, "") for k in COLS}
    as_of_date = as_of(asof.most_common(1)[0][0]) if asof else ""
    source = f"wprdc-assessments {as_of_date}"
    dl = csv_path.parent / "DOWNLOAD_DATE.txt"
    downloaded = dl.read_text().strip() if dl.exists() else dt.date.fromtimestamp(csv_path.stat().st_mtime).isoformat()

    out_dir = place_dir / "look"
    out_dir.mkdir(exist_ok=True)
    n_lots = n_match = 0
    have = Counter()
    dist = {k: Counter() for k in ("wall", "roof_mat", "style_class", "stories", "basement_kind", "condition")}
    decades = Counter()
    per_tract = {}
    for tract, lots in sorted(tracts.items()):
        doc = {}
        for lot_id, parcel in lots:
            n_lots += 1
            r = rows.get(parcel)
            if not r:
                continue
            n_match += 1
            lk = look_of(r, source)
            doc[lot_id] = lk
            for k in ("wall", "roof_mat", "style", "style_class", "stories", "year", "basement"):
                have[k] += k in lk
            for k in dist:
                if k in lk:
                    dist[k][str(lk[k])] += 1
            if "year" in lk:
                decades[f"{lk['year'] // 10 * 10}s"] += 1
        tmp = out_dir / f"{tract}.json.tmp"
        tmp.write_text(json.dumps(doc, separators=(",", ":"), sort_keys=True))
        tmp.replace(out_dir / f"{tract}.json")
        per_tract[tract] = len(doc)

    pct = lambda n: round(100 * n / n_lots, 2) if n_lots else 0.0
    index = {
        "format": "look1",
        "place": a.place,
        "source": "WPRDC Property Assessments Parcel Data (Allegheny County Office of Property Assessments)",
        "source_url": SOURCE_URL,
        "source_as_of": as_of_date,
        "downloaded": downloaded,
        "built_at": dt.datetime.now().isoformat(timespec="seconds"),
        "lots": n_lots,
        "matched": n_match,
        "coverage_pct": {"matched": pct(n_match), **{k: pct(v) for k, v in sorted(have.items())}},
        "counts": {k: dict(v.most_common()) for k, v in dist.items()},
        "year_decades": dict(sorted(decades.items())),
        "tracts": per_tract,
    }
    (out_dir / "index.json").write_text(json.dumps(index, indent=1))
    print(json.dumps({k: index[k] for k in ("place", "lots", "matched", "coverage_pct", "source_as_of")}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
