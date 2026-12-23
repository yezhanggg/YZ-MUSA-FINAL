"""USGS 3DEP LiDAR tiles for a place: which 1 km tiles cover it (TNM products API) and a resumable, parallel
download of the LAZ files.

Tile names are USNG 1 km cells (17TNE585475 = UTM 17N, 585 km E, 4475 km N). The newest project is preferred
(PA_17County_D24, 2024); a tile it lacks falls back to the next project in PROJECTS.

rockyweb.usgs.gov serves each connection at only ~120 KB/s, so a file is fetched as byte ranges over several
connections (os.pwrite into a preallocated .part file, finished chunks recorded next to it, so a stopped download
resumes). Downloaded files are data only: nothing here executes them.

    python -I tools/lidar/fetch.py index --bbox -80.10,40.36,-79.86,40.51 --out ~/musa-drive/lidar/tiles_pittsburgh.json
    python -I tools/lidar/fetch.py get --index ~/musa-drive/lidar/tiles_pittsburgh.json --tiles 17TNE585475
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TNM = "https://tnmaccess.nationalmap.gov/api/v1/products"
# Newest first. A tile takes the first project that has it.
PROJECTS = ["PA_17County_D24", "PA_WesternPA_2019_D20", "PA_STATEWIDE_S_2006_2008"]
LIDAR_ROOT = Path(os.path.expanduser("~/musa-drive/lidar"))
CHUNK = 8 << 20
UA = {"User-Agent": "lot-tool-lidar/1.0"}


def _get_json(url: str, tries: int = 4) -> dict:
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001 - network, retried
            if i == tries - 1:
                raise
            print(f"  TNM retry ({e})", file=sys.stderr)
            time.sleep(5 * (i + 1))
    raise RuntimeError("unreachable")


def project_of(title: str) -> str | None:
    for p in PROJECTS:
        if f" {p} " in f" {title} ":
            return p
    return None


def tile_name(title: str) -> str:
    return title.split()[-1]


def build_index(bbox: tuple[float, float, float, float], step: float = 0.04) -> dict:
    """All LPC tiles over the bbox (queried in small cells: the API caps results), best project per tile name."""
    w, s, e, n = bbox
    found: dict[str, dict[str, dict]] = {}
    x = w
    while x < e:
        y = s
        while y < n:
            cell = f"{x:.4f},{y:.4f},{min(x + step, e):.4f},{min(y + step, n):.4f}"
            off = 0
            while True:
                q = urllib.parse.urlencode(
                    {"datasets": "Lidar Point Cloud (LPC)", "bbox": cell, "max": 200, "offset": off}
                )
                d = _get_json(f"{TNM}?{q}")
                items = d.get("items", [])
                for it in items:
                    p = project_of(it["title"])
                    if not p:
                        continue
                    name = tile_name(it["title"])
                    bb = it.get("boundingBox") or {}
                    found.setdefault(name if p != "PA_STATEWIDE_S_2006_2008" else f"S06_{name}", {})[p] = {
                        "url": it["downloadURL"],
                        "size": it.get("sizeInBytes"),
                        "bbox": [bb.get("minX"), bb.get("minY"), bb.get("maxX"), bb.get("maxY")],
                    }
                off += len(items)
                if not items or off >= d.get("total", 0):
                    break
            y += step
        x += step
    tiles = {}
    for name, by in found.items():
        for p in PROJECTS:
            if p in by:
                tiles[name] = {"project": p, **by[p], "alt": {k: v["url"] for k, v in by.items() if k != p}}
                break
    return {"bbox": list(bbox), "projects": PROJECTS, "built": time.strftime("%Y-%m-%d"), "tiles": tiles}


def local_path(tile: str, entry: dict) -> Path:
    return LIDAR_ROOT / entry["project"] / f"{tile}.laz"


def _size(url: str) -> int:
    req = urllib.request.Request(url, method="HEAD", headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return int(r.headers["Content-Length"])


def download(url: str, dest: Path, conns: int = 12, quiet: bool = False) -> Path:
    """Fetch url to dest over `conns` range connections; resumes a stopped .part; atomic rename at the end."""
    if dest.exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    lock = dest.with_suffix(".laz.lock")
    while True:  # another process may be fetching the same file: wait for it, take over when it went quiet
        try:
            os.close(os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            break
        except FileExistsError:
            if dest.exists():
                return dest
            part_ = dest.with_suffix(".laz.part")
            last = max(lock.stat().st_mtime if lock.exists() else 0, part_.stat().st_mtime if part_.exists() else 0)
            if time.time() - last > 300:
                lock.unlink(missing_ok=True)
            time.sleep(5)
    try:
        return _download(url, dest, conns, quiet)
    finally:
        lock.unlink(missing_ok=True)


def _download(url: str, dest: Path, conns: int, quiet: bool) -> Path:
    if dest.exists():
        return dest
    part, done_f = dest.with_suffix(".laz.part"), dest.with_suffix(".laz.done.json")
    size = _size(url)
    done: set[int] = set(json.loads(done_f.read_text())) if done_f.exists() and part.exists() else set()
    if not part.exists():
        with open(part, "wb") as fh:
            fh.truncate(size)
    chunks = [i for i in range(0, size, CHUNK) if i not in done]
    mtx = threading.Lock()
    fd = os.open(part, os.O_WRONLY)
    t0, got = time.time(), [0]

    def one(start: int) -> None:
        end = min(size, start + CHUNK) - 1
        for k in range(8):
            try:
                req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    if r.status != 206:
                        raise RuntimeError(f"HTTP {r.status} for a range")
                    pos = start
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        os.pwrite(fd, b, pos)
                        pos += len(b)
                if pos != end + 1:
                    raise RuntimeError(f"short range {pos - start}/{end + 1 - start}")
                with mtx:
                    done.add(start)
                    got[0] += end + 1 - start
                    done_f.write_text(json.dumps(sorted(done)))
                return
            except Exception as e:  # noqa: BLE001 - network, retried
                if k == 7:
                    raise
                time.sleep((20 if "429" in str(e) else 3) * (k + 1))
                if not quiet:
                    print(f"  retry {dest.name}@{start} ({e})", file=sys.stderr)

    try:
        with ThreadPoolExecutor(conns) as ex:
            list(ex.map(one, chunks))
    finally:
        os.close(fd)
    if len(done) * CHUNK < size and len(done) != len(range(0, size, CHUNK)):
        raise RuntimeError(f"{dest.name}: incomplete")
    os.replace(part, dest)
    done_f.unlink(missing_ok=True)
    if not quiet:
        dt = time.time() - t0
        print(
            f"  {dest.name}: {size / 1e6:.0f} MB in {dt:.0f}s ({got[0] / 1e6 / max(dt, 1e-3):.2f} MB/s)",
            file=sys.stderr,
        )
    return dest


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("index")
    a.add_argument("--bbox", required=True)
    a.add_argument("--out", required=True)
    g = sub.add_parser("get")
    g.add_argument("--index", required=True)
    g.add_argument("--tiles", required=True, help="comma list")
    g.add_argument("--conns", type=int, default=12)
    args = ap.parse_args()
    if args.cmd == "index":
        bb = tuple(float(v) for v in args.bbox.split(","))
        idx = build_index(bb)  # type: ignore[arg-type]
        out = Path(os.path.expanduser(args.out))
        out.write_text(json.dumps(idx, indent=1))
        by = {}
        for t in idx["tiles"].values():
            by[t["project"]] = by.get(t["project"], 0) + 1
        print(f"{len(idx['tiles'])} tiles {by}")
    else:
        idx = json.loads(Path(os.path.expanduser(args.index)).read_text())
        for t in args.tiles.split(","):
            e = idx["tiles"][t]
            download(e["url"], local_path(t, e), args.conns)


if __name__ == "__main__":
    main()
