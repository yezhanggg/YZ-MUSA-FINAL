# Licenses and terms

The terms for every data set, model and main library the product uses.

**This page is not legal advice.** It repeats what the providers state, as recorded at download, and flags where the terms are unclear. Before you publish data, sell a product or train a model on a source marked unclear, ask the provider.

The code in this repository is under the Apache License 2.0 (`LICENSE`). The detector folder `musa6950/yolo/` uses an AGPL-3.0 library and is kept apart (see below).

<!-- source: license text recorded in ~/musa-drive/raw/philadelphia/SOURCES.json, raw/pittsburgh/SOURCES.json and raw/landcover/<city>/SOURCES.json, musa6950/yolo/config.py PEMA_TERMS, musa6950/yolo/README.md, app/src/tool/aerial.ts -->

## How to read the tables

- **Attribution**: does the provider ask to be named.
- **Redistribute**: may we publish the raw data or a copy of it.
- **Commercial use**: may a paid product use it.
- "unclear, ask the provider" means the provider states no license, or states one that does not answer the question.

## Data: Philadelphia

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| City layers on OpenDataPhilly and the city ArcGIS services (parcels, OPA, footprints, zoning, overlays, council districts, wards, historic sites and districts, flood, steep slope, streets, permits) | City of Philadelphia License: the city keeps all rights, data provided as is, no warranty, free public use | Not stated. Naming the City of Philadelphia is good practice | unclear, ask the provider | unclear, ask the provider | "Free public use" is stated. Rights to republish copies or use in a paid product are not spelled out |
| City Imagery 2025, 3 inch | No license text in the service. City keeps all rights, as is | Not stated | No (not downloaded) | unclear, ask the provider | Recorded only. Not used by any model, because nothing is said about machine learning use |
| OPA owner and mailing fields | Not requested | | | | Never downloaded or stored |

## Data: Pittsburgh and Allegheny County

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Allegheny County layers via PASDA (city boundary, parcels, roof outlines, street centerlines) | No license stated. Use constraint: informational purposes only, shipped as is | Not stated. Naming Allegheny County and PASDA is good practice | unclear, ask the provider | unclear, ask the provider | "Informational purposes only" may limit use. Ask the county GIS office |
| City of Pittsburgh ArcGIS Online layers (zoning, overlays, historic districts, steep slope, landslide prone, council districts, neighborhoods, building heights) | No license stated. WPRDC lists "License not specified" | Not stated. Naming the City of Pittsburgh is good practice | unclear, ask the provider | unclear, ask the provider | |
| Allegheny County property assessments (WPRDC) | CC0 | Not required (courtesy credit to WPRDC and the Office of Property Assessments) | Yes | Yes | Owner and mailing columns are dropped at download |
| Allegheny County Imagery 2017, 3 inch | Access: call for details. Informational purposes only, as is. No open license stated | Not stated | No (not downloaded) | unclear, ask the provider | Recorded only. Not used |

## Data: county places (Chester, Centre, Montgomery)

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Chester County GIS layers on ArcGIS Online (parcels, compiled municipal zoning, road centerlines, municipal boundaries) | No license stated on the layers | Not stated. Naming Chester County GIS is good practice | unclear, ask the provider | unclear, ask the provider | Owner, sale and assessment fields of the parcel layer are never requested |
| DVRPC 2015 building footprints (served by Chester County) | No license stated on the layer | "Delaware Valley Regional Planning Commission (DVRPC)" (copyright text) | unclear, ask the provider | unclear, ask the provider | Heights estimated from lidar |
| Centre County GIS OpenData service (parcels, address points, unofficial combined zoning, Buildings_3D, road centerlines) | No license stated on the service | Not stated. Naming Centre County GIS is good practice | unclear, ask the provider | unclear, ask the provider | The zoning layer calls itself unofficial. Sale and assessed value fields of ParcelsPlus are never requested |
| Montgomery County GIS (parcels, Board of Assessment land table, municipal zoning, street centerlines) | The zoning item says "Montgomery County provides this data as a free and open resource". The other layers state no license | Not stated. Naming Montgomery County is good practice | Zoning yes as stated; the rest unclear, ask the provider | unclear, ask the provider | Owner, mailing, sale and assessed value fields of the land table are never requested |
| US Census 2020 ZIP Code Tabulation Areas (TIGERweb) | A US federal government work | Courtesy credit to the US Census Bureau | Yes | Yes | ZIP for rents where no property ZIP is published |

## Data: county places added Nov 27 and 28, 2026

<!-- source: the license fields recorded in ~/musa-drive/raw/<place>/SOURCES.json at download (Nov 27 and 28, 2026), as summarised for the lot data 13 docs pass -->

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Dauphin County GIS (parcels, buildings) | Dauphin County General Public License (share alike). Discrepancies are to be reported to the county within 10 days | Yes, as the license asks | Yes, under the same license | unclear, ask the provider | Zoning for Harrisburg, Lower Paxton and Swatara comes from each town's own layer |
| Bucks County GIS (parcels, compiled zoning) | "Not for commercial use or resale" | Not stated. Naming Bucks County is good practice | unclear, ask the provider | No | |
| Cumberland County GIS (parcels, town zoning layers) | "Any resale prohibited" | Not stated. Naming Cumberland County is good practice | unclear, ask the provider | No resale | The county says its zoning layers may not be the adopted map |
| York County Planning Commission (parcels, zoning, buildings) | For reference only, not a survey. No license stated | Not stated. Naming the York County Planning Commission is good practice | unclear, ask the provider | unclear, ask the provider | |
| Lancaster County GIS (parcels, compiled zoning) | No license stated. Disclaimer: "educational/demonstration purposes only" | Not stated. Naming Lancaster County GIS is good practice | unclear, ask the provider | unclear, ask the provider | The disclaimer may limit use. Ask the county |
| Northampton County parcels (via City of Bethlehem GIS), Bethlehem, Easton and LVPC zoning layers | No license stated | Not stated. Naming the county and the city is good practice | unclear, ask the provider | unclear, ask the provider | |
| Erie County GIS (parcels, assessor layer) and City of Erie zoning | No license stated | Not stated. Naming Erie County is good practice | unclear, ask the provider | unclear, ask the provider | |
| Delaware County GIS (parcels, compiled zoning) | No license stated. "General informational purposes" | Not stated. Naming Delaware County is good practice | unclear, ask the provider | unclear, ask the provider | No assessor data was used (the service needs a token) |
| County of Berks data (parcels, zoning, assessment) | Data agreement: the data may not be passed on "in its original format", and products must carry the line "Information is based on geospatial data from the County of Berks" | Yes, that line | Not in its original format | unclear, ask the provider | Built (Amity township) but held out of the app and the bundle until the owner decides |
| DVRPC data (2015 building footprints and lidar heights, Land Use 2023) | DVRPC data license | Yes, "Delaware Valley Regional Planning Commission (DVRPC)" | Under the DVRPC license | Under the DVRPC license | Heights in Montgomery, Chester, Bucks and Delaware. House type in Delaware from Land Use 2023 |
| Microsoft Global ML Building Footprints, OpenStreetMap alleys | ODbL | Yes, as in the open data table below | Yes, under ODbL | Yes | Outlines in every new place, alleys where the county has none |
| FEMA flood, Census tracts and ZIP areas, USGS 3DEP DEM | US federal government works (public domain) | Courtesy credit to FEMA, the Census Bureau and USGS | Yes | Yes | |

## Data: town details (Parcel tab)

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Tax rates, common level ratios, assessment rules, office names and phone numbers, and links from county, city, borough, township and state (STEB) websites (`shared/lot_towns_info.json`) | Public facts on government websites. No license text on most pages | Each value names its page and the date it was opened | Yes for the facts and links. No page text is copied beyond one-sentence notes | Yes for the facts | Rates change every year: recheck before each tax year. See docs/DATA.md "Town details for the Parcel tab" |

## Data: open and federal

| Data set | License or terms as recorded | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Microsoft Global ML Building Footprints | ODbL | Yes, "Microsoft" with the ODbL notice | Yes, under ODbL | Yes | A database made from it and shared must also be under ODbL (share alike). Applies to the Pittsburgh buildings table, which mixes county and Microsoft outlines |
| OpenStreetMap (Philadelphia service roads, pools for the detector) | ODbL 1.0 | Yes, "© OpenStreetMap contributors" | Yes, under ODbL | Yes | Share alike for derived databases. The Philadelphia alleys table uses it |
| PEMA Orthoimagery Cycle 2 and the 2021 to 2023 tile cache (via PASDA) | Access constraints: none. Use constraints: none. Acknowledgement of the source requested | Yes, "Pennsylvania Emergency Management Agency (PEMA), imagery hosted by PASDA" | Not stated. unclear, ask the provider | No constraint stated | Detector chips, hand-label sheets and the app's aerial layer. A liability disclaimer applies |
| Esri World Imagery | Esri terms of use | Yes, "Esri, Maxar, Earthstar Geographics" | No | Under Esri's terms | Only a fallback in the app when the PEMA tiles do not load |
| NAIP 2022 (via Microsoft Planetary Computer) | Public domain (USDA), as listed in the course data notes | Courtesy credit to USDA | Yes | Yes | Used for the land cover model |
| Chesapeake Bay Program land use and land cover, 2024 edition (USGS ScienceBase) | Listed as public (USGS) in the course data notes | unclear, ask the provider | unclear, ask the provider | unclear, ask the provider | Used as training labels |
| Philadelphia Land Cover 2018 (University of Vermont with the City of Philadelphia) | City of Philadelphia License as listed on OpenDataPhilly: public use, free | Not stated. Naming the city and the University of Vermont Spatial Analysis Lab is good practice | unclear, ask the provider | unclear, ask the provider | City label set, and the land cover of every Philadelphia lot record |
| High resolution land cover for Pittsburgh watersheds 2019 (University of Vermont, USDA Forest Service archive) | Use and access constraints: none | Yes, the archive asks for a citation | No constraint stated | No constraint stated | City label set and the check on Pittsburgh lot cover |
| FEMA National Flood Hazard Layer | Recorded as US federal government data (public domain) | Courtesy credit to FEMA | Yes | Yes | Pittsburgh flood flag. Philadelphia uses the city's copy of FEMA data under the city license |
| US Census TIGER 2020 tracts | No license recorded by the pipeline. A US federal government work | Courtesy credit to the US Census Bureau | Yes | Yes | |
| US Census ACS (rent fallback, not built yet) | No license recorded. A US federal government work | Courtesy credit to the US Census Bureau | Yes | Yes | |
| HUD Small Area Fair Market Rents | No license recorded by the pipeline. Published by HUD as an open feature service | Courtesy credit to HUD PD&R | unclear, ask the provider | unclear, ask the provider | Federal data, but the feature service states no terms |
| Freddie Mac PMMS history | No license recorded | Not recorded. Naming Freddie Mac is good practice | unclear, ask the provider | unclear, ask the provider | Only one number (the mortgage rate) is copied into the assumptions file |
| DoD UFS 3-701-01 Area Cost Factors 2026 | No license recorded. A US federal government work | Courtesy credit to DoD | Yes | Yes | Only the factors for the two cities and the reference are copied |
| Vendor cost pages (builders, lenders, insurers) cited in `shared/ASSUMPTIONS.md` | Website terms of each vendor | Cite the page | Do not copy the pages | Numbers are cited, not copied | Only single numbers are used, each with its link and date |

## Models

| Model | License | Attribution | Redistribute | Commercial use | Notes |
|---|---|---|---|---|---|
| Land cover U-Net weights (`models/<run>/best.pt`) | No license set for the weights files. The repo license covers the code | | unclear, owner to decide | unclear, ask the provider | Trained from an ImageNet pretrained ResNet-34 encoder. The terms of ImageNet pretrained weights are unclear, ask the provider. Training data terms above also apply |
| YOLO11 base weights (`yolo11n.pt`, `yolo11s.pt`) | AGPL-3.0 (Ultralytics) | Yes | Yes, under AGPL-3.0 | Under AGPL-3.0 terms, or a paid Ultralytics license | |
| Our detector weights (`models/yolo/runs/real/weights/best.pt`) | Treated as AGPL-3.0, because they are trained from AGPL weights with AGPL code | Yes | Under AGPL-3.0 only | Under AGPL-3.0 terms, or a paid Ultralytics license | Kept on the data drive, never in the repo |
| Detections (`processed/yolo/detections_<city>.parquet`) | Data output of the detector | | unclear, ask the provider | unclear, ask the provider | This is the only thing the product reads from the detector |

### The AGPL boundary

- Ultralytics YOLO is AGPL-3.0. It is used only inside `musa6950/yolo/`, with its own `requirements.txt`.
- Nothing outside that folder imports `ultralytics` or any module in it.
- The only thing that leaves the folder is data: `detections_<city>.parquet`.
- `detector.py` is the seam. Another detector under another license can replace YOLO without touching the product.
- The model steps run in a separate Python environment (`geoai`) from the rest of the pipeline (`geospatial`).

## Main libraries

<!-- source: package metadata read with importlib.metadata in /opt/anaconda3/envs/geospatial and /opt/anaconda3/envs/geoai, and package.json of each JS package in the main checkout's node_modules, on 2026-11-11 -->

### Python

| Library | Version seen | License | Used for |
|---|---|---|---|
| geopandas | 1.1.3 (geospatial), 0.13.2 (geoai) | BSD-3-Clause | Spatial tables |
| shapely | 2.1.2 | BSD-3-Clause | Geometry, fit engine |
| pandas | 3.0.5 | BSD-3-Clause | Tables |
| numpy | 2.5.2 | BSD-3-Clause, with parts under 0BSD, MIT, Zlib and CC0-1.0 | Arrays |
| pyarrow | 26.0.1 | Apache-2.0 | Parquet |
| pyogrio | 0.10.0 | MIT | GeoPackage reading and writing |
| pyproj | 3.7.2 | MIT | Coordinate transforms |
| requests | 2.34.2 | Apache-2.0 | Downloads |
| jsonschema | 4.26.0 | MIT | Rule file and lot record validation (optional) |
| matplotlib | 3.11.0 | Matplotlib license (PSF style) | QA contact sheets |
| pillow | 12.2.0 | MIT-CMU | Image chips |
| PyYAML | 6.0.3 | MIT | Detector config |
| rasterio | 1.4.4 (geoai) | BSD-3-Clause | Image reading for the land cover model |
| torch | 2.14.1 | Mixed Apache-2.0 and BSD terms, as listed in the package metadata | Model training |
| torchvision | 0.29.1 | BSD | Model training |
| segmentation_models_pytorch | 0.6.0 | MIT | U-Net with a ResNet-34 encoder |
| timm | 1.0.31 | Apache-2.0 | Encoder layers |
| ultralytics | 8.4.170 | AGPL-3.0 | Detector only, inside `musa6950/yolo/` |
| pytest | 9.2.0 | MIT | Tests |

### JavaScript

| Package | Version seen | License | Used for |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | Screens |
| maplibre-gl | 6.17.0 | BSD-3-Clause | Map |
| pmtiles | 4.5.0 | BSD-3-Clause | Parcel tiles |
| three, @types/three | 0.187.0 | MIT | The 3D cottage in the site view |
| @react-three/fiber | 9.8.2 | MIT | Full-screen 3D view (React renderer for three.js) |
| @react-three/drei | 10.7.9 | MIT | Full-screen 3D view (orbit controls, adaptive resolution) |
| @react-three/postprocessing, postprocessing | 3.2.2, 6.39.6 | MIT, Zlib | Full-screen 3D view (effects, tone mapping) |
| n8ao | 2.1.1 | ISC | Full-screen 3D view (ambient occlusion) |
| three-gpu-pathtracer, three-mesh-bvh | 0.0.28, 0.9.17 | MIT | Full-screen 3D view (Photoreal: light path traced in the browser) |
| zustand | 5.1.0 | MIT | App state |
| motion | 14.12.0 | MIT | Animation |
| lucide-react | 1.71.0 | ISC | Icons |
| clsx, tailwind-merge | 2.1.1, 3.7.0 | MIT | Class names |
| tailwindcss | 4.3.5 | MIT | Styles |
| vite | 8.3.7 | MIT | Build |
| vitest | 5.1.0 | MIT | Tests |
| typescript | 7.0.2 | Apache-2.0 | Types |
| @anthropic-ai/sdk | 1.8.0 | Apache-2.0 | The server function behind the Ask assistant |

## Code and designs adapted from other projects

| Project | License | What was used | Where |
|---|---|---|---|
| wy51ai/floorplan-3d (https://github.com/wy51ai/floorplan-3d) | MIT, Copyright (c) 2026 wuyi | Furniture proportions, silhouettes and plan-symbol ideas for the Design Studio catalog, rewritten in TypeScript (no file copied) | `app/src/tool/design/catalog/` |

## Services the app calls

| Service | Used for | Terms |
|---|---|---|
| Claude API (model `claude-haiku-5-5` by default) | The Ask assistant, through `api/agent.ts`. The key stays on the server | The API provider's commercial terms. Questions and tool results are sent to it |
| OpenFreeMap | Basemap tiles | Free, no key. Map data from OpenStreetMap (ODbL) |
| Photon (komoot) | Address search | Free, no key. OpenStreetMap data (ODbL) |

## What to credit on screen

When the product shows a map or a lot, the credits should name: the City of Philadelphia or the City of Pittsburgh and Allegheny County (for the place shown), "© OpenStreetMap contributors", Microsoft building footprints (ODbL) for Pittsburgh, PEMA via PASDA for the aerial photo and wherever detector results are shown, and Esri when its fallback imagery is on screen.

On the map itself the app shows one small line, "© OpenStreetMap", in the bottom right corner, linked to https://www.openstreetmap.org/copyright (the ODbL credit). There is no attribution button. The full list of credits for the app is here:

- Basemap tiles: OpenFreeMap (https://openfreemap.org), © OpenMapTiles (https://www.openmaptiles.org), map data from OpenStreetMap (https://www.openstreetmap.org/copyright), ODbL
- Map library: MapLibre GL JS (https://maplibre.org), BSD-3-Clause
- Address search: Photon by komoot (https://photon.komoot.io), OpenStreetMap data, ODbL
- Building outlines: Microsoft Global ML Building Footprints (https://github.com/microsoft/GlobalMLBuildingFootprints), ODbL
- Parcels: City of Philadelphia, Allegheny County, Chester County, Centre County, Montgomery County, Dauphin County, Erie County, Lancaster County, Cumberland County, Northampton County (via the City of Bethlehem), Bucks County, York County Planning Commission, Delaware County
- Aerial photo: Pennsylvania Emergency Management Agency (PEMA), imagery hosted by PASDA. Fallback: Esri, Maxar, Earthstar Geographics
- County, census tract and ZIP code outlines: U.S. Census Bureau, 2020 TIGER/Line and TIGERweb (2020 ZIP Code Tabulation Areas), public domain
