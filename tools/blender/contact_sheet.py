"""A contact sheet of lot stills (system Python + Pillow): each still with its lot id, address, how the cottage is drawn
and the render time from its sidecar JSON.

  python3 tools/blender/contact_sheet.py --out ~/musa-drive/qa/b2/contact_sheet.png [lot ids ...]
  # default: the lots of stills_list.json plus the three showcase lots, from ~/musa-drive/lots/pittsburgh/renders
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
SHOWCASE = ["42003-0086N00208000000", "42003-0116K00029000000", "42003-0033F00236000000"]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("lots", nargs="*")
    p.add_argument("--dir", default=os.path.expanduser("~/musa-drive/lots/pittsburgh/renders"))
    p.add_argument("--out", required=True)
    p.add_argument("--cols", type=int, default=3)
    p.add_argument("--w", type=int, default=800)
    a = p.parse_args()
    lots = a.lots or SHOWCASE + [x["lot_id"] for x in json.loads((HERE / "stills_list.json").read_text())["lots"]]
    d = Path(a.dir)
    tw, th = a.w, a.w * 10 // 16
    cap = 46
    rows = (len(lots) + a.cols - 1) // a.cols
    sheet = Image.new("RGB", (a.cols * tw, rows * (th + cap)), (24, 24, 24))
    dr = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 15)
    except OSError:
        font = ImageFont.load_default()
    for i, lot in enumerate(lots):
        x, y = (i % a.cols) * tw, (i // a.cols) * (th + cap)
        f = d / f"{lot}.webp"
        if f.exists():
            im = Image.open(f).convert("RGB").resize((tw, th), Image.LANCZOS)
            sheet.paste(im, (x, y))
        side = json.loads((d / f"{lot}.json").read_text()) if (d / f"{lot}.json").exists() else {}
        adu = side.get("adu", {})
        r = side.get("render", {})
        line1 = f"{i + 1}. {side.get('address') or ''}  {lot}"
        drawn = side.get("drawn_as", "").split(" (")[0]  # "ghost (does not fit: ...)" -> "ghost"
        line2 = (
            f"{drawn}  |  {adu.get('status', '')}  |  build {r.get('build_s', '?')} s, render {r.get('render_s', '?')} s"
            f"  |  {side.get('rendered', '')[:16]}"
        )
        dr.text((x + 8, y + th + 4), line1, fill=(235, 235, 235), font=font)
        while line2 and dr.textlength(line2, font=font) > tw - 16:
            line2 = line2[:-2]
        dr.text((x + 8, y + th + 24), line2, fill=(170, 170, 170), font=font)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    sheet.save(a.out)
    print(a.out, sheet.size)


if __name__ == "__main__":
    main()
