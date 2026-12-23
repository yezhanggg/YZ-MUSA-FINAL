"""A small PMTiles v3 reader (header, root and leaf directories, one tile by z/x/y). Standard library only, so it runs
inside Blender's Python. Spec: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md"""

from __future__ import annotations

import gzip
import struct
from pathlib import Path

HEADER = struct.Struct("<11Q6B4iB2i")
FIELDS = [
    "root_off",
    "root_len",
    "meta_off",
    "meta_len",
    "leaf_off",
    "leaf_len",
    "data_off",
    "data_len",
    "n_addr",
    "n_entries",
    "n_contents",
    "clustered",
    "int_comp",
    "tile_comp",
    "tile_type",
    "minz",
    "maxz",
    "minlon",
    "minlat",
    "maxlon",
    "maxlat",
    "cz",
    "clon",
    "clat",
]


def zxy_to_id(z: int, x: int, y: int) -> int:
    acc = ((1 << (2 * z)) - 1) // 3  # tiles in all lower zooms
    d = 0
    s = 1 << (z - 1) if z > 0 else 0
    while s > 0:
        rx = 1 if x & s else 0
        ry = 1 if y & s else 0
        d += s * s * ((3 * rx) ^ ry)
        if ry == 0:
            if rx == 1:
                x, y = s - 1 - x, s - 1 - y
            x, y = y, x
        s >>= 1
    return acc + d


def _varint(b: bytes, i: int) -> tuple[int, int]:
    v = shift = 0
    while True:
        c = b[i]
        i += 1
        v |= (c & 0x7F) << shift
        if c < 0x80:
            return v, i
        shift += 7


def _directory(raw: bytes) -> list[tuple[int, int, int, int]]:
    n, i = _varint(raw, 0)
    ids, runs, lens, offs = [], [], [], []
    last = 0
    for _ in range(n):
        d, i = _varint(raw, i)
        last += d
        ids.append(last)
    for _ in range(n):
        v, i = _varint(raw, i)
        runs.append(v)
    for _ in range(n):
        v, i = _varint(raw, i)
        lens.append(v)
    for k in range(n):
        v, i = _varint(raw, i)
        offs.append(offs[k - 1] + lens[k - 1] if v == 0 and k > 0 else v - 1)
    return list(zip(ids, runs, lens, offs, strict=False))


class PMTiles:
    def __init__(self, path: str | Path):
        self.f = open(path, "rb")  # noqa: SIM115 (kept open while the reader lives)
        h = self.f.read(127)
        if h[:7] != b"PMTiles" or h[7] != 3:
            raise ValueError(f"{path} is not PMTiles v3")
        self.h = dict(zip(FIELDS, HEADER.unpack(h[8:127]), strict=False))
        self.root = _directory(self._read(self.h["root_off"], self.h["root_len"], True))
        self._leaves: dict[int, list] = {}

    def _read(self, off: int, length: int, internal: bool) -> bytes:
        self.f.seek(off)
        b = self.f.read(length)
        comp = self.h["int_comp"] if internal else self.h["tile_comp"]
        return gzip.decompress(b) if comp == 2 else b

    def metadata(self) -> bytes:
        return self._read(self.h["meta_off"], self.h["meta_len"], True)

    def get(self, z: int, x: int, y: int) -> bytes | None:
        tid = zxy_to_id(z, x, y)
        d = self.root
        for _ in range(4):
            lo, hi = 0, len(d) - 1
            hit = None
            while lo <= hi:  # last entry with id <= tid
                m = (lo + hi) // 2
                if d[m][0] <= tid:
                    hit = d[m]
                    lo = m + 1
                else:
                    hi = m - 1
            if hit is None:
                return None
            eid, run, length, off = hit
            if run == 0:  # leaf directory
                key = self.h["leaf_off"] + off
                if key not in self._leaves:
                    self._leaves[key] = _directory(self._read(key, length, True))
                d = self._leaves[key]
                continue
            if tid < eid + run:
                return self._read(self.h["data_off"] + off, length, False)
            return None
        return None
