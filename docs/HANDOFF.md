# Handoff: tuning the product by hand

This guide is for the person who keeps Backyard Homes PA running after the build. Each recipe names the exact file, the key and the commands. Commands were checked with `--help`, a dry run or a real run on 2026-11-12, as noted.

Not legal advice. Not a zoning determination. Parcel lines are not a survey.

In the commands, `G` and `M` are the two Python environments (see [RUNNING.md](RUNNING.md) section 1):

```bash
G=/opt/anaconda3/envs/geospatial/bin/python    # pipeline, rules, lots, tract analysis, tests
M=/opt/anaconda3/envs/geoai/bin/python         # land cover and detector models (torch)
cd ~/Documents/YZ-MUSA-FINAL
```

## (a) The repo on one screen

| Folder | What it is for |
|---|---|
| `app/` | The website and tool (React, Vite, MapLibre). `app/src/tool/` screens, `app/src/lib/` money, rules and lot logic, `app/src/agent/` the Ask tools in the browser, `app/public/data/` small committed files (tracts, towns, counties), `app/build_*.py` scripts that make those files and the parcel tiles |
| `api/` | `agent.ts`, the server function that calls Claude for Ask |
| `agent/` | Ask tool schemas and system prompt (`schema.ts`), the Node data provider, and the eval (`agent/eval/`) |
| `pipeline/` | Python. `places/` downloads and builds each city, `rules.py` reads rule files, `fit.py` the vector fit test, `lot.py` and `build_lots.py` the lot records, `money.py` and `market.py` cost and rent, `tract/` the MUSA 5500 tract analysis, `vision/` the land cover model, `validation/` the hand-label kit, `corpus/` the machine-read zoning pilot |
| `shared/` | `rules/` the rule files with citations (one JSON per place or bill), `assumptions.json` every money and planning number, `ASSUMPTIONS.md` its explanation |
| `musa6950/` | Course notebooks and course write-ups (`docs/`). `musa6950/yolo/` is the outbuilding detector. MUSA 5500 is in https://github.com/yezhanggg/YZMUSA5500 |
| `tests/` | Python tests, with a 50-lot regression set in `tests/regression/` |
| `tools/` | `publish_lots.sh` (lot data bundle for hosting), `town_targets.py` (rank towns for rule files), `gen_rules.py` (rule tables for the docs) |
| `docs/` | These documents |
| `site/` | The rendered class site (Quarto output). Never edit by hand |
| `data` | A link to `~/musa-drive/data` (course notebook tables). Not in git |
| `no-push/` | Private notes. Never pushed |

## (b) Change a number and rebuild

### 1. A money assumption

File: `shared/assumptions.json`, under `items`. Each key has a `label`, a value (`value`, or `low` / `mid` / `high`, or a `table`), a `note`, a `confidence` and `sources`. `shared/ASSUMPTIONS.md` explains each one.

<!-- source: shared/assumptions.json, read 2026-11-12 -->

| What you want to change | Keys |
|---|---|
| Cost range (low, mid, high) | `cost.hard_psf.<type>` (per sq ft, e.g. `cost.hard_psf.detached_new` 190 / 220 / 260), `cost.size_curve`, `cost.area_cost_factor` (per place), `cost.quality`, `cost.site_work`, `cost.utility_connection`, `cost.septic_upgrade`, `cost.contingency`, `soft.design`, `soft.survey`, `soft.permits.<place>`, `soft.tap_fees`, `soft.construction_tax.philadelphia` |
| Rent | `rents.source` (points to the HUD Small Area FMR file `processed/market/safmr_pa.parquet`), `rents.fallback`, `rents.bedroom_cuts_sqft` (size to bedrooms), `rents.rent_factor` (1.0) |
| Running costs and tax | `operating.*`, `tax.*`, `value.cap_rate` |
| Financing | `financing.pmms30` (0.0718), `financing.pmms30_2026_avg` (0.0653), `financing.pmms15`, `financing.heloc_rate`, `financing.fha_mip`, `financing.presets` (cash, heloc, construction_to_perm, fha_203k, all_borrowed), `financing.default_preset` (construction_to_perm) |
| Pays / close / does not pay | `verdict.rules` (table: `dscr_pays` 1.2, `close_band` 0.1, `tax_basis`, `cash_hurdle_key`) |
| Tract payoff screen (MUSA 5500) | `tract.payoff.*` (size, cost per sq ft, soft share, loan years, running cost share, close band, rent basis) |
| ADUs by 2031 factors (MUSA 5500) | `tract.forecast.*` |

How it reaches the tool:

- The browser imports `shared/assumptions.json` at build time (`app/src/lib/money.ts`, `numbers.ts`, `lot/buildSteps.ts`). Cost, financing, tax and verdict changes need only an app rebuild. No lot rebuild.
- Two money facts are stored in each lot record: the rents by bedroom for the lot's ZIP and the rent source (`pipeline/build_lots.py`, `money_of`). A new rent file, or a change to `rents.source`, needs a lot rebuild (recipe 2).
- The tract payoff and forecast read `tract.*` when they run. Rerun them (recipe 5).

Steps:

```bash
# 1. Edit the value in shared/assumptions.json. Keep label, note, confidence and sources current.
$G .github/scripts/check_schemas.py                       # schema check (ran 2026-11-12: 0 problems)
$G -m pipeline.money demo --zip 15217 --place pittsburgh --size 600 --type detached_new   # see the effect (ran 2026-11-12)
$G -m pipeline.money fixture                              # rewrite tests/fixtures/money_cases.json (help checked)
$G -m pytest -q tests/test_money.py                       # Python money tests
npx vitest run app/src/lib/money.test.ts                  # the browser gives the same answer to the cent
npm run build                                             # rebuild the app
```

Pass `--place` to `money demo`. Without it the demo uses Philadelphia costs for any ZIP.

The course notebooks read the same file through `pipeline/money.py` and `pipeline/tract/payoff.py`. Re-execute them after a change that affects them.

### 2. A lot threshold (needs a lot rebuild)

File: `shared/assumptions.json`, keys under `lots.`. The lot builder reads them at start (`pipeline/build_lots.py`, top of the file).

<!-- source: shared/assumptions.json lots.*, read 2026-11-12 -->

| Key | Now | What it does |
|---|---|---|
| `lots.flag.steep_slope_min_share` | 0.25 | Share of the lot in the steep slope layer to set the flag |
| `lots.flag.landslide_min_share` | 0.25 | Same for landslide-prone ground |
| `lots.terrain.moderate_slope_pct` | 15 | Mean slope under the best spot from which the ground is moderate (no lot rebuild: rerun `build_lots terrain --force`) |
| `lots.terrain.steep_slope_pct` | 25 | Mean slope from which the ground is steep (`terrain.steep_site`), and the cut for the gentle fit. Same rerun |
| `lots.flag.flood_min_share` | 0.1 | Same for the floodplain |
| `lots.flag.historic_min_share` | 0.5 | Same for a historic district |
| `lots.garage.min_sqft` | 180 | Smallest accessory building read as a garage |
| `lots.garage.min_gap_ft`, `behind_tol_ft`, `access_ft` | 3, 5, 75 | The strict garage test |
| `lots.accessory_clearance_ft` | 5 | Clearance between a new unit and a garage or shed |
| `lots.party_wall.tol_ft`, `min_ft` | 1.5, 12 | When a side lot line counts as a party wall |
| `lots.story_ft` | 10 | Height per story when none is measured |
| `lots.street_search_ft` | 200 | Search distance for the streets that front a lot |
| `lots.fallback_setbacks_ft` | front 25, side 5, rear 5, separation 10 | Used only where the rule files give no value. Marked "assumed" in the record |

Steps (times from the Nov 11 builds, 4 workers):

```bash
$G -m pytest -q tests/test_regression_lots.py             # see what the change moves on 50 real lots
$G tests/regression/make_cases.py                         # prints what moved
$G tests/regression/make_cases.py --update-expected       # only when the change is intended
$G -m pipeline.build_lots run --place pittsburgh --workers 4 --force     # about 18 minutes
$G -m pipeline.build_lots run --place philadelphia --workers 4 --force   # about 52 minutes
$G -m pipeline.build_lots validate --place pittsburgh     # then the same for philadelphia
$G -m pipeline.build_lots stats --place pittsburgh
$G -m pipeline.build_lots qa --place pittsburgh --n 20    # contact sheet in lots/<place>/qa/. Look at it
$G app/build_lot_tiles.py --place pittsburgh             # parcel tiles (needs tippecanoe)
tools/publish_lots.sh                                     # bundle in ~/musa-drive/host, nothing uploaded
```

The 14 places in the app (Nov 28, 2026) are `pittsburgh`, `philadelphia`, `allentown`, `chester_county`, `centre_county`, `montgomery_county`, `dauphin_county`, `erie_county`, `lancaster_county`, `cumberland_county`, `northampton_county`, `bucks_county`, `york_county` and `delaware_county`. `berks_county` is built but held back (its data license). The same commands work for each. To rebuild a live place without touching its files, build it in a staging data root (`ADU_DATA_DIR`) and move it in after (docs/ADDING_A_CITY.md section 7). The full rebuild of the four town places (Allentown, Chester County, Centre County and Montgomery County, with terrain) took about 70 minutes in all on the evening of Nov 14.

<!-- source: ~/musa-drive/ops/logs/build-lots-run-pittsburgh.log ("total 17.7 min"), build-lots-run-philadelphia.log ("total 52.5 min"). Validate and stats for Philadelphia took about one hour (manifest 21:41, stats 22:50 on Nov 11) -->

All `build_lots` subcommands were checked with `--help`. Validate plus stats for Philadelphia took about an hour on Nov 11. Then publish (section e). After a rebuild, refresh the numbers in the docs from `lots/<place>/stats.json` and `manifest.json` (each table names its source).

### 3. A zoning rule value

Files: `shared/rules/philadelphia.json`, `pittsburgh.json`, the bill files (`bill250042.json`, `hb2186.json`, `sb1346.json`), `default.json`, the town files `pa_<county>_<town>.json` and `pa_statewide.json`. Read `shared/rules/README.md` first.

Every value is a leaf with `value`, `section`, `url`, `verified_on` and `confidence`. Change all of them together. Never write a value you did not read in the code text.

```bash
$G -m pipeline.rules validate                             # every rule file against the schema
$G -m pytest -q tests/test_rules.py tests/test_town_rules.py
$G -m pytest -q tests/test_regression_lots.py             # a city rule change moves lots here
$G tests/regression/make_cases.py --update-expected       # only when the change is intended
python3 tools/gen_rules.py towns > docs/RULES_TOWNS.md    # refresh the town table (tested: same output today)
node_modules/.bin/jiti tools/gen_docs_index.ts            # refresh the assistant's docs index after any doc edit
```

- A change to `philadelphia.json`, `pittsburgh.json`, a bill file or `default.json` changes lot records. Rebuild the two cities (recipe 2).
- A change to a town file in a lot place (Allentown, and the towns of the Chester, Centre and Montgomery places, listed in each `manifest.json` under `towns`) changes lot records. Rebuild that place. Any other town file changes no lot file. The assistant reads town files at run time. The MUSA 5500 forecast reads them through `pipeline/tract/legal.py`, so rerun recipe 5 if you want the 2031 numbers to follow.
- `python -m pipeline.rules resolve ...` prints the resolved rules for one lot. Options are in [RUNNING.md](RUNNING.md) section 3.6.

### 4. Add a town rule file

1. Read `shared/rules/TOWNS.md`. It gives the file name, every key and the review steps.
2. The ranked list of towns is `shared/rules/towns_index.json`, made by `python tools/town_targets.py` (help checked). Each entry has `file`, `status` (`todo`, `drafted`, `verified`) and `status_note`. Update only those two fields by hand.
3. Write the file, then run `pipeline.rules validate` and `tests/test_town_rules.py`.
4. Mark it `drafted` until a second reader checks it, and write the open point in `status_note`.
5. Regenerate `docs/RULES_TOWNS.md` as in recipe 3.

### 5. Tract analysis numbers (MUSA 5500)

The tract analysis moved to its own repository on Nov 22, 2026: https://github.com/yezhanggg/YZMUSA5500 (its README has the order of the steps). Its outputs land on the data drive (`data/processed/*.csv`, `~/musa-drive/processed/5500/*`). After a rerun there:

```bash
$G app/build_data.py               # app/public/data files and app/src/lib/headline.json
```

- `app/build_data.py` has no `--help`. Any call runs the full build and rewrites `app/public/data/` and `app/src/lib/headline.json`.
- `headline.json` feeds `app/src/lib/numbers.ts` (the Research page and ParcelIQ's passages). Two values in `numbers.ts` are typed by hand (`rfMiou`, `lotsWithRoom`). Check them after a rerun.

### 6. The land cover and detector models

Runs live on the drive:

| What | Where |
|---|---|
| Land cover runs | `~/musa-drive/models/<run>/` (`best.pt`, `config.json`, `log.csv`, `result.json`, `test_scores*.json`, `city_<city>_scores*.json`) |
| Published reference model | `~/musa-drive/models/external/unet_v2_r34/` |
| Detector run | `~/musa-drive/models/yolo/runs/real/` (weights, `eval/eval.json`) |
| Per-lot cover | `~/musa-drive/processed/<city>/cover*.parquet`, comparisons in `cover_compare*.json` |

Score and rerun:

```bash
$M -m pipeline.vision.evaluate ~/musa-drive/models/r34_c5_s0/best.pt --tta                          # test counties
$M -m pipeline.vision.evaluate ~/musa-drive/models/r34_c5_s0/best.pt --tta --data city:pittsburgh   # city boxes
$M -m pipeline.vision.city_check philadelphia --runs r34_c5_s0                                      # label and model checks
$M -m pipeline.vision.infer_lots pittsburgh --checkpoint ~/musa-drive/models/r34_c5_s0/best.pt --tta \
   --out ~/musa-drive/processed/pittsburgh/cover_model_r34_c5_s0.parquet                           # per-lot cover
$G -m pipeline.build_lots cover --place pittsburgh --workers 4                                       # put new cover in the lot files, no fit rerun
```

- All of these were checked with `--help`.
- Pittsburgh lot files read `cover_model_div7_3m_tta.parquet` first since Nov 18 (the three-model ensemble), then `cover_model_r34_c5_s0.parquet`, then `cover.parquet` (`COVER_FILES_BY_PLACE` in `pipeline/build_lots.py`). The Nov 12 to 14 runs did not pass the Pittsburgh bar for replacing `r34_c5_s0`. The Nov 18 ensemble did. See [MODEL_CARD_landcover.md](MODEL_CARD_landcover.md).
- Allentown and the first 9 county-place towns (lot data 12) read `processed/<place>/cover.parquet` from `r34_c5_s0` (Nov 14). The lots added on Nov 27 and 28 (the 8 new places and the new towns of Chester, Montgomery and Centre) have an empty cover block: run `infer_lots` and `build_lots cover` for them (as of Nov 28 not done). Only Centre County is a Chesapeake test county (about 0.70). Allentown, Chester and Montgomery are not validated. `COVER_NOTES` in `pipeline/build_lots.py` writes this note into each record. Since the full run of Nov 15 their records also have `spot_cover`, read from the same model's class maps (`MODEL_RUNS` in `pipeline/vision/cover_lookup.py`).
- Philadelphia reads `cover.parquet`, which holds the 2018 city raster.
- City boxes that overlap training boxes are left out of city scores (`pipeline/vision/city.py`).
- Training commands are in [RUNNING.md](RUNNING.md) section 4.

Detector steps are in `musa6950/yolo/README.md`. The best run is `~/musa-drive/models/yolo/runs/long640/` with the size rule classes (`eval_rule/eval_rule.json`). Its scores are against unchecked labels (see f).

### 6b. Ground slope (terrain refresh)

Ground slope comes from the USGS 3DEP 1 m DEM in `~/musa-drive/raw/elevation/<city>/` (tiles, `SOURCES.json`, `dem.vrt`). `build_lots terrain` folds a `terrain` block into the built lot records and adds slope columns to the index and app files. It does not rerun the fit and does not change any yes or no. Method: [METHODS.md](METHODS.md) section 1.10.

```bash
$G -m pipeline.build_lots terrain --place pittsburgh --workers 4     # resumable by tract (terrain_progress.jsonl)
$G -m pipeline.build_lots validate --place pittsburgh
$G -m pipeline.build_lots stats --place pittsburgh                  # stats.json gets a terrain block per group
```

- A full `run` writes records without terrain. Run `terrain` again after it.
- `--force` redoes tracts already done with the same DEM, code and thresholds. `--tracts` limits the run.
- Before it rewrites anything the step copies the files it touches to `~/musa-drive/backups/lots-<city>-pre-terrain-<old data version>/` (named in `lots/<city>/terrain_backup.txt`): `index.parquet`, `manifest.json`, `progress.jsonl`, `lot_tract.*`, `stats.json`, `app/`, and per tract `detail/<GEOID>.*` and `parts/<GEOID>.parquet`.
- Roll back: `rsync -a <backup>/ ~/musa-drive/lots/<city>/`, then delete `lots/<city>/terrain_progress.jsonl` and `terrain_backup.txt`.

### 7. The assistant (Ask)

| Item | Where |
|---|---|
| Model id | `agent/schema.ts` `DEFAULT_MODEL` = `claude-haiku-5-5`. `AGENT_MODEL` on the server overrides it |
| System prompt | `agent/schema.ts` `SYSTEM_PROMPT` |
| Tools | Schemas in `agent/schema.ts`, `app/src/agent/areaTools.ts`, `app/src/agent/ruleText.ts` and `app/src/lib/lot/agentTools.ts`. Executors in `app/src/agent/executors.ts`. 19 tools: get_site, test_adu, compare_sizes, get_rules, find_lots, set_map (area and map), find_lot (any address in the lot places, from the address index), get_area_stats (tracts, towns, counties), get_lot_facts, get_lot_rules, test_unit_on_lot, compare_scenarios, lot_money, explain_limit (lot records), get_rule_text, list_rule_places (city, town and bill rule files and the town index), get_place_answer (the answer ladder for any Pennsylvania place), search_zoning_text, list_text_places (public zoning text) |
| Limits | `MAX_ROUNDS` 6 tool rounds (`agent/schema.ts`), `MAX_OUTPUT_TOKENS` 4096 and a daily cap of 2,000 model requests (`AGENT_DAILY_CAP`) in `api/agent.ts` |
| Questions | 244 in all (Nov 27): `agent/eval/questions.json` (65 in 7 groups), `questions_expert.json` (50), `questions_parcel.json` (38), `questions_tool.json` (36), `questions_ladder.json` (26), `questions_tierb.json` (10), `questions_allentown.json` (8), `questions_rule_text.json` (6), `questions_features.json` (5). The dry run passes 244 of 244 |

<!-- source: ~/musa-drive/ops/agent-eval/2026-11-16T07-45-46-claude-haiku-5-5/report.md and transcripts/, 2026-11-15T08-20-18-claude-haiku-5-5/report.md, 2026-11-15T08-27-03-claude-haiku-5-5/report.md and 2026-11-15T08-31-22-claude-haiku-5-5/report.md -->

```bash
EVAL_OUT_DIR=/tmp/evaldry npm run eval:agent -- --dry-run --limit 2   # no key, no network (ran 2026-11-12)
ANTHROPIC_API_KEY=... npm run eval:agent                              # the full set
npm run eval:agent -- --category zoning                               # one group
```

- The full run needs `ANTHROPIC_API_KEY` in the environment. The script never reads it from a file.
- Reports go to `~/musa-drive/ops/agent-eval/<run id>/report.md`.
- The last full live run is from Nov 18 (after pass 24): 118 of 120, 119 rescored, $0.15 (docs/CHANGELOG.md 2026-11-18). No live run has been made since (no API key), so the 244-question set has not been run live. The newest run reported in detail is from Nov 16 (`2026-11-16T07-45-46-claude-haiku-5-5`, Haiku): 114 of 119 with 0 made-up citations, $0.15. All five misses give the right content. Three are strict scorer patterns: feat-05 ("not checked on the ground" in place of "not validated"), tierb-01 (a table row quoted with spaces where the text has line breaks) and tierb-05 (the absence-verdict pattern). Two are wording slips: ladder-19 and ladder-23 say "I don't know", which the system prompt forbids. A prompt fix for that slip is not made yet.
- The full runs before it are from early on Nov 15 (Haiku). As run before any fix, the set of 118 scored 112 with 0 made-up citations. After the fixes and one new question (feat-05, the trees inside the suggested spot on a West Chester lot) it scored 116 of 119, again with 0 made-up citations. That run quoted one scanned word in a corrected spelling. The fix keeps scanned text word for word in quotes, and a check run of 16 questions then had 0 quotes not in the text. The three runs cost $0.31 in all. Misses of the 119 run: tierb-04 (the scanned word, fixed), town-04 and trap-05 (both right answers that the scorer's fixed patterns did not match). The strict scorer patterns were left as they are (also tierb-05, tierb-08 and market-01 and market-03, which want `get_site` where `get_area_stats` gives the same numbers).
- What the Nov 15 fixes changed: the assistant takes a lot fact the owner states ("my old carriage house") as given, keeps scanned zoning text word for word in quotes and says a piece it would fix in its own words outside the quotes, and longer answers are no longer cut off (`MAX_OUTPUT_TOKENS` 4096).
- `search_tool_docs` answers questions about the tool from the project documents (see [ARCHITECTURE.md](ARCHITECTURE.md#how-the-assistant-answers)). After editing a document it reads, run `node_modules/.bin/jiti tools/gen_docs_index.ts`.
- After a prompt or tool change, run the full set at least twice. Scores moved by a few questions between runs.

### 8. The class site

Never run Quarto inside the iCloud folder. It hangs. Render in a scratch folder on the drive and copy back only `site/`:

```bash
cd ~/Documents/YZ-MUSA-FINAL
rsync -a --exclude data --exclude node_modules --exclude site --exclude .git --exclude no-push --exclude app/public ./ ~/musa-drive/ops/scratch/qr/
(cd ~/musa-drive/ops/scratch/qr && quarto render)
rsync -a --delete ~/musa-drive/ops/scratch/qr/site/ site/
find site -name "* 2*"          # must print nothing (iCloud duplicates)
```

These commands rendered all 10 pages on 2026-11-11 with no warnings. Pages and navigation are in `_quarto.yml`. `npm run build` copies `site/` into `dist/quarto/`.

## (c) Checks before every commit

All were run on 2026-11-12 between 00:37 and 00:39. The results are in [RUNNING.md](RUNNING.md) section 5. The pytest and vitest counts below are from Nov 15. CI (`.github/workflows/ci.yml`) runs the same set on every push.

| Command | What it protects |
|---|---|
| `$G -m pytest -q tests` | Rules, fit, lot builder, money, tract analysis, validation kit, the 50-lot regression set (1,619 passed, 2 skipped early on 2026-11-15) |
| `$M -m pytest -q tests/test_vision.py` | Land cover code (needs torch) |
| `ruff check .` and `ruff format --check .` | Python lint and format (clean) |
| `mypy pipeline` | Python types. 0 errors (mypy 2.4.1, 2026-11-12). CI fails on any new one (`MYPY_STRICT`) |
| `$G .github/scripts/check_schemas.py` | Rule files, assumptions and the lot schema against their schemas |
| `npx tsc --noEmit -p tsconfig.json` | TypeScript types (0 errors) |
| `npx vitest run` | Browser money, verdicts, citations, Ask tools, eval scoring (730 passed early on 2026-11-15) |
| `node_modules/.bin/jiti tools/gen_docs_index.ts --check` | The assistant's docs index (`app/src/agent/docsIndex.json`, for `search_tool_docs`) matches the documents. Without `--check` it rewrites the index |
| `npm run build` | The production build, including the copy of `site/`. Fails if `site/` is missing |
| `npm run e2e` | Playwright browser tests on the dev server: the lot flow, Philadelphia rowhouse, address search, room map, Projecting mode (9 passed on 2026-11-12, 2.5 min). Skips when the lot files are not on the drive |
| `python .github/scripts/guard.py <base> <head>` | CI only: big files, keys and `no-push/` never committed |

## (d) Where data lives

The data root is `ADU_DATA_DIR` (default `~/musa-drive`). Other variables: `LOT_DATA_DIR` (lot files for the dev server and publishing, default `~/musa-drive/lots`), `ADU_VISION_SOURCE` (land cover images and labels), `CORPUS_DIR` (zoning pilot).

<!-- source: du -sh ~/musa-drive/* on 2026-11-12 -->

| Folder | Size | What | Safe to delete? |
|---|---|---|---|
| `raw/` | 1.4 GB | Downloads per place, with `SOURCES.json` | No. Some sources change or vanish |
| `processed/` | 5.0 GB | Built tables, per-lot cover, tract outputs (`processed/5500/`) | No |
| `lots/` | 1.5 GB (Nov 14) | The lot files of the places (15 built since Nov 28). `index.parquet`, `detail/`, `tiles/`, `stats.json`, `manifest.json` | No. `lots/pittsburgh/index.before_2272.parquet` is an old copy and can go |
| `models/` | 3.2 GB | Model runs | No |
| `validation/` | 582 MB | 250-lot sample, label sheets, results. Labels go in `validation/labels/` | No |
| `corpus/` | 364 MB | Zoning pilot texts and drafts | Only if the pilot is dropped |
| `data/` | 5.2 GB | Course notebook tables. The repo's `data` link points here | No |
| `host/` | 943 MB on disk, 985.2 MB of files (Nov 15) | Publishing bundle from `tools/publish_lots.sh` | Yes. It is rebuilt each time |
| `cache/` | 647 MB | pip, Hugging Face and Census caches | Yes. Refilled on use |
| `smoke/` | 17 MB | Small test builds | Yes |
| `data-work/` | 1.6 GB | An older copy of `data/`. No code refers to it | Yes, after a look |
| `ops/` | 8.6 GB | Logs, eval reports (`ops/agent-eval/`), queue scripts, `ops/scratch/` (render folder) | `ops/scratch/` yes. Keep `ops/agent-eval/` |
| `backups/` | 5.5 GB | A git bundle (`backups/git/`), a copy of the working folder (`main-working`), the Pittsburgh build in the old projection (`pittsburgh-epsg2271-2026-11-11`), place tables from Nov 10, old worktrees | Keep until the course is graded. Then the old worktrees and tables can go |

Also backups: `processed/<place>/<name>.prev.parquet` (the table before the last place build).

## (e) Publishing and deploying

- **Lot data**: [HOSTING.md](HOSTING.md). Build the bundle with `tools/publish_lots.sh`, push it to the separate data repository, and turn on GitHub Pages there.
- **App**: Vercel runs `npm run build` from `vercel.json`. Set these in Vercel > Settings > Environment Variables:
  - `VITE_LOT_DATA_URL`: where the lot data is hosted, with the last slash. Read at build time, so redeploy after a change.
  - `VITE_LOT_DATA_URLS`: `place=url` pairs, separated by `;`, for the places in the other data repositories (docs/HOSTING.md).
  - `ANTHROPIC_API_KEY`: needed for Ask. Server only.
  - `AGENT_MODEL`: optional. Default `claude-haiku-5-5`.
  - `AGENT_DAILY_CAP`: optional. Default 2,000 model requests a day.
- **Class site**: render it (recipe 8) and commit `site/`. Vercel serves it at `/quarto/`. The repo has no GitHub Pages workflow for the class site. If the course needs a github.io address, one has to be added (for example a workflow that publishes `site/`). This is an open choice.

## (f) Known weak spots

- **Fit accuracy is not measured by a person.**
  - 250 lots are sampled (125 per city), and no person has labeled them.
  - On Nov 26 a vision model labeled all 250 from the aerial photo and the lot outline, following the protocol (`~/musa-drive/validation/labels_claude/`). These are not hand labels. Against lot data 12, a 600 sq ft unit agrees on 84.2% of Pittsburgh and 84.7% of Philadelphia lots. `pipeline/validation/protocol_fit.py` scores the product with the protocol's own test (a box anywhere in the open yard): 86.5% at 600 sq ft. About 70% of the gaps are definitions.
  - Label them with `~/musa-drive/validation/PROTOCOL.md`: open `validation/<city>/label.html`, answer by key, press D to save a CSV into `validation/labels/`.
  - Then score with `$G -m pipeline.validation.score --city philadelphia` (and `pittsburgh`). Results go to `validation/results/<city>.md`.
  - The last scoring run read an older lot index. Score again once labels exist.
- **Detector labels are unchecked.** Training is finished. The best garage AP50 is 0.469 (run `long640`, classes set by the size rule), against a target of 0.50. Pittsburgh alone reaches 0.504. This is agreement with first-pass labels from footprints and OSM, not true accuracy (`~/musa-drive/models/yolo/runs/long640/eval_rule/eval_rule.json`). Detections are not in the lot records. See [MODEL_CARD_detector.md](MODEL_CARD_detector.md).
- **Land cover limits by city.** See [MODEL_CARD_landcover.md](MODEL_CARD_landcover.md).
  - Best test mIoU 0.7093 and building IoU 0.6554 (Nov 18), from an ensemble of DeepLabV3+, EfficientNet-B2 and a 512 px ResNet-34, picked on validation. Targets 0.72 and 0.65. Single models land near 0.70.
  - In Pittsburgh that ensemble scores 0.7147 against the 0.7136 needed to replace the lot model, so it passes. Since Nov 18 the Pittsburgh lots use it (tree share off by 8.1 points per lot against the 2019 raster, n=128).
  - Allentown, Chester and Montgomery: no labels, so their land cover is not validated. 36 Centre County lots have no cover. The lots added on Nov 27 and 28 have none yet.
  - Philadelphia: the model cannot read trees from the spring 2022 photos (tree IoU about 0.26), so the 2018 city raster is used.
  - Pittsburgh: the per-lot check against the 2019 raster covers only 128 lots.
  - A note in `pipeline/build_lots.py` (`COVER_NOTES`) says Pittsburgh building share reads about 9 points high. That figure is for the fine-tune. For the model the lots use, it is 7.32 (`processed/pittsburgh/cover_compare_r34_c5_s0.json`).
- **Lot-shape edge cases.** Look at the `qa/` contact sheet after every build.
  - Corner lots: the shorter street line becomes the front, and confidence drops to low (`pipeline/fit.py`, lot line code, and [METHODS.md](METHODS.md) section 1.1).
  - A front line that runs through the house: the contextual front setback is taken from the house (`house_front_setback` in `pipeline/build_lots.py`).
  - Building outlines wider than the lot: outlines and parcel lines come from different sources and years.
  - About one lot in ten has low lot line confidence (`stats.json` `edge_confidence`).
- **Town files with open readings.** As of Nov 29, 2026, 10 of the 225 rule files stay `drafted` (first readings), each with its open point in `towns_index.json` `status_note`; 215 are verified (14 drafted files were verified on Nov 29). 93 of the 223 town files have no ADU text, so their answer leans on the statewide baseline and the Municipalities Planning Code. Towns whose code is only a PDF or sits behind a login were skipped, for example Marple, Palmer, Muhlenberg, Pottstown, Upper Moreland, Derry, McKeesport, Hermitage, Chestnuthill, Cumru and Antrim (Franklin), which is behind a login. Each batch comment in `tools/town_targets.py` names the towns it skipped and why. Some 2026 ordinances could not be read. Whitpain and Patton adopted new ADU ordinances in autumn 2026 that are not yet in their online codes: since Nov 27 Whitpain is verified (read from the signed Ord. 4-269), and since Nov 29 Patton is verified too. Several verified files rest on codes with 2026 amendments that were not read, and each carries a caution (`provenance.code_caution`).
- **Rules held for the lot towns: none now.** Every hold set in `pipeline/rules.py` (`LOT_RECORD_TOWNS`, `DOUBT_HOLD_TOWNS`, `PASS12_HOLD_TOWNS` to `PASS29_HOLD_TOWNS`) is empty. Pass 12 to 17 since Nov 16: the lot records of the four town places carry the pass 13 to 17 wording and the pass 17 record keys (`max_share_by_type`, `approval_qualifier`), the Narberth tract (42091205600) was rebuilt (`python -m pipeline.build_lots run --place montgomery_county --tracts 42091205600 --force`, then `terrain`), which turned its 9 lots in 5A and 5B from not allowed to by right (qualified), and the 12 tracts holding the 13 lots with no zoning district were rebuilt the same way (lot data 9), which turned those lots from a variance to the path to ask, qualified. On Nov 26 the pass 18 to 29 sets (`PASS18_HOLD_TOWNS` to `PASS29_HOLD_TOWNS`) were emptied too, after all six lot places were rebuilt (lot data 11 and 12). The sets stay so a later rules pass can hold a sentence change back for the lot towns until their records are refreshed.
- **Undermined areas.** Pittsburgh's undermined-area overlay (UM-O) is in the lot data since Nov 26 (city layer PGHWebUndermined, flag at 25% of the lot inside; 32,865 lots). The layer is coarse, so the line is said as a condition to confirm with the city.
- **Heights.** Montgomery County house heights come from the DVRPC 2015 lidar landbase since Nov 26 (`match_dvrpc_heights` in `pipeline/places/montgomery_county.py`), and so do Chester, Bucks and Delaware. Houses built after 2015 have none, and a house under 10 ft reads "not checked". Erie, Dauphin, Lancaster, York, Cumberland, Northampton, Blair, Butler and the Allegheny suburbs have no heights. Montgomery, Chester, Dauphin, Lancaster, Bucks, Delaware, Butler and Allentown have no living area, so share-of-house caps are not checked there.
- **Lot data not published.** Since lot data 13 (Nov 28) the bundle is over the 1 GB Pages limit. Lot data 15 (Nov 30: 17 places, 1,405,132 lots, 2,214.2 MB) is built and published locally into three folders, one data repository each: `host_a` 807.6 MB (`backyard-homes-lots`), `host_b` 874.9 MB (`backyard-homes-lots-b`) and `host_c` 531.7 MB (`backyard-homes-lots-c`). None is pushed yet. `VITE_LOT_DATA_URLS` must name the ten places outside the first (the value is in docs/HOSTING.md). Deploy the app first, then push the data. Until it is published, the live site has no lot data and Ask cannot search addresses there.
- **Open items for the owner (Nov 30, 2026).**
  - Berks County: decide on the County of Berks data agreement (no passing on "in its original format", a required credit line). Until then `berks_county` stays out of `PLACE_BY_COUNTY` and out of the bundle; always set `LOT_PLACES` when publishing.
  - Westmoreland County (Hempfield and Murrysville, 23,007 lots, `westmoreland_county-20261129-82346f9091`): decide on its data terms. Its town layers copy the county tax parcels, and the county's own copies say only county staff may copy them. Until then it stays out of `PLACE_BY_COUNTY` and out of the bundle, like Berks. Its tax rates are not confirmed: Hempfield has only its municipal 6 mills, Murrysville none, and the county and school district rates are missing (`shared/lot_towns_info.json`). Its lots have no addresses.
  - County info entries for Blair (42013) and Butler (42019) are missing in `shared/lot_towns_info.json` `counties` (the county millage, common level ratio, offices and links). The town entries are there.
  - Separation: where a detached unit is allowed but the rule file gives no separation number, the drawn unit can touch the house (Harrisburg 7,096 lots, Bethlehem 6,573, Allentown 5,200, York city and county 4,528, Delaware County 2,150, Warminster 942, Lancaster city). Decide whether the 10 ft planning separation applies there.
  - Lower Providence (Montgomery): redo the rule file against the ordinance adopted Nov 5, 2026 (https://www.lowerprovidence.org/DocumentCenter/View/3444), then build its lots.
  - Towns left out of lot data 15, each with its reason in its place module and `stats.json`: towns with no public zoning map (eleven Allegheny suburbs among them, Harrison's layer needs a token; Logan in Blair), McCandless (Allegheny; the only map of its 2023 districts is a consultant's), towns whose map predates their code (Millcreek and Harborcreek in Erie, New Garden in Chester, Penn in York, Lower Providence in Montgomery), Cranberry's planned districts (not in its rule file), Adams' large lots (a conditional use), Greensburg and Penn (Westmoreland; county-only data and a vendor demo layer), and the towns whose rule files are still drafted (North Huntingdon, North Fayette, White Oak, Newtown in Delaware and the others in `towns_index.json`).
  - Delaware County: the assessor service needs a token. With it the lots would get addresses, unit counts and living area.
  - Code PDFs to download by hand (the hosts refuse automated reading, from `status_note` in `shared/rules/towns_index.json`), then give each file its second reading: North Fayette (Ord. No. 551 of 8-18-2026, the accessory use table) and East Norriton (the PDF attachments named in its note). The 14 files of the Nov 29 second reading (Abington, Towamencin, Lower Salford, New Hanover, Worcester, Warrington, Newtown in Bucks, Perkasie, Upper Uwchlan, Lansdowne, East Hempfield, Dover, Hampden, Patton) are verified now. White Oak's host still refuses automated reading (403): read it in a browser.
  - West Hempfield (Lancaster): 461 lots in RA fall back to a use variance, which could not be checked (eCode360 403). Confirm with the code.
  - Bills: the state session ends Nov 30, 2026, and a bill not enacted by then dies. After Nov 30 check HB 2186, SB 1346 and Bill 250042 again. If they died, decide what to do with the state reform scenario and the "would" texts (keep them as a record, drop them, or point them at a new bill).
  - Run the eval live once an `ANTHROPIC_API_KEY` is at hand (the 244-question set has only passed the dry run).
  - Hand labels: done Nov 28 for all 250 lots (one labeler). A second labeler on a subset would give inter-rater agreement. Why they disagree: `validation/results/diagnosis/diagnosis.md` (25 of 51 definitions, 4 data errors at 600 sq ft).
  - Sheds, pools and decks missing from the building data are the main real fit error. Running the structure detector on every lot and adding its finds as obstacles is the next model step.
  - Front fallback: a street centreline running into a lot leaves no street-facing line, and the front can land on the wrong end (42101-581315796). Treat a lot line the street crosses as facing it, then rebuild.
  - Land cover for the lots added on Nov 27, 28 and 29: run the model (`infer_lots`) and `build_lots cover` for the 11 new places and the new towns of the older county places (the towns of lot data 14 and 15 have an empty cover block).
  - More lot towns (after lot data 15): the Allegheny suburbs are a second place in the county since Nov 29 (`allegheny_county`, routed by tract in `COUNTY_SPLITS`, `app/src/lib/lot/countySplits.ts`), with 6 towns so far. More suburbs need a public zoning layer. New counties (Luzerne, Beaver, Washington, Lebanon, Franklin) need their own place modules. Repository C has about 470 MB to spare, A and B about 125 to 190 MB.
  - Town info for the 17 towns of lot data 14 and the 29 of lot data 15 has only the tax rates and the zoning code link: their offices, fee schedules and district names are not checked yet (`shared/lot_towns_info.json`). Some rates need a check: Bethel Park (a footnote on the county sheet), Hampden (its school district is not named on the sheet), Susquehanna and Carlisle (several levies given as one total).
  - Staging folders under `~/musa-drive/staging/` and the old builds in `~/musa-drive/backups/` (lot data 14 and earlier) can be deleted once lot data 15 is published and checked. Keep `staging/westmoreland` until its license is decided.
  - Data licences: check the licence notes in the README of each data folder (`host_a`, `host_b`, `host_c`) before pushing: Dauphin County's share-alike licence, Bucks "not for commercial use or resale", Cumberland "any resale prohibited" ([LICENSES.md](LICENSES.md)).
  - Second and third data repositories: create `backyard-homes-lots-b` and `backyard-homes-lots-c`, turn on Pages, push `host_b` and `host_c`, and set `VITE_LOT_DATA_URLS` in Vercel for their ten places (docs/HOSTING.md). Push `host_a` to `backyard-homes-lots` again: Chester County moved out of it. Deploy the app before pushing the data.
  - Credits on screen: the map shows only "© OpenStreetMap". Dauphin County's licence asks for attribution. Decide whether the app shows the county credits (LICENSES.md "What to credit on screen").
- **Statewide room is an extrapolation.**
  - The room model is trained on two cities.
  - 1,780 of the 2,932 modelled tracts are outside their range (`~/musa-drive/processed/5500/room_summary.json`).
  - The statewide range is wide: 1.49 to 3.55 million lots.
- **Licences marked unclear.** Several city and county layers state no licence, or none that covers republishing. The Chesapeake labels and the PEMA imagery also have open points. See [LICENSES.md](LICENSES.md) ("unclear, ask the provider").
- **Type-check errors.** `mypy pipeline` is clean (0 errors, mypy 2.4.1 pinned in `requirements-dev.txt`, checked 2026-11-12 in a clean Python 3.12 venv with only the CI packages and in the geospatial env). `MYPY_STRICT` is `"true"` in `.github/workflows/ci.yml`, so a new error fails CI. An older mypy (1.20.2 in the base conda env) can disagree, so use the pinned one.
