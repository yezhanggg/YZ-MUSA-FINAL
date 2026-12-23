"""tools/blender/lot_trees.py --place: the cover each place reads, the chunk grid, CRS units and the tile format
(no drive needed)."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "blender"))
import lot_trees as LT  # noqa: E402


def test_cover_source_per_place(tmp_path: Path) -> None:
    pit = LT.cover_source("pittsburgh", drive=tmp_path)
    assert pit["path"] == str(tmp_path / "processed/pittsburgh/cover_work/div7_3m_tta/tiles.vrt")
    assert (pit["tree"], pit["nodata"], pit["name"]) == (2, (255,), "model:div7_3m_tta")
    alt = LT.cover_source("allentown", drive=tmp_path)
    assert alt["name"] == "model:r34_c5_s0" and alt["tiles"].endswith("allentown/cover_work/r34_c5_s0/tiles")
    phl = LT.cover_source("philadelphia", drive=tmp_path)
    assert phl["path"] == str(tmp_path / "raw/landcover/philadelphia/landcover_2018.tif")
    assert (phl["tree"], phl["nodata"], phl["tiles"]) == (1, (0, 255), None)
    # an explicit run wins over the place's own source
    ft = LT.cover_source("philadelphia", "ft_c5_philadelphia", drive=tmp_path)
    assert ft["name"] == "model:ft_c5_philadelphia" and ft["tree"] == 2


def test_chunk_grid(tmp_path: Path) -> None:
    assert LT.chunk_grid(2048, 1025) == [(0, 0), (0, 1), (1, 0), (1, 1)]
    assert LT.chunk_grid(10, 10, tmp_path / "missing") == [(0, 0)]
    for name in ("r000_c007.tif", "r002_c010.tif", "r001_c007.tif", "notes.txt"):
        (tmp_path / name).write_bytes(b"")
    assert LT.chunk_grid(99999, 99999, tmp_path) == [(0, 7), (1, 7), (2, 10)]


def _disc_raster(path: Path, crs: str, px: float, tree: int) -> None:
    rasterio = pytest.importorskip("rasterio")
    from rasterio.transform import from_origin

    n = 160
    yy, xx = np.mgrid[0:n, 0:n]
    cls = np.full((n, n), 3, np.uint8)
    cls[(xx - 80) ** 2 + (yy - 80) ** 2 < 20**2] = tree  # a canopy disc of 20 pixels
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        width=n,
        height=n,
        count=1,
        dtype="uint8",
        crs=crs,
        transform=from_origin(1000.0, 5000.0, px, px),
        nodata=255,
    ) as dst:
        dst.write(cls, 1)


def _trunks(path: Path, tree: int) -> np.ndarray:
    import rasterio
    from shapely import STRtree, box

    LT._W.clear()
    src = rasterio.open(path)
    unit = float(src.crs.linear_units_factor[1])
    LT._W.update(
        path=str(path), bld=(STRtree([]), []), streets=(STRtree([]), []), box=box, tree=tree, nodata=(255,), unit=unit
    )
    try:
        a, stats = LT._chunk((0, 0))
    finally:
        LT._W.clear()
    assert stats[1] > 0
    return a


def test_chunk_works_in_metres_for_a_feet_crs(tmp_path: Path) -> None:
    """The same canopy on a metre grid and on a US-foot grid (EPSG:2272) gives the same crowns in metres."""
    pytest.importorskip("rasterio")
    pytest.importorskip("shapely")
    ft = 0.6 / 0.3048006096012192
    _disc_raster(tmp_path / "m.tif", "EPSG:26918", 0.6, 2)
    _disc_raster(tmp_path / "ft.tif", "EPSG:2272", ft, 1)
    am, af = _trunks(tmp_path / "m.tif", 2), _trunks(tmp_path / "ft.tif", 1)
    assert len(am) == len(af) > 0
    np.testing.assert_allclose(np.sort(am[:, 2]), np.sort(af[:, 2]), atol=1e-6)  # crown radius, m
    np.testing.assert_allclose(np.sort(am[:, 3]), np.sort(af[:, 3]), atol=1e-6)  # depth, m
    assert am[:, 2].max() == pytest.approx(7.0)  # 20 px x 0.6 m deep: the largest crown


def test_tiles_round_trip(tmp_path: Path) -> None:
    lon = np.array([-75.1652, -75.1650, -75.4800])
    lat = np.array([39.9526, 39.9530, 40.6000])
    info = LT.write_tiles(
        tmp_path,
        lon,
        lat,
        [8.0, 12.3, 18.0],
        [2.5, 4.05, 7.0],
        [0, 1, 3],
        [0, 64, 255],
        meta={"place": "x", "cover": "landcover_2018"},
    )
    assert info["count"] == 3 and info["cover"] == "landcover_2018" and sum(info["tiles"].values()) == 3
    got = LT.read_tiles(tmp_path, -75.6, 39.9, -75.1, 40.7)
    got.sort(key=lambda t: (t["lon"], t["lat"]))
    assert len(got) == 3
    for t, lo, la in zip(got, sorted(lon), [40.6, 39.9526, 39.9530], strict=True):
        assert abs(t["lon"] - lo) < 1e-6 and abs(t["lat"] - la) < 1e-6
    assert [t["height"] for t in got] == [18.0, 8.0, 12.3]
