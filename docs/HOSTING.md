# Hosting the lot data

Testing mode reads per-tract lot files and parcel tiles that are too big for this repository. They are served from
other public GitHub repositories through GitHub Pages. Since Nov 30 (lot data 15) the lot data bundle is 2,214.2 MB, split over three repositories of 807.6 MB, 874.9 MB and 531.7 MB (see below). It costs nothing and needs no new account.

This page has the decision, the steps to publish, how to update the data, and how to roll back.

## What the app reads

Checked by running the production build and logging every request in Chromium (Nov 11, 2026). Under
`VITE_LOT_DATA_URL` (the "base") the app asks for:

| File | When | Size |
|---|---|---|
| `<place>/manifest.json` (each place) | First screen, for the "Lot data" line. Again by the loader on the first lot of a place | 30 KB, 80 KB and 11 KB (Pittsburgh, Philadelphia, Allentown) |
| `<place>/tiles/lots.pmtiles` (each place) | First screen: bytes 0 to 15 (is the file there), then 0 to 16383 (header). Then one range per map tile at zoom 14 and 15. The same outlines as `parcels.pmtiles` plus each lot's answer, for "Show testable lots" | 5.1 MB, 20.6 MB and 1.4 MB files, 3 KB to 290 KB per range |
| `<place>/tiles/parcels.pmtiles` (Pittsburgh, Philadelphia) | Only when `lots.pmtiles` is missing (an older bundle): then the app draws plain outlines and the switch has no colours. Allentown has none | 5.0 MB and 20.1 MB files |
| `<place>/tiles/overview.pmtiles` (each place) | Only after "Show testable lots" is turned on: bytes 0 to 15, the header, then one range per map tile at zoom 5 to 13 | 66 KB, 148 KB and 23 KB files, about 35 KB for the state map and under 10 KB for a city view |
| `<place>/detail/<GEOID>.json.gz` | The first lot of a tract (click, search or link). Later lots in the same tract need no request | up to 1.5 MB |
| `<place>/detail/<GEOID>.geom.json.gz` | With the head file, when the build split the tract (72 Pittsburgh, 50 Philadelphia, 26 Allentown, 11 Chester, 2 Centre and 23 Montgomery County tracts in the Nov 14 and Nov 15 builds) | up to 1.2 MB |
| `<place>/detail/<GEOID>.pN.json.gz` | When a head file names extra chunks in `more`. 137 chunk files in the Nov 14 and Nov 15 builds, most in the four town places | |
| `<place>/stats.json` | When a lot opens, for the city-wide story | 48 KB |
| `<place>/lot_tract.json` | Only when the Ask assistant opens a lot by id that is not in memory | 3.4 MB and 14 MB (gzipped on the fly to 0.3 MB and 1.3 MB) |
| `<place>/addresses/index.json.gz` (each place) | When the Ask assistant first searches an address (`find_lot`), then kept | 3 KB to 39 KB, 103 KB for all six places |
| `<place>/addresses/shards/<key>.json.gz` | One per street the address names (usually one) | up to 32 KB |

The address index (`addresses/`, 3.6 MB for all six places, see [DATA.md](DATA.md#address-index)) lets the assistant
find any address of a lot place, on the map or not: one lookup downloads the six index files once (103 KB) and one
shard (under 33 KB). `tools/publish_lots.sh` builds it when it is missing or older than `index.parquet` (set `PYTHON`
to a Python with pandas and pyarrow) and checks that it holds addresses only. Without it `find_lot` searches only
the lots on the map.

The app does not read `app/`, `index.parquet`, `lot_tract.parquet`, `parts/`, `qa/`, `progress.jsonl` or the
`*.before_2272.*` files. They stay on the drive.

<!-- source: file sizes under ~/musa-drive/host/, summed 2026-11-15 and 2026-11-18 -->

Nov 26 (lot data 12): the tract files are packed (format pack1, `tools/pack_lots.py`), and the bundle is 714.2 MB (Philadelphia 390.6, Pittsburgh 127.9, Montgomery County 62.6, Chester County 61.4, Centre County 21.2 MB, plus Allentown and the shared files), about 286 MB under the 1 GB Pages limit. A scenario, or a part of one, that is the same JSON text as an earlier scenario becomes `{"$same": "<scenario>"}`, and repeated `quality` values are stored once per file and become `{"$ref": i}`. Files are gzipped at level 9 with no timestamp. `tools/publish_lots.sh` unpacks every packed file and compares it with the record text before writing it; `tools/compare_bundles.ts` found the same answers on all 625,687 lots. The browser undoes the packing in `unpackRecords` (`app/src/lib/lot/load.ts`), and the manifest says `"pack": "pack1"`.

**Publish order with pack1: deploy the app first, then push the data.** An app built before Nov 26 cannot read packed files. The new app still reads unpacked files, so deploying it first is safe.

**Nov 30 (lot data 15): 17 places, three data repositories.** Lot data 15 added the Allegheny County suburbs, Blair County and Butler County, and ten county places grew. The bundle is 2,214.2 MB, published on Nov 30 into three folders. `~/musa-drive/host_a` (807.6 MB, for `backyard-homes-lots`): Philadelphia 390.6, Pittsburgh 127.9, Dauphin 90.3, Cumberland 72.2, Allentown 45.8, Centre 40.0 and Erie 36.4 MB, plus `zoning_text/` (4.4 MB). `~/musa-drive/host_b` (874.9 MB, for `backyard-homes-lots-b`): Montgomery 291.8, Delaware 173.8, Lancaster 155.1, York 143.2 and Northampton 111.1 MB. `~/musa-drive/host_c` (531.7 MB, for `backyard-homes-lots-c`): Bucks 188.8, Chester 170.2, the Allegheny suburbs 83.3, Butler 61.5 and Blair 28.0 MB. No file is over 50 MB. Chester and Bucks moved from repositories A and B to C to make room. Westmoreland County and Berks County are built but not in any folder (their data terms). All three were pushed on Nov 30 (B and A one commit per place: a push of a whole folder broke off with "unexpected disconnect while reading sideband packet"), with Pages on in each. `VITE_LOT_DATA_URLS` is set in Vercel to one pair for every place outside repository A:

```
montgomery_county=https://yezhanggg.github.io/backyard-homes-lots-b/lots/;delaware_county=https://yezhanggg.github.io/backyard-homes-lots-b/lots/;lancaster_county=https://yezhanggg.github.io/backyard-homes-lots-b/lots/;york_county=https://yezhanggg.github.io/backyard-homes-lots-b/lots/;northampton_county=https://yezhanggg.github.io/backyard-homes-lots-b/lots/;bucks_county=https://yezhanggg.github.io/backyard-homes-lots-c/lots/;chester_county=https://yezhanggg.github.io/backyard-homes-lots-c/lots/;allegheny_county=https://yezhanggg.github.io/backyard-homes-lots-c/lots/;blair_county=https://yezhanggg.github.io/backyard-homes-lots-c/lots/;butler_county=https://yezhanggg.github.io/backyard-homes-lots-c/lots/
```

To build the three folders again, name the places of each group: `LOT_PLACES="philadelphia pittsburgh dauphin_county cumberland_county allentown centre_county erie_county" LOT_HOST_DIR=~/musa-drive/host_a tools/publish_lots.sh`, then the five places of B into `host_b` and the five of C into `host_c`. Never leave `LOT_PLACES` out: Berks and Westmoreland have a `manifest.json` too.

**Nov 29 (lot data 14): Bucks, Chester and York grew (17 more towns).** Republished both folders with the same groups: `host_a` is 910.0 MB (Chester County 164.9 MB, up from 122.1) and `host_b` 932.0 MB (Bucks 160.8, up from 95.5, and York 128.2, up from 107.9). Both stay under 1 GB with about 70 to 90 MB to spare, so the next place to grow needs a third repository (`backyard-homes-lots-c`) and its pairs in `VITE_LOT_DATA_URLS`. To stay under 50 MB per file, the terrain tiles of Bucks and York now cover only tiles under lots (`--ring 0`, zoom 15) and Chester's go to zoom 14 (`--ring 0`).

**Nov 28 (lot data 13): the bundle is over 1 GB, so it is split over two data repos.** The Nov 28 build is 1,713.5 MB on disk in two folders. `~/musa-drive/host_a` (867.1 MB, for `backyard-homes-lots`): 862.8 MB of lots (Philadelphia 390.6, Pittsburgh 127.9, Chester County 122.1, Dauphin 75.1, Allentown 45.8, Cumberland 43.0, Erie 36.4 and Centre 21.9 MB) plus `zoning_text/` (4.4 MB, copied from the earlier bundle). `~/musa-drive/host_b` (846.4 MB, for a second repository such as `backyard-homes-lots-b`): Montgomery 234.4, Delaware 171.7, Lancaster 141.2, York 107.9, Bucks 95.5 and Northampton 95.4 MB. No file is over 50 MB: the terrain tiles cover only the ground near lots (`lot_tile_mask` in `tools/terrain_tiles.py`), up to zoom 16 in most places, zoom 15 in York, Delaware, Bucks, Chester and Lancaster (the last two only tiles under lots, `--ring 0`) and zoom 14 in Montgomery. With bundle B on its own repository, set `VITE_LOT_DATA_URLS` to `montgomery_county=<B>/lots/;delaware_county=<B>/lots/;lancaster_county=<B>/lots/;northampton_county=<B>/lots/;bucks_county=<B>/lots/;york_county=<B>/lots/`, where `<B>` is that repository's Pages address. Each GitHub Pages site holds up to 1 GB, so each repository takes a group of whole places that fits under it. Build each group into its own folder with `LOT_PLACES` and `LOT_HOST_DIR`, for example `LOT_PLACES="pittsburgh philadelphia allentown" LOT_HOST_DIR=~/musa-drive/host_a tools/publish_lots.sh`, then the next group with `LOT_HOST_DIR=~/musa-drive/host_b`, and so on. Always name the places: without `LOT_PLACES` the script takes every place with a `manifest.json`, and that includes Berks County, which is held back for its data license. Push each folder to its own public repository with Pages on (`backyard-homes-lots` for the first, then for example `backyard-homes-lots-b`, `backyard-homes-lots-c`).

In Vercel keep `VITE_LOT_DATA_URL` on the first repository. Add `VITE_LOT_DATA_URLS` with one `place=url` pair for every place outside the first repository, separated by `;`, for example `lancaster_county=https://<user>.github.io/backyard-homes-lots-b/lots/;erie_county=https://<user>.github.io/backyard-homes-lots-b/lots/;delaware_county=https://<user>.github.io/backyard-homes-lots-c/lots/`. A place not named reads from `VITE_LOT_DATA_URL`. The app reads it in `placeDataUrl` (`app/src/lib/lot/load.ts`), for the lot files, the tiles and the terrain. The zoning text still comes from the first repository (section "Zoning text for the assistant"). Redeploy the app after changing either variable. Moving a place to another repository needs only a new pair and a redeploy.

Nov 18: after the Montgomery County rebuild and the Pittsburgh land cover refresh the bundle is 999,918,964 bytes (999.9 MB, 1,738 files): Pittsburgh 188.2 MB, Montgomery County 107.8 MB. About 0.1 MB is left under the 1 GB Pages limit. Make room before the next lot data change.


The bundle is 187.1 MB for Pittsburgh (320 files), 447.6 MB for Philadelphia (969 files), 110.9 MB for Allentown
(146 files), 103.6 MB for Chester County (98 files), 29.7 MB for Centre County (44 files) and 101.7 MB for Montgomery
County (112 files): 985.2 MB in all with `zoning_text/` (4.4 MB). That includes 172.6 MB of terrain tiles (below).
Rebuilt early on Nov 15 with `tools/publish_lots.sh` (all six places, after the spot cover rebuild of the four town
places), without the sale and assessment facts. It is close to the 1 GB Pages limit: about 15 MB of room. It is not
published yet.
The spot cover rebuild added 8.9 MB (976.3 MB on the evening of Nov 14). The Nov 14 morning bundle was 951.9 MB, and
959.7 MB after the steep slope refresh. The Nov 13 bundle (three places)
was 718.3 MB. The Nov 12 bundle (two places, no terrain blocks) was 456.5 MB.

`<place>/tiles/terrain.pmtiles` holds ground heights for a 3D map: Terrarium PNG tiles (256 px, heights rounded to
0.1 m) from the USGS 3DEP 1 m DEM, made by `python tools/terrain_tiles.py --place <place>`. Since Nov 28 the tiles of
the 12 town places cover only the ground near their lots (`lot_tile_mask`: tiles under a lot and one ring around them,
`--ring 0` for tiles under lots only), and the tile cache is keyed by the tile range. Philadelphia and Pittsburgh keep
their Nov 15 files (zoom 10 to 15, not masked). Sizes in the Nov 28 bundle: Northampton 43.5,
York 42.4, Philadelphia 40.4, Chester County 38.3, Lancaster 37.5, Dauphin 35.4, Bucks 34.7, Delaware 33.9,
Montgomery 31.2, Pittsburgh 29.8, Cumberland 22.9, Centre 14.3, Allentown 13.8 and Erie 13.3 MB. Max zoom 16 in
Allentown, Centre, Erie, Dauphin, Cumberland and Northampton, 15 in York, Delaware and Bucks, 15 with `--ring 0` in
Chester and Lancaster, and 14 in Montgomery, so no file is over 50 MB (zoom 16 was 89 MB for Pittsburgh alone). The app reads them in its 3D views (the site view in 3D and the main map in 3D, `app/src/tool/terrain.ts`):
a MapLibre `raster-dem` source on `pmtiles://` with `encoding: 'terrarium'`, zoom range and bounds from the file
header, plus a faint hillshade from the same file. Top and 2D views stay flat. A place without the file (or a 404)
shows flat ground and no error.

The app's own small files come with the app, not from this bundle. One of them, `data/city_tracts.json` (592 KB,
114 KB gzipped, Nov 14), lists the 749 tracts of the first six lot places with their town. A searched address in Testing mode
finds its tract there, so the first lot opens without the 10 MB tract and town files. The file was not rebuilt for lot
data 13 (as of Nov 28), so in the eight places added on Nov 27 and 28 the app loads the tract and town files instead.

## Decision

GitHub Pages from a separate public repository. Fallback: jsDelivr in front of the same repository, split per city.

| Option | Limits (checked Nov 11, 2026) | PMTiles by range | CORS | `.json.gz` | Owner work | What can go wrong |
|---|---|---|---|---|---|---|
| **GitHub Pages, second repo** | Site up to 1 GB. Repo ideally under 1 GB. Soft 100 GB a month bandwidth. Soft 10 builds an hour. 10 minute deploy timeout. Files over 100 MiB blocked | Yes, 206 on GET | `Access-Control-Allow-Origin: *` on files. Not on 404 pages. OPTIONS gets 405, so only simple requests work (the app sends only those) | Sent as `application/gzip`, no `Content-Encoding`. The loader unzips it | Create repo, push, turn on Pages, set one env var | Over 100 GB a month GitHub may ask to move. Repo grows by the changed files on each update. 10 minute cache after an update |
| jsDelivr from the same repo | 150 MB per repo and 20 MB per file by default. Tags cached for a year, branches 12 h. Purge by request | Yes | `*` | Raw bytes | Same repo, plus a tag | 985 MB is over the 150 MB cap, so it needs one repo per city plus a split of Philadelphia, or a request to jsDelivr. Their rules say not a general file host |
| GitHub Releases assets | 2 GiB per file, 1000 files per release | Yes | None. The download redirects to `release-assets.githubusercontent.com` with no CORS header | | | The browser cannot fetch them from the app. Ruled out |
| Inside the Vercel deployment | Hobby: 100 GB a month transfer, 45 min build, no stated cap on build output. CLI upload 100 MB on Hobby (a June 2026 changelog says CLI limits were removed, unclear for Hobby) | Yes | Same origin | Can set headers in `vercel.json` | Files must be in the git repo or fetched at build time | 952 MB in the app's git history forever. iCloud syncs the repo folder. Every deploy uploads it again |
| Vercel Blob | Hobby: 1 GB storage, 10 GB a month transfer, 2,000 advanced operations | Yes | Configurable | Raw | Enable Blob in the Vercel project | 10 GB a month is about 7,000 first lot views. Access stops for the rest of the month when a limit is passed |
| Cloudflare R2 | 10 GB storage, free egress, 1 M writes and 10 M reads a month | Yes | Configurable | Raw | New Cloudflare account and billing setup | Needs a new account. Ruled out |

Why Pages:

- It is the only option with no new account, no size split and CORS on by default.
- Range requests work, so the parcel tiles load piece by piece (about 20 to 120 KB per map view).
- The first lot of a tract costs about 1 MB. At 100 GB a month that is about 100,000 first lot views.
- The data lives apart from the app. An app deploy does not upload the 1.7 GB of lot data, and the app repo stays small.

Fallback if Pages stops serving (bandwidth or policy): push the same bundle as two repos (one per city, Philadelphia
split in two) and use jsDelivr URLs pinned to a tag. Or enable Vercel Blob in the project. Only `VITE_LOT_DATA_URL`
changes. Since Nov 27 the app can also read each place from its own base URL (`VITE_LOT_DATA_URLS`, see above), so a split no longer needs one host.

Sources:

- GitHub Pages limits: https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
- Large files on GitHub: https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github
- `.nojekyll`: https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site
- jsDelivr limits and caching: https://github.com/jsdelivr/jsdelivr (README)
- GitHub Releases: https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases
- Vercel limits: https://vercel.com/docs/limits and https://vercel.com/docs/limits/fair-use-guidelines
- Vercel Blob: https://vercel.com/docs/vercel-blob/usage-and-pricing
- Cloudflare R2: https://developers.cloudflare.com/r2/pricing/
- Headers seen on github.io sites with curl (Nov 11, 2026): `206`, `access-control-allow-origin: *`,
  `cache-control: max-age=600`, `.gz` as `application/gzip` with no `content-encoding`, `.json` gzipped on the fly,
  404 and OPTIONS with no CORS header.

## Tested locally

A local server sent the same headers as GitHub Pages, from another origin than the app. The production build pointed
at it with `VITE_LOT_DATA_URL`. Chromium, cold cache, one lot per city.

| Flow | Lot data requests | Lot data bytes | Time to the lot result: no throttle, Fast 4G, Slow 4G |
|---|---|---|---|
| Pittsburgh, open by link (tract with split geometry) | 16 | 0.98 MB | 6.6 s, 7.0 s, 16.1 s |
| Pittsburgh, search "5704 Pocusset St" | 10 | 1.01 MB | 1.5 s, 11.9 s, 56.1 s |
| Pittsburgh, click the next parcel | 0 | 0 | under 0.1 s (tract in memory) |
| Philadelphia, open by link | 27 | 2.04 MB | 3.1 s, 5.2 s, 15.7 s |
| Philadelphia, search "1805 S 2nd St" | 8 | 1.26 MB | 1.6 s, 12.0 s, 60.7 s |
| Philadelphia, click the next parcel | 0 | 0 | under 0.1 s (tract in memory) |
| Wrong `VITE_LOT_DATA_URL` | manifests fail | | The panel says "The lot data could not be loaded. Check your connection and try again." in 5 s. No hang |

Fast 4G is 9 Mbit/s with 60 ms latency. Slow 4G is 1.6 Mbit/s with 150 ms. Most of the search time above was the
app's own tract and town files (about 10 MB, loaded on the first search) and the basemap, not the lot data. The tract
file itself took 0.5 to 1.6 s on Fast 4G and 3 to 11 s on Slow 4G.

Since Nov 12 a search in Testing mode no longer loads the tract and town files. It finds the tract in
`data/city_tracts.json` (78 KB gzipped) and opens the lot file of that tract. The 10 MB files load only when no lot
record contains the point (for the tract report, and in case the point sits in the tract next door), outside the lot
places, or in Projecting mode. Measured in the e2e test `address search in testing mode` (dev server, Chromium,
throttled to 1.6 Mbit/s and 150 ms after the page loads, Photon answered locally), from picking
"1818 E Moyamensing" to the verdict: 69.2 s the old way (3 area files), 20.2 s now (no area file).

The search also asks Photon's house layer (`layer=house`) in parallel when the text starts with a house number, and
lists a house with that number on that street first. Photon's house layer also returns houses that only look alike
(5459 Spring St for 5459 Beacon St), so a house on another street is dropped. With no matching house the list is the
usual one (streets and places), and the address match inside the tract still finds the lot by its address. A tract the manifest does not list now says "We have no lot data for this place yet."
instead of a network error, because Pages sends no CORS header on a 404.

## Zoning text for the assistant

`~/musa-drive/host/zoning_text/` (`manifest.json` and `text/<id>.json.gz`, 4.2 MB) is the assistant's public zoning
text (tier B, see [CORPUS.md](CORPUS.md)). It is published with the lot data by the same `rsync` in step 4. The app
reads it from `VITE_ZONING_TEXT_URL`, or, when that is not set, from the lot data URL with `lots/` replaced by
`zoning_text/` (`https://yezhanggg.github.io/backyard-homes-lots/zoning_text/`). No extra setting is needed. To
update: `python -m pipeline.corpus.tierb build`, then `python -m pipeline.corpus.tierb publish ~/musa-drive/host/zoning_text`.
The files hold ordinance text copied from town and county websites, never from commercial code hosts.

## Publish (owner, once)

You need: GitHub Desktop signed in as `yezhanggg`, the external drive plugged in, and about 30 minutes.

1. **Build the bundle.** In Terminal:
   ```bash
   cd ~/Documents/YZ-MUSA-FINAL
   tools/publish_lots.sh
   ```
   It takes every place folder of the build that has a `manifest.json` (15 since Nov 28, Berks County
   among them, which must not be published) and prints them on its first line. Since the bundle is over 1 GB, build
   one folder per data repository with `LOT_PLACES` and `LOT_HOST_DIR` (above). `LOT_PLACES="pittsburgh allentown" tools/publish_lots.sh` limits it
   to some places. It ends with `bundle ready in /Users/<you>/musa-drive/host (nothing uploaded)` and prints the
   size per city.
2. **Create the data repository.** In the browser, open https://github.com/new.
   - Repository name: `backyard-homes-lots`.
   - Public.
   - Leave "Add a README", ".gitignore" and "license" off. The bundle has its own README.
   - Click "Create repository".
3. **Clone it with GitHub Desktop.** File > Clone repository > GitHub.com tab > `yezhanggg/backyard-homes-lots`.
   Local path: `/Users/<you>/musa-drive/backyard-homes-lots` (on the external drive). Do not clone into Documents:
   iCloud would sync the bundle (about 870 MB per repository). Click "Clone".
4. **Copy the bundle in.** In Terminal (the copy includes the hidden `.nojekyll` and `.gitignore`):
   ```bash
   rsync -a --delete --exclude .git ~/musa-drive/host/ ~/musa-drive/backyard-homes-lots/
   ```
5. **Commit and push.** In GitHub Desktop the Changes tab lists about 1,700 files. Summary:
   `Lot data 2026-11-15`. Click "Commit to main", then "Push origin". The upload is the size of that folder (867.1 MB for `host_a`, 846.4 MB for `host_b` on Nov 28).
6. **Turn on Pages.** On github.com open the data repo > Settings > Pages. Source: "Deploy from a branch".
   Branch: `main`, folder `/ (root)`. Save. Wait until the page shows "Your site is live at
   https://yezhanggg.github.io/backyard-homes-lots/" (one to three minutes, see the Actions tab).
7. **Check one file.** Open
   https://yezhanggg.github.io/backyard-homes-lots/lots/pittsburgh/manifest.json in the browser. It shows JSON with
   the `data_version` of the Pittsburgh build you published (`pittsburgh-20261114-7ae3f25d22` for the Nov 15 bundle).
8. **Point the app at it.** On vercel.com open the app project > Settings > Environment Variables. Add:
   - Key `VITE_LOT_DATA_URL`, value `https://yezhanggg.github.io/backyard-homes-lots/lots/` (with the last
     slash). Environments: Production and Preview.
   - Key `ANTHROPIC_API_KEY`, your Anthropic key, Production and Preview, if it is not there yet. The Ask box needs it.
     It stays on the server and is never put in the bundle.
9. **Redeploy.** Vercel > Deployments > the latest production deployment > "..." menu > Redeploy. `VITE_` values are
   read at build time, so a redeploy is needed after any change to them.
10. **Check the site.** Open the tool, pick ADU Testing, and open
    `/#/?view=test&lot=42003-0086N00208000000&tract=42003141300`. The panel says a backyard cottage fits. Then
    `/#/?view=test&lot=42101-011000034&tract=42101002702` shows a Philadelphia rowhouse with no path today.

## Update the data later

1. Rebuild the lots on the drive (`pipeline/build_lots.py`). Each build writes a new `data_version` in `manifest.json`.
   Then rebuild the map tiles, one city at a time: `app/build_lot_tiles.py --place <place>` (writes
   `tiles/lots.pmtiles` and `tiles/overview.pmtiles`, needs tippecanoe), and for a new place the terrain tiles:
   `python tools/terrain_tiles.py --place <place>`.
2. Run `tools/publish_lots.sh`, then the `rsync` line from step 4.
3. In GitHub Desktop, commit with the data version in the summary (for example `Lot data pittsburgh-20261201-...`)
   and push. Pages updates in a few minutes. No Vercel redeploy is needed when the URL stays the same.

Cache: Pages sends `max-age=600`. For up to 10 minutes a browser can mix old and new files. The loader catches this:
a tract part from another build shows "The lot data is being updated. Reload the page in a minute." A tract older
than the manifest still loads (it is marked stale).

Size: each push adds only the files that changed, but a full rebuild changes most of them. The first push is
already close to 900 MB per repository, so the first full update after it passes the 1 GB that GitHub recommends. Then start fresh: delete the data repo (Settings > Danger
Zone), create it again with the same name, and publish once more. The URL stays the same.

## Roll back

- Data: in GitHub Desktop open History, right-click the last data commit, choose "Revert changes in commit", then
  "Push origin". Pages serves the old files within a few minutes, plus up to 10 minutes of browser cache.
- App: if the site breaks after the env var change, open Vercel > Deployments, pick the last good deployment and
  choose "Promote to Production" (or "Instant Rollback"). To go back to no lot data, delete `VITE_LOT_DATA_URL` and
  redeploy. Testing mode then says the lot data could not be loaded. Projecting mode does not use these files.

## Licences and privacy

- The data repo README repeats the licence notes from `docs/LICENSES.md`. Some city and county layers state no
  licence (Allegheny County on PASDA, City of Pittsburgh ArcGIS layers). The City of Philadelphia License allows free
  public use but does not say if copies may be republished. Publishing the derived files is a judgement call. Ask the
  providers if the tool goes beyond a class project.
- Microsoft building outlines and OpenStreetMap are ODbL. The derived records are shared under the ODbL with credit.
- No owner names or mailing addresses are in the files. Each record has the address, year built, living area,
  stories and ZIP code of the parcel, from public assessment records.
- No assessed values and no sale dates or prices. The lot build on the drive keeps `facts.assessed_value`,
  `facts.last_sale_date` and `facts.last_sale_price`, but nothing in the app or the assistant reads them, so
  `tools/publish_lots.sh` leaves them out of every published tract file (the drive files are not changed) and
  checks the bundle for them. The assistant's `get_lot_facts` answers "not in the public data" for them, from a
  published or a local record alike. `tests/test_publish_lots.py` runs the script on a small fake build.
- `tools/publish_lots.sh` removes the build machine's folder paths from `manifest.json` and from the PMTiles metadata.
- The tile files carry only lot ids, the tract, the housing form, today's largest cottage size and the packed answers
  (`id`, `tr`, `s`, `t`, `mf`, `mk`, `a`; the overview `a`, `n`, `d`). `tools/publish_lots.sh` stops if a tile file
  lists any other property.
- Not legal advice. Not a survey.
