"""Render the Blender stills of a list of lots, one Blender at a time (render_lot.py per lot).

Resumable: a lot whose web still, sidecar JSON and master PNG exist and are newer than the inputs that shape the
picture (render_lot.py, lot_data.py, trees_bpy.py, houses_bpy.py, house_specs.mts, cottage_kit.glb, view.json) is skipped unless --force.
Each lot's Blender output goes to <out-dir>/logs/<lot>.log; one line per lot (status, seconds) is appended to
<out-dir>/batch.log. At the end renders/index.json is rewritten from the folder.

System Python (no Blender needed for this script):
  python3 tools/blender/batch_stills.py                       # the lots in tools/blender/stills_list.json
  python3 tools/blender/batch_stills.py --lots 42003-... 42003-... --force
  python3 tools/blender/batch_stills.py --dry-run             # say what would run
  python3 tools/blender/batch_stills.py -- --samples 64       # anything after -- goes to render_lot.py
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(HERE))
import lot_data as D  # noqa: E402

BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"
DRIVE = Path(os.path.expanduser("~/musa-drive"))
INPUTS = [
    HERE / "render_lot.py",
    HERE / "lot_data.py",
    HERE / "trees_bpy.py",
    HERE / "houses_bpy.py",
    HERE / "house_specs.mts",
    REPO / "app" / "public" / "render" / "cottage_kit.glb",
    REPO / "app" / "public" / "render" / "view.json",
]


def args():
    if "--" in sys.argv:
        i = sys.argv.index("--")
        own, extra = sys.argv[1:i], sys.argv[i + 1 :]
    else:
        own, extra = sys.argv[1:], []
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--list", default=str(HERE / "stills_list.json"), help="JSON with a 'lots' list of {lot_id, ...}")
    p.add_argument("--lots", nargs="*", help="lot ids (instead of --list)")
    p.add_argument("--place", default="pittsburgh")
    p.add_argument("--lots-dir", default=str(DRIVE / "lots"))
    p.add_argument("--out-dir", default=None, help="master PNG folder (default ~/musa-drive/renders/<place>)")
    p.add_argument("--force", action="store_true", help="render even when the still is up to date")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--blender", default=BLENDER)
    p.add_argument("--timeout", type=float, default=1800, help="seconds per lot before giving up on it")
    a = p.parse_args(own)
    a.extra = extra
    return a


def up_to_date(lot: str, web_dir: Path, out_dir: Path) -> bool:
    files = [web_dir / f"{lot}.webp", web_dir / f"{lot}.json", out_dir / f"{lot}.png"]
    if not all(f.exists() for f in files):
        return False
    newest_input = max(f.stat().st_mtime for f in INPUTS if f.exists())
    return min(f.stat().st_mtime for f in files) >= newest_input


def main():
    a = args()
    lots = a.lots or [r["lot_id"] for r in json.loads(Path(a.list).read_text())["lots"]]
    web_dir = Path(a.lots_dir) / a.place / "renders"
    out_dir = Path(a.out_dir or DRIVE / "renders" / a.place)
    logs = out_dir / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    batch_log = out_dir / "batch.log"

    def note(line: str):
        stamp = dt.datetime.now().astimezone().isoformat(timespec="seconds")
        print(line, flush=True)
        with batch_log.open("a") as f:
            f.write(f"{stamp} {line}\n")

    todo = [lot for lot in lots if a.force or not up_to_date(lot, web_dir, out_dir)]
    note(
        f"batch start: {len(lots)} lots, {len(todo)} to render, {len(lots) - len(todo)} up to date"
        + (f", extra args {' '.join(a.extra)}" if a.extra else "")
    )
    if a.dry_run:
        for lot in todo:
            print("  would render", lot)
        return
    t_all = time.time()
    failed = []
    for n, lot in enumerate(todo, 1):
        cmd = [
            a.blender,
            "-b",
            "--factory-startup",
            "-P",
            str(HERE / "render_lot.py"),
            "--",
            "--lot",
            lot,
            "--place",
            a.place,
            "--lots-dir",
            a.lots_dir,
            "--out-dir",
            str(out_dir),
            *a.extra,
        ]
        t0 = time.time()
        with (logs / f"{lot}.log").open("w") as lf:
            try:
                rc = subprocess.run(
                    cmd,
                    stdout=lf,
                    stderr=subprocess.STDOUT,
                    cwd=str(REPO),
                    timeout=a.timeout,
                    env={**os.environ, "PYTHONUNBUFFERED": "1"},
                ).returncode
            except subprocess.TimeoutExpired:
                rc = "timeout"
        secs = time.time() - t0
        ok = rc == 0 and (web_dir / f"{lot}.webp").exists() and (web_dir / f"{lot}.webp").stat().st_mtime >= t0
        render_s = build_s = None
        if ok:
            try:
                r = json.loads((web_dir / f"{lot}.json").read_text())["render"]
                build_s, render_s = r.get("build_s"), r.get("render_s")
            except (OSError, KeyError, ValueError):
                pass
        else:
            failed.append(lot)
        note(
            f"[{n}/{len(todo)}] {lot} {'ok' if ok else f'FAILED ({rc})'} total {secs:.0f} s"
            + (f" (build {build_s} s, render {render_s} s)" if ok else f", see logs/{lot}.log")
        )
    D.write_render_index(web_dir)
    note(
        f"batch end: {len(todo) - len(failed)} rendered, {len(failed)} failed"
        + (f" ({' '.join(failed)})" if failed else "")
        + f", {time.time() - t_all:.0f} s; index.json rewritten"
    )
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
