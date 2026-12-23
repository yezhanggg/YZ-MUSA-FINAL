"""Renders the six MUSA 6950 notebooks for the Method page (app/src/pages/Research.tsx), the way the course's Quarto
lab pages show a notebook: the prose, each code cell and its outputs right below it, and a contents list.

Run from anywhere (Quarto 1.8 on the PATH or in /usr/local/bin, Python with beautifulsoup4):
    python app/render_notebooks.py

Nothing is run again. The outputs stay exactly as saved in musa6950/notebooks/*.ipynb, so run this script again after
a notebook changes. Quarto is only used here, on this computer. The site itself needs no Quarto.

1. The six notebooks are joined in order into one copy. Each notebook's first heading becomes a part heading
   ("Part 1. Look at the data + hand-label lots").
2. Quarto renders the copy to HTML: no execution, code highlighting, a table of contents.
3. The script keeps the body, moves the pictures next to it and reads the headings for the contents list.

Writes, in app/public/notebooks/ (replaced each time):
    musa6950.json          the title, the parts, the contents list and the body HTML
    musa6950/fig/*.png     the figures
"""

import copy
import json
import re
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

from bs4 import BeautifulSoup, Comment

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
NB_DIR = ROOT / "musa6950" / "notebooks"
NAME = "musa6950"
OUT = HERE / "public" / "notebooks"
SITE_DIR = f"notebooks/{NAME}"
TITLE = "Room on the lot: the notebooks"
PARTS = ["01_look_and_label", "02_random_forest", "03_unet", "04_sheds", "05_room_rule", "06_statewide"]

INTRO = """Six notebooks, run in order. Each one is a step of the project and builds on a course lab.
The outputs below are exactly as saved in the notebooks.

1. Look at the data and pick lots to hand-label
2. Random Forest baseline (Lab 6)
3. U-Net for building, tree and open ground (Lab 9, Assignment 6)
4. Garages and sheds (Lab 8, Assignment 5)
5. Room for an ADU on each lot
6. Statewide numbers

Run `python musa6950/get_data.py` first."""

QUARTO_YML = """\
title: "{title}"
execute:
  enabled: false
format:
  html:
    from: markdown+lists_without_preceding_blankline
    toc: true
    toc-depth: 3
    code-copy: true
    anchor-sections: false
"""

COPY_ICON = (
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" '
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" '
    'rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
)


def quarto_bin() -> str:
    found = shutil.which("quarto")
    if found:
        return found
    for p in ("/usr/local/bin/quarto", "/opt/homebrew/bin/quarto", "/Applications/quarto/bin/quarto"):
        if Path(p).exists():
            return p
    raise SystemExit("Quarto was not found. Install Quarto 1.8 (https://quarto.org) and try again.")


def text_of(source) -> str:
    return "".join(source) if isinstance(source, list) else source


def png_size(path: Path) -> tuple[int, int]:
    head = path.read_bytes()[:24]
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return 0, 0
    return struct.unpack(">II", head[16:24])


def md(text: str) -> dict:
    return {"cell_type": "markdown", "metadata": {}, "source": text.splitlines(keepends=True)}


def join() -> tuple[dict, list[dict], str]:
    """One notebook from the six parts. Returns it, the parts (file and heading) and the Python version."""
    cells = [md(INTRO)]
    parts = []
    first = None
    for i, stem in enumerate(PARTS, 1):
        nb = json.loads((NB_DIR / f"{stem}.ipynb").read_text(encoding="utf-8"))
        first = first or nb
        part_cells = copy.deepcopy(nb["cells"])
        heading = stem
        for c in part_cells:
            if c["cell_type"] != "markdown":
                continue
            src = text_of(c["source"])
            m = re.match(r"\s*#\s+(?:\d+\s+)?(.+?)\s*(\n|$)", src)
            if m:
                heading = m.group(1)
                rest = src[m.end() :].lstrip("\n")
                c["source"] = f"# Part {i}. {heading}\n\n{rest}".splitlines(keepends=True)
            else:
                part_cells.insert(0, md(f"# Part {i}. {heading}"))
            break
        for c in part_cells:
            if c["cell_type"] == "code":
                # Run times and other kernel details are not shown.
                c["metadata"] = {k: v for k, v in c.get("metadata", {}).items() if k == "tags"}
        cells += part_cells
        parts.append({"file": f"musa6950/notebooks/{stem}.ipynb", "title": f"Part {i}. {heading}"})
    out = {k: v for k, v in first.items() if k != "cells"}
    out["cells"] = cells
    py = first.get("metadata", {}).get("language_info", {}).get("version", "")
    return out, parts, py


def tidy(main, fig_src: Path, fig_dst: Path) -> list[dict]:
    """Cleans Quarto's body in place for the site. Returns the contents list."""
    for tag in main.select("header#title-block-header, script, style, link"):
        tag.decompose()
    for node in main.find_all(string=lambda s: isinstance(s, Comment)):
        node.extract()
    for div in main.select("div.cell[id]"):
        del div["id"]  # the six notebooks reuse cell ids
    for el in main.find_all(True):
        for attr in [a for a in el.attrs if a.startswith("data-quarto-private") or a == "data-execution_count"]:
            del el[attr]

    # Code: drop the line anchors (they would change the page's hash) and use our own copy button.
    for a in main.select("pre.sourceCode a[href^='#']"):
        a.decompose()
    for span in main.select("pre.sourceCode code > span[id]"):
        del span["id"]
    for btn in main.select("button.code-copy-button"):
        btn.replace_with(
            BeautifulSoup(
                f'<button type="button" class="nb-copy" aria-label="Copy the code" title="Copy the code">{COPY_ICON}</button>',
                "html.parser",
            )
        )

    # Pictures: next to the page, sized so the page does not jump while they load.
    fig_dst.mkdir(parents=True, exist_ok=True)
    for img in main.select("img"):
        name = Path(img.get("src", "")).name
        if not (fig_src / name).exists():
            continue
        shutil.copy2(fig_src / name, fig_dst / name)
        img["src"] = f"{SITE_DIR}/fig/{name}"
        w, h = png_size(fig_dst / name)
        if w and h:
            img["width"], img["height"] = str(w), str(h)
        img["loading"] = "lazy"
        img["decoding"] = "async"
        img["alt"] = img.get("alt") or "Figure output"

    for a in main.select("a[href]"):
        if a["href"].startswith(("http://", "https://")):
            a["target"] = "_blank"
            a["rel"] = "noreferrer"

    toc = []
    for sec in main.select("section[id]"):
        head = sec.find(re.compile(r"^h[1-6]$"), recursive=False)
        if head is None:
            continue
        level = int(head.name[1])
        if level <= 3:
            toc.append({"id": sec["id"], "text": head.get_text(" ", strip=True), "level": level})
    return toc


def main() -> None:
    nb, parts, py = join()
    counts = {
        "code": sum(c["cell_type"] == "code" for c in nb["cells"]),
        "markdown": sum(c["cell_type"] == "markdown" for c in nb["cells"]),
    }
    with tempfile.TemporaryDirectory(prefix="nb-render-") as tmp:
        work = Path(tmp) / "quarto"
        stage = Path(tmp) / "out"
        work.mkdir()
        (stage / NAME).mkdir(parents=True)
        (work / f"{NAME}.ipynb").write_text(json.dumps(nb), encoding="utf-8")
        (work / "_quarto.yml").write_text(QUARTO_YML.format(title=TITLE), encoding="utf-8")
        run = subprocess.run(
            [quarto_bin(), "render", f"{NAME}.ipynb", "--to", "html"], cwd=work, capture_output=True, text=True
        )
        if run.returncode != 0:
            print(run.stdout[-3000:], run.stderr[-3000:])
            raise SystemExit("quarto render failed. The page in app/public/notebooks/ is unchanged.")

        soup = BeautifulSoup((work / f"{NAME}.html").read_text(encoding="utf-8"), "html.parser")
        main_el = soup.select_one("main#quarto-document-content")
        if main_el is None:
            raise SystemExit("Quarto's page has no <main> element. Check the Quarto version.")
        toc = tidy(main_el, work / f"{NAME}_files" / "figure-html", stage / NAME / "fig")
        body = re.sub(r"\n{3,}", "\n\n", main_el.decode_contents().strip())

        page = {"title": TITLE, "parts": parts, "python": py, "cells": counts, "toc": toc, "html": body}
        (stage / f"{NAME}.json").write_text(json.dumps(page, ensure_ascii=False), encoding="utf-8")
        if OUT.exists():
            shutil.rmtree(OUT)
        shutil.copytree(stage, OUT)

    out = OUT / f"{NAME}.json"
    figs = list((OUT / NAME / "fig").glob("*.png"))
    print(
        f"  {out.relative_to(ROOT)}  {out.stat().st_size / 1e3:.0f} KB  ({len(toc)} headings, {counts['code']} code cells)"
    )
    print(f"  {len(figs)} figures  {sum(f.stat().st_size for f in figs) / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
