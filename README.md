# Backyard Homes PA

Can I build a backyard home on my lot? This tool answers that for one lot in Pennsylvania.

**Live site: [pa-adu.vercel.app](https://pa-adu.vercel.app)** · Talk slides (Room for a Backyard Home): [pa-adu.vercel.app/#/slides](https://pa-adu.vercel.app/#/slides)

![A Pittsburgh lot open in the tool: the map on the left, the verdict "Yes, with approval" and the rule checks on the right](docs/img/test-site.jpg)

*A Pittsburgh lot: the unit fits, but it needs the zoning administrator's sign-off.*

Pick a lot on the map and the tool tells you:

- Is it allowed? Which kinds of accessory dwelling unit (ADU) the zoning allows and what approval it needs, with the code section.
- Does it fit? The biggest unit that fits in the yard after setbacks, and where it goes.
- What does it cost and earn? Building cost, rent and the added property tax.
- What if the law changes? The same lot under HB 2186, a bill that is not law.
- What next? Parcel facts, zoning district, town documents and who to call.

You can also ask ParcelIQ, the chat in the search box, in plain words. It runs on Claude Haiku 5.5 with 25 tools over the tool's own data, cites its sources and says "not on file" instead of guessing.

> Not legal advice. Not a zoning determination. Parcel lines are not a survey.

## Where it works

Lot answers cover 1,405,132 lots in 17 places and 146 towns (Nov 30, 2026).

| Place | Lots |
|---|---|
| Philadelphia | 459,998 |
| Pittsburgh | 92,081 |
| Montgomery County (29 towns) | 176,161 |
| Bucks County (18 towns) | 112,610 |
| Delaware County (20 towns) | 107,648 |
| Chester County (22 towns) | 75,974 |
| Lancaster County (12 towns) | 70,602 |
| York County (11 towns) | 59,150 |
| Allegheny County suburbs (6 towns) | 51,569 |
| Dauphin County (4 towns, with Harrisburg) | 43,086 |
| Northampton County (6 towns, with Easton) | 37,167 |
| Allentown | 29,158 |
| Erie | 26,150 |
| Cumberland County (5 towns) | 21,644 |
| Centre County (4 towns, with State College) | 15,998 |
| Altoona | 15,020 |
| Butler County (4 towns) | 11,116 |

Everywhere else, the map shows the ADU rule by county, town, census tract and ZIP code. 225 towns have their own rule file. The rest use a statewide baseline.

## How it works

1. Read the aerial photo. A U-Net does semantic segmentation of 2022 NAIP imagery and labels each pixel building, tree or open ground.
2. Rules. Each town's zoning code goes into a rule file, with the section and link behind every number (`shared/rules/`).
3. Fit test. Setbacks come off the lot, buildings come out, and the largest spot left sets the unit size.
4. Money. Costs come from one assumptions file. Rents come from HUD Small Area Fair Market Rents.

Details are in [docs/METHODS.md](docs/METHODS.md). Accuracy and what is not finished are in [docs/LIMITS.md](docs/LIMITS.md).

## Run it locally

```bash
npm install
npm run dev
npm test
/opt/anaconda3/envs/geospatial/bin/python -m pytest -q tests
```

- Lot data lives outside the repo, in `ADU_DATA_DIR` (default `~/musa-drive`).
- ParcelIQ needs `ANTHROPIC_API_KEY` in a `.env` file at the repo root.
- The full data pipeline is in [docs/RUNNING.md](docs/RUNNING.md).

## Folders

| Folder | What's in it |
|---|---|
| `app/` | The website, the tool and the slides (React, Vite, MapLibre) |
| `agent/`, `api/` | ParcelIQ: the server function, its tools and the tests |
| `pipeline/` | Data builds: places, rules, fit test, lots, money, land cover |
| `shared/` | Rule files with citations, money assumptions |
| `musa6950/` | Course notebooks, the U-Net and write-ups |
| `docs/` | Methods, limits, data sources, talk notes, changelog |

## About

Final project for MUSA 6950, AI for Urban Sustainability, University of Pennsylvania, Fall 2026. By Ye Zhang.

Code: Apache-2.0. Data sources keep their own terms ([docs/LICENSES.md](docs/LICENSES.md)).
