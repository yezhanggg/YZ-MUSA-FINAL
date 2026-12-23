# Backyard Homes PA

Can I build a backyard home on my lot? This tool answers that for 1.4 million lots in Pennsylvania.

**[Live site](https://pa-adu.vercel.app)** · **[Slides](https://pa-adu.vercel.app/#/slides)** · **[Method and notebooks](https://pa-adu.vercel.app/#/method)**

![A Pittsburgh lot open in the tool: the map on the left, the verdict "Yes, with approval" and the rule checks on the right](docs/img/test-site.jpg)

> Not legal advice. Not a zoning determination. Parcel lines are not a survey.

## What it does

Pick a lot on the map and the tool answers:

- **Is it allowed?** Which kinds of accessory dwelling unit (ADU) the zoning allows, and the approval needed, with the code section.
- **Does it fit?** The largest unit that fits in the yard after setbacks, and where.
- **Does it pay?** Build cost, rent and the added property tax.
- **What if the law changes?** The same lot under HB 2186, a bill that is not law.
- **What will it look like?** A 3D view of the lot with the houses next door and winter trees (as much on each lot as its tree cover, placed where the aerial photo shows them), under a sky that follows the sun to a warm dusk. Photoreal traces the light in your browser (soft shadows, skylight, light bounced off each wall in its own colour, a warm low sun), with no server. In a build with a Google Map Tiles key, Real 3D sets the cottage in Google's photographed 3D mesh of the street.

**ParcelIQ**, the chat in the search box, answers in plain words from the tool's own data and cites its sources.

## How it works

1. **Read the aerial photo.** A U-Net labels each pixel of 2022 NAIP imagery as building, tree or open ground.
2. **Read the zoning codes.** 225 codes (Philadelphia, Pittsburgh and 223 towns) are turned into rule files, with the section and link behind every number.
3. **Fit test.** Setbacks come off the lot, buildings come out, and the largest rectangle left is the room for the unit.
4. **Money.** Costs come from one assumptions file. Rents come from HUD Small Area Fair Market Rents.

## Results

| | |
|---|---|
| Land cover U-Net, test mIoU on unseen counties | 0.71 (Random Forest baseline 0.36) |
| Fit test vs. 250 hand-labeled lots | 80.0% agree in Philadelphia, 78.3% in Pittsburgh |
| Lots where a detached unit is legal and fits | 13.7% today, 54.3% under HB 2186 |

Lot answers cover 1,405,132 lots in 17 places and 146 towns (Nov 30, 2026). Elsewhere the map shows the ADU rule by county, town, tract and ZIP.

Details: [Methods](docs/METHODS.md) · [Limits](docs/LIMITS.md) · [Data licenses](docs/LICENSES.md)

## Run it locally

```bash
npm install
npm run dev          # the site
npm test             # web tests
python -m pytest -q tests   # pipeline tests
```

- Lot data lives outside the repo, in `ADU_DATA_DIR` (default `~/musa-drive`).
- ParcelIQ needs `ANTHROPIC_API_KEY` in a `.env` file at the repo root. Never commit it.
- Python setup and the full data pipeline: [docs/RUNNING.md](docs/RUNNING.md).

## Folders

| Folder | What's in it |
|---|---|
| `app/` | The website, the tool and the slides (React, Vite, MapLibre) |
| `agent/`, `api/` | ParcelIQ: the server function, its tools and tests |
| `pipeline/` | Data builds: places, rules, fit test, lots, money, land cover |
| `shared/` | Rule files with citations, money assumptions |
| `musa6950/` | Course notebooks, the U-Net, the detector and write-ups |
| `docs/` | Methods, limits, data sources, changelog |

## About

Final project for MUSA 6950, AI for Urban Sustainability, University of Pennsylvania, Fall 2026. By Ye Zhang.

Code: Apache-2.0. Data sources keep their own terms ([docs/LICENSES.md](docs/LICENSES.md)).
