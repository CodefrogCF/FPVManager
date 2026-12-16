# Swiss geospatial provider configuration

## Transition status (2026-12-05)

SWISSGEO is a joint federal/cantonal viewer and data catalogue. Its [information portal](https://info.swissgeo.ch/en) announces the viewer launch on 17 November 2026. The [operating terms](https://info.swissgeo.ch/en/terms-of-use-and-operating-conditions) continue to refer to geo.admin.ch, geodienste.ch and geocat.ch, and to dataset-specific rights. The [catalogue and viewer](https://www.swissgeo.ch/) are discovery entry points, not drop-in replacements for terrain, WMTS, Identify or STAC URLs. No new runtime endpoint is assumed. The [STAC API documentation](https://docs.geo.admin.ch/download-data/stac-api/overview.html) describes v1 file-based discovery; retain v1 and its existing bounded GET workflows.

## Local registry and responsibilities

The versioned source of truth for shared configuration is `tool/data/swiss_geospatial_sources.json`. Service roots are distinct from dataset-specific paths. Run the generator after reviewing a configuration change:

```sh
python tool/data/generate_swiss_geospatial_sources.py --register-asset
python tool/data/generate_swiss_geospatial_sources.py --check
```

The first command regenerates the Dart constants/descriptor JSON and the immutable classic-script/CommonJS registry; it also idempotently registers the new native asset in `pubspec.yaml` without changing application version metadata. The second command is deterministic and CI-safe. No network connection is needed. Do not edit the generated files directly. The registry is bundled, not fetched at application startup. Its JavaScript module loads before renderer consumers and offline workers; its Dart constants are available before any network query.

| Service | Current use | Migration boundary |
| --- | --- | --- |
| data.geo.admin.ch STAC v1 | VHI, dated imagery, obstacles, mobile sites, MeteoSwiss, official offline raster assets | Collection and bounded item discovery |
| data.geo.admin.ch file downloads | Official UAS, station CSV, forecast/radar/pollen and verified preparation assets | Separate asset URL, integrity and format validation |
| api3.geo.admin.ch | Identify, SearchServer, layer metadata/legends; federal and cantonal thematic data | Service-specific query/response adapters |
| wms.geo.admin.ch | Thematic overlays and dated imagery | Rendering only |
| wmts.geo.admin.ch | Background imagery and drought warning | Rendering and existing permitted offline policies |
| 3d.geo.admin.ch | Terrain, buildings, vegetation, structures | Quantized mesh / 3D Tiles rendering |
| geodesy.geo.admin.ch | Explicit REFRAME transformations | Horizontal and vertical reference conversion |
| SWISSGEO / geocat.ch / geodienste.ch | Documented discovery entry points; no new production dependency | Future adapter only after published contract and dataset rights review |

The registry currently describes 47 datasets, including the cantonal themes already accessed via federal services. No direct cantonal geodienste.ch service is introduced. Dataset IDs, publisher/provider, endpoints, edition, horizontal and vertical reference, attribution, license reference, cache and redistribution restrictions and expected formats are represented. Unknown values stay null; `current` and service API versions are not survey acquisition dates. Some metadata links are documentation references rather than machine-readable endpoints. The inventory is a configuration aid, not a complete authoritative licence register. Specific existing source notices, feature-specific rights, coordinate transformations, checksums, source host allowlists, download limits and no-store policies remain authoritative. A descriptor does not authorize any new caching, downloading or redistribution. See [map sources and attribution](../user/map_sources_and_attribution.md).

## Discovery, pagination and compatibility

`StacDiscovery` in Dart supports configurable collection roots, GET collection/items URLs, bbox, datetime, bounded page size and MIME/CRS filtering. The native official raster planner uses the shared URI and continuation adapter. Existing dated imagery and drought metadata queries keep their intentionally bounded first-page budgets and explicitly report incomplete results; they are not silently expanded into full national searches. The browser offline preparation engine retains its existing larger explicit preparation budgets, source identity, edition selection and GeoTIFF constraints. Both native and browser continuation handlers require the original HTTPS origin and collection path, reject foreign or ambiguous continuation links, POST bodies and supplied headers, and preserve initial scope when a cursor omits the original filters. Unexpected changes fail closed. Cycle and page/item budgets remain in the caller. Asset filtering is not authorization to download an asset.

The existing provider transport, refresh/cache states, consent prompts and offline cache-only methods remain unchanged. No automatic alternate endpoint is selected after a failure. A renderer outage must not enable speculative network access in a cache-only workflow or alter authoritative RF, physics or collision calculations. Existing providers continue to enforce their own data-specific validity requirements.

## Optional metadata-only compatibility checks

A separate Python standard-library developer tool can print the local inventory without network traffic:

```sh
python tool/data/check_swiss_geospatial_providers.py
```

Explicitly opt in to online metadata checks for up to three selected datasets:

```sh
python tool/data/check_swiss_geospatial_providers.py --live --dataset forestVhi --dataset vegetationVhi
python tool/data/check_swiss_geospatial_providers.py --live --dataset sentinel --items --bbox 8.1 47.3 8.3 47.5 --datetime 2026-11-01T00:00:00Z/.. --media-type image/tiff
python tool/data/check_swiss_geospatial_providers.py --live --dataset terrain --service terrain --report provider-report.json
python tool/data/check_swiss_geospatial_providers.py --read-report provider-report.json
```

Supported probes are STAC collection identity/version, optional paginated STAC item discovery, WMS capabilities layer identity, quantized mesh layer manifest and 3D Tiles root manifest. Other services are explicitly unsupported by this tool. A probe does not fetch asset bodies, render tiles or validate physical terrain. It does not establish a permission to cache, offline coverage, legend/class semantics or data freshness. Per-response limit: 2 MiB for JSON and other metadata, 32 MiB only for explicit WMS GetCapabilities (reuse the same successful document for consecutive layers on the same endpoint), socket timeout 12 seconds, one retry on HTTP 429/502/503/504 with at most 3 seconds of advertised Retry-After; redirects are not followed. Item discovery is limited to three pages and 100 items per dataset, with 32 requested items/page. Report states are `compatible`, `incomplete`, `unavailable` and `unsupported`; reading a local report adds cache and stale flags (24 hours). A successful metadata probe is not a continuous service-availability or compatibility guarantee. The tool is not invoked by the app, renderer, simulation, startup or CI. Run a probe only when network access and the service terms permit it. Live service tests are separate from deterministic fixture tests.

## Reproducible migration procedure

1. Read official end-of-life and release announcements; confirm the supported successor, actual service role and effective date. Do not replace a rendering service with a catalogue URL.
2. Check the successor metadata, schemas, API version, layer/collection identities, dimensions, CRS/vertical reference, source edition, timestamps, coverage, asset formats, attribution, licensing and storage/redistribution restrictions. Leave unknown properties explicit. Use the existing official provider until the replacement is documented and validated.
3. Add or modify the registry descriptor and regenerate both runtime representations. For service changes, review all endpoint consumers, path and host allowlists, continuation validation and compatibility fixtures; a root change alone is not sufficient for incompatible protocols.
4. Preserve stable internal preference IDs, namespace incompatible caches by source generation and keep offline reads strictly network-free. Do not reuse old observations as new-generation metadata. If format or coordinate reference changes, implement a separate validated adapter instead of modifying unrelated rendering or physics code.
5. Add synthetic/recorded fixtures for correct and invalid responses, bounded retries, pagination, outages and unchanged offline policy. Check source registry generation, run the normal CI suites and separately run opt-in live probes and actual application validation. Roll back if imagery, metadata or simulation behavior regresses.

Deterministic tests do not require SWISSGEO or GeoAdmin availability. Real-service and device validation remains a separate acceptance step.

### VHI shared STAC collection

Live checks on 2026-12-05 established that the forest and all-vegetation
WMS layers share `ch.swisstopo.swisseo_vhi_v200` as their STAC collection;
requesting the vegetation WMS identifier as a collection returned HTTP 404.
The registry separates the product identifier, `stacCollectionId` and
`stacAssetPattern`. The product raster keys end in `forest-10m.tif` or
`vegetation-10m.tif` for the current SATROMO output, and `forest-30m.tif`
or `vegetation-30m.tif` for historical monthly items observed in the live
response. Only matching TIFF asset metadata qualifies the product; warning
region tables, thumbnails and the other product do not qualify. No asset
bodies are downloaded. A collection-only probe does not validate assets.
Use `--items --media-type image/tiff --datetime <start>/<end>` for
product-specific validation. A bounded incomplete page is not proof of
complete coverage or of the newest observation.

The original WMS checks exceeded the 2 MiB response limit; this was not
evidence of unavailable layers. The larger WMS-only limit still rejects
oversized, invalid and untrusted XML documents. No runtime raster or
metadata download limits are increased. See the
[WMS documentation](https://docs.geo.admin.ch/visualize-data/wms.html) and
[SATROMO v2 product contract](https://github.com/swisstopo/topo-satromo-v2#products).

### Experimental Swiss live terrain datum normalization

Five developer-controlled samples (Lenzburg, Birrfeld, Gotthardpass,
Grimselpass and Foroglio, 2026-12-05) agreed with the official point-height
service interpreted as LN02 within 0.5 m, but differed from transformed
ellipsoidal heights by roughly 48–52 m. This is empirical evidence for the
sampled live provider, not a published provider-wide vertical CRS contract.

Use a separate test build with
`--dart-define=FPV_SWISS_LN02_TERRAIN_TEST=true` to exercise the live official
Swiss quantized-mesh adapter. The existing bundled CHGeo2004/HTRANS grid
(CC0, see the adjacent asset NOTICE) is loaded once per provider connection
from the local app assets, without per-point network queries. For the pinned
Cesium 1.145 decoded mesh layout, fully grid-covered tiles are reconstructed
with bilinearly corrected vertex heights, updated bounds and horizon data,
and preserved indices, masks, skirts and encoded source normals. All normal
consumers of the corrected terrain data see that same mesh. The raw tile
cache is not rewritten. Prepared offline packages already use ellipsoidal
heights; custom providers and the separate BKG provider are excluded.

This is a diagnostic build, not a production datum migration. Coarse or
border tiles lacking full valid grid coverage remain visible as raw context;
their direct interpolation reports unavailable in the test adapter. This
can cause transitions between raw and corrected rendering/upsampling, and
does not certify the datum of the visible mesh or of foreign territory.
No grid extrapolation is performed. The map point readout explicitly marks
the experiment and is not accepted as a qualified picked ellipsoid height.
The existing standard building tiles, Rüdersdorf, imported survey packages,
and RF proxy coordinates are not moved. Do not change the survey anchor to
compensate for legacy terrain. Disable streamed standard buildings for the
first survey-scene comparison. Check fully loaded terrain at all five
control locations, tile edges, visual/queried height agreement, and the
Lenzburg package before any flight/AGL/collision/RF acceptance or benchmarks.
Experimental terrain statistics are included in renderer resource diagnostics.
Rebuild without the define to restore the legacy provider. Production
activation requires validating the streamed building datum, border and LOD
transitions, renderer mesh/physics/RF consumers and device costs.

### Central vertical reference foundation (0.21.10)

The canonical target is WGS84 ellipsoidal metres and ECEF/ENU for spatial
operations. The browser service `web/core/vertical_reference.js` defines
explicit source/target transforms, the Swiss grid model and a provider
reference inventory. The core Dart Swiss grid and Python offline grid use
the same binary format and recorded control fixtures. No model is inferred
from the name of a service or a visual mismatch. A conversion between
identical known references is an identity; an unknown or unsupported
conversion, missing model, or missing grid coverage is not a zero offset.
All four interpolation nodes must be valid.

| Provider or consumer | Source reference / qualification | Migration state |
| --- | --- | --- |
| Swiss live terrain | LN02 locally observed, nationwide unverified | Experimental tile adapter uses shared model; raw context is unqualified |
| swissALTI3D raster / prepared terrain | LN02 / ellipsoid after offline conversion | Browser and Python grid shared within each runtime |
| Swiss streamed buildings, vegetation, structures | Unverified | Diagnostic labels; geometry unchanged |
| Swiss building download | LV95/LN02 for qualified asset variants | Existing PROJ compound recipe and independent checkpoints retained |
| Swiss obstacle absolute heights | LN02 | Core Dart grid, compatibility wrapper |
| BKG terrain | DHHN2016 locally observed | Existing bounded RF experiment, explicit transform; native rendering unchanged |
| BKG streamed buildings | Unverified | Geometry unchanged |
| Imported survey / regional scenery | Canonical anchor only if qualified; local ENU | Existing anchor and overrides unchanged |
| Legacy scenery / custom terrain | Placement-specific or unverified | No inferred shift |
| Tunnel, bridge and other synthetic geometry | Terrain-relative or explicitly documented source | Existing placement unchanged |
| Imagery | No vertical height | No vertical transformation |

The official [3D Tiles service documentation](https://docs.geo.admin.ch/visualize-data/3d-tiles.html)
identifies the stream URLs; the [building download product](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta)
does not by itself establish the datum of streamed tile vertices. Compare
source ground/roof control heights, decoded tile transforms and rendered
positions across independent sites before applying a stream correction.

Remaining qualification: nationwide live terrain and all stream datums;
LOD/border transitions; LHN95, EGM96, EGM2008 and full DHHN2016 conversion
models; online REFRAME and compound PROJ integration; survey placement,
physics and RF provider transition acceptance; device benchmarks. The
experimental terrain flag remains. There is no new production activation
and no broad claim of surveying accuracy.

Run `node --test test/js/vertical_reference.test.cjs` and
`python -m unittest discover -s test/tool -p "test_vertical_reference.py"`
with the existing terrain/offline regression suites. Dart uses
`test/core/geo/vertical_reference_service_test.dart`.


### Streamed geometry qualification (0.21.11)

The scene performance snapshot includes `streamedVerticalObservations` and
`bkgStreamedVerticalObservation`: ECEF sphere centres/radii, root and model
matrices, visibility, and explicitly unverified reference state. Bounding
volumes are not actual roof/ground control surfaces. Nothing is shifted.

To derive roof control candidates locally, use the reviewed building-only
acquisition report from the existing Swiss regional reference workflow (not
an orthophoto acquisition). The command requires the already installed pinned
PROJ grid and does not download data. Each control is on an upper planar
source face, not an assumed bbox height, and carries its source UUID and LN02
and transformed ellipsoid height. The output is candidate evidence, not a
survey certification.

```powershell
python tool/scenery/conversion/qualify_swiss_reference.py BUILDING-ACQUIRED.json UNUSED-RECIPE.json --inspect-only --stream-controls --report STREAM-CONTROLS.json
```

In the idle globe browser/WebView developer console, with the relevant tile
resident, pass each control from `streamControls` to the explicit diagnostic:

```javascript
const result = FPVManager.probeStreamedVerticalSurface('buildings', control);
const evidence = {...control, ...result};
```

Use `vegetation`, `structures`, or `bkgBuildings` for independently identified
controls of those providers. The probe temporarily hides terrain, excludes
other primitives and checks exact tileset ownership and normalized UUID identity (and EGID when available).
It restores terrain visibility even on failure. It does not load additional
source data. Unavailable, occluded or mismatched features are not observations;
if UUID is not exposed by the stream, independently verify a shared feature
identifier before using a different property. Confirm the source and stream
editions describe the same geometry. Repeat at geographically separated sites,
and at relevant LODs. Do not qualify a provider using only one small area.

To compare a set of 3–64 same-provider observations against the existing Swiss
LN02 model from a repository-root Node console:

```javascript
const fs = require('node:fs');
const V = require('./web/core/vertical_reference.js');
const b = fs.readFileSync('assets/geo/chgeo2004_ln02.bin');
const grid = V.swissHeightGrid(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
const observations = JSON.parse(fs.readFileSync('STREAM-OBSERVATIONS.json','utf8'))
  .filter(row => row.status === 'observed');
console.log(JSON.stringify(V.compareStreamedControls(observations,grid),null,2));
```

The JSON file must contain an array of the merged `evidence` objects from the
probe. Identity/correction candidates require independent review and adequate
spatial/LOD coverage; no production correction is enabled. BKG requires its
own qualified datum model, not the Swiss grid. Culling, LOD, RF and collision
acceptance must precede production changes to the tileset geometry.

Automatic synthetic tunnel aperture cuts and orange endpoint markers are
suppressed only where all six axial opening probes hit near-vertical surfaces
in the same ready, opaque building replacement and its loaded collider. A
free probe, missing geometry, manual tunnel model, disabled scenery or editing
state never supplies conflict evidence. Cache invalidation follows the scenery
replacement revision. A blocked entrance alone leaves the tube and physical model intact. In 0.21.12,
short automatic segments (1–40 m) are additionally tested at 3–10 separate
stations with six axial wall probes each. All probes must match the same active,
collision-ready building replacement. A segment mask removes both drawn lining
and synthetic collision geometry and invalidates passage/floor exceptions;
interior clipping is conservatively disabled for partially masked models. The
mask and primitive are restored together on replacement changes. An entirely
contained tube without wall intersections, sparse probes, or unknown geometry
may remain unresolved. This is not a general solid-geometry Boolean operation.

### Lenzburg opt-in streamed building experiment (0.21.12)

The fixture `test/fixtures/lenzburg_stream_observations.json` contains 64 source
controls (59 observed, five unmatched). Observed heights are approximately
0.20 m above LN02 and 47.66 m below the expected ellipsoid heights. The measured
residual is retained, not subtracted as an empirical offset. This evidence is
local to the surveyed Lenzburg area, not a national datum certification.

Start a developer build with both flags:

```powershell
flutter run -d chrome --release --dart-define=FPV_SWISS_LN02_TERRAIN_TEST=true --dart-define=FPV_SWISS_LN02_BUILDINGS_TEST=true
```

The building experiment is restricted to the official Swiss building URL,
Cesium 1.145.0, fully covered small explicit region-based content tiles within
8.168–8.192 E / 47.379–47.396 N. The pinned LN02 grid supplies a location-
dependent local-up ECEF translation, with bounded variation and tile diameter.
Conservative parent/content bounds account for moved geometry before loading.
Unsupported headers and tiles outside the scope retain original geometry;
there can be mixed corrected and uncorrected content. This is a header-level
approximation, not a per-vertex transformation. Production RF, collision, LOD
and real-device acceptance remain open; do not treat this as flight-certified.
Do not enable this with uncorrected terrain.

Inspect `FPVManager.streamedVerticalObservation('buildings')` in the globe
iframe console, particularly `experiment.corrected`, `skipped`, `unsupported`
and `sourceVersions`. A nonzero corrected count refers to processed headers,
not necessarily rendered geometry. Re-run surface probes with source controls,
compare to ellipsoid references and verify visual/collision/RF paths. Missing
evidence, unsupported header formats, or zero corrected tiles require further
investigation. Turn both flags off for original behavior. Vegetation,
infrastructure and BKG remain independently unqualified.

### SWISSIMAGE online fallback

The official XYZ URL remains primary. HTTP 400 or opaque image-load failures
can retry once using the official WMS, keeping the same dataset and credit.
After three consecutive eligible failures WMS is used for 60 seconds before
retrying XYZ. Levels 0 and 1 route directly to WMS. The official EPSG:3857
WMTS capabilities are retrieved asynchronously with a bounded response and timeout,
cached across provider creation, and used to avoid unsupported matrix levels,
formats and tile ranges when the metadata is available. Custom and offline
providers are unaffected. `FPVManager.imageryProviderObservation()` reports the
active base provider fallback counters and metadata status. Known non-400 HTTP errors, explicit cancellation and offline
requests are not retried through WMS. Live browser verification remains open;
the fallback does not establish the cause of the original HTTP 400.

### Extended local qualification (0.21.13)

`FPV_SWISS_VERTICAL_REFERENCE_TEST=true` activates the Swiss terrain and building experiments (and, since 0.21.14, vegetation). The geographic qualification boundary is unchanged. The corrected Lenzburg live evidence contains 64 controls, 59 matching UUID/EGID observations and five identity mismatches; the mean residual is approximately +0.2002 m. No extra 20 cm offset is applied.

Use `await FPVManager.observeStreamedVerticalSurface('vegetation', {longitude, latitude}, {mostDetailed:true})` in the idle Globe iframe console to inspect a point at the centre of a visible tree crown (use imagery for placement). `structures` and `buildings` can also be sampled. With no independent identity supplied, results are `unverified-observation`; with a matching control they are `observed`. The returned rendered height and terrain height are evidence only, not datum certification. A large tileset bounding sphere centre is not a terrain or tree measurement. Compare multiple same-feature points with independently qualified source data before enabling additional transforms. Sequentially await probes; globe visibility is restored on completion and failures. `FPVManager.sceneryReplacementObservation()` reports current hidden-feature counts, scenery readiness and tunnel conflicts. Actual RF/collision, device and multi-region acceptance remain required.


### Local vegetation vertical reference test (0.21.14)

The combined `FPV_SWISS_VERTICAL_REFERENCE_TEST=true` now also enables the
Lenzburg vegetation hypothesis; `FPV_SWISS_LN02_VEGETATION_TEST=true` can be used
with the terrain test independently. The official vegetation loader preserves
its source-index URI repair and instanced model replacement. Supported local
region-bounded i3dm/b3dm/cmpt/glb content is translated before Cesium constructs
its tiles, using the same coverage and correction bounds as the building
experiment. Unsupported or foreign content is left unchanged. This is not a
production-wide vegetation datum declaration.

A live Lenzburg tree probe at 8.179697 E, 47.386524 N reported 413.989198 m
rendered ellipsoidal surface and 455.034902 m corrected terrain, with properties
`Height=407.08`, `Name=Tree`. The local LN02 hypothesis predicts a tree surface
about 6.82 m above terrain after correction. The meaning of the Height attribute
is not independently verified. Repeat the same point with both terrain and
vegetation experiments active and collect `streamedVerticalObservation('vegetation')`
and `observeStreamedVerticalSurface('vegetation', ...)` outputs. Independently
probe trees in forest stands and verify ground contacts, LOD and instanced
rendering. A successful tree-height hypothesis does not qualify all forest
geometry. The structures provider remains unqualified. Live device, RF and
collision acceptance remain required.

### Extended provider evidence (0.21.15)

The same Lenzburg tree was remeasured with the experimental correction enabled:
461.843025 m surface, 455.035529 m terrain, 6.807496 m above terrain.
The measured shift is 47.853827 m. The single-tree before/after measurement
is retained as a regression fixture; the provider is still not nationally
qualified. The reported visual acceptance of the tree and suppression of
redundant building passages is local, not a test of all forest geometry.

Use `await FPVManager.observeStreamedVerticalBatch('vegetation', controls,
{mostDetailed:true})` to sample 1–64 distinct geographic coordinates
sequentially. Supply longitude/latitude in degrees; optional independently
known featureProperty/featureId/egid are checked by the probe. Save the entire
report, including failed observations and reference metadata. Use the same
points with the individual vegetation experiment disabled and enabled while
retaining the same terrain reference. For bridges use `structures` with points
on verified bridge decks; distinguish decks and piers. Record the service
version and independent source reference. Do not infer a datum from canopy
height or visually plausible alignment alone. For Birrfeld, Bern, Zürich,
Gotthard and Foroglio obtain independently reviewed source controls first;
these are candidate regions, not new enabled correction areas.

The CPU-only benchmark can be run with
`node tool/benchmarks/benchmark_vertical_reference.cjs`. It exercises grid
interpolation and local synthetic tile-header processing, not browser FPS,
actual source tiles, physical collision or RF accuracy. Production and device
acceptance remains open, including provider transitions and LOD changes.

### Nationwide qualification (0.21.16, opt-in only)

The existing local developer flag retains its original Lenzburg scope. A separate
`FPV_SWISS_NATIONWIDE_DATUM_TEST=true` Dart define enables the existing terrain
correction and extends supported building and vegetation header translations to
covered cells of the Swiss grid. Infrastructure requires the additional
`FPV_SWISS_LN02_STRUCTURES_TEST=true` define; it is an unverified hypothesis,
not a production correction. Do not use either nationwide experiment in a public
release. Unsupported and oversized tiles may still render uncorrected. Inspect
`streamedVerticalObservation` for per-provider scope, source versions and skip
reasons. The grid bounding rectangle is not a national boundary or a datum claim.
No provider defaults or persisted user heights have changed.

Qualification procedure:

1. List the twelve proposed regions with `python tool/data/qualify_swiss_providers.py regions`. Generate bounded building metadata discovery plans with `python tool/data/qualify_swiss_providers.py plan --directory qualification`. The suggested areas may need relocation if no suitable feature exists.
2. From the scenery environment, run `python tool/data/qualify_swiss_providers.py grid --output qualification/grid.json` to compare actual terrain-relative LV95/LN02 reference heights against REFRAME (see the newer profiles below). These are transformation controls, not terrain surveys. Network access is explicit. Preserve the response evidence.
3. Acquire and review a suitable official building asset using the existing regional discovery/acquisition workflow. Generate its controls with `tool/scenery/conversion/qualify_swiss_reference.py` and `--inspect-only --stream-controls --report`. Repeat per region; no unreviewed bulk download is enabled. For vegetation/forest and structures, use independently reviewed surface points and matching feature identities where available. LiDAR canopy heights alone do not certify a generated tree's exact shape or footpoint.
4. In an idle Globe iframe, load controls (maximum 64, use the report's `streamControls` array) and use `await FPVManager.observeStreamedVerticalBatch('buildings', controls, {mostDetailed:true})`. Save complete JSON as `before.json` from a build **without** any datum flags. Repeat with the nationwide flag and save `after.json`. Keep the same official service edition and disable replacement scenery for the measurements. Use `vegetation` for both forest and isolated trees, and `structures` for infrastructure. Terrain-only sampling is available through `FPVManager.observeTerrainVerticalBatch(controls)`; it is separate from the geometry comparator and remains unverified.
5. Run `python tool/data/qualify_swiss_providers.py compare --region lenzburg --provider buildings --controls controls.json --before before.json --after after.json --source-version REVIEWED_EDITION --output qualification/lenzburg-buildings.json` (substitute actual version). Reports preserve missing/unmatched observations, hashes and P95 errors. An observed shift without independent matching feature IDs is shift-only. Candidate thresholds are not a production approval. Older Lenzburg raw fixtures lack actual feature properties, so the strict comparator intentionally treats them as shift-only.
6. Review results and source versions, inspect missed tiles, validate forest separately, and verify terrain surfaces against independent raster controls. Run real device, border, offline, RF, collision and route migration checks before removing experimental flags. There is no automatic promotion from a report to production.

The regional bounds and test thresholds are engineering choices. Large or
unsupported headers need a separate geometry strategy before production; no
fallback is silently declared canonical. Incremental RF traversal and migration
of persisted routes are not part of this experimental change.

### Surface and precision qualification (0.21.17)

The bundled CHGeo2004/HTRANS grid is a surface approximation, not a height-independent exact transformation. The four-site REFRAME sweep is retained in the test fixtures. It shows height-dependent residuals; it is not used to fit regional correction coefficients. Surface conversion is still offline and unchanged in runtime. Full-height precision point conversion is explicit and uses two REFRAME operations at the supplied LN02 height; failure never falls back to the approximate grid. The official DLL/JAR is available under BSD-3-Clause from [swisstopo](https://www.swisstopo.admin.ch/en/geodetic-software-resources-dll-jar). No native library is bundled or qualified yet.

From the scenery virtual environment:

```powershell
python tool/data/qualify_swiss_providers.py grid --profile surface --output qualification/grid-surface.json --terrain-controls qualification/terrain-controls.json
python tool/data/qualify_swiss_providers.py grid --profile all --output qualification/grid-height-profile.json
```

The surface profile uses 36 terrain heights and 108 REFRAME comparisons (252 requests). The all profile additionally tests terrain minus 50 and 500 m (180 comparisons, 396 requests total). Legacy fixed-height controls use `--profile legacy`; `--region gotthard` limits a debug run and cannot qualify the whole country. The terrain service response is retained with its LN02 assumption, not treated as a surveyed point; raster/edition validation remains required. Separate surface and subsurface P95 and max statistics are reported. Missing requests block candidate status. Candidate status is never a production approval.

Explicit precision mode, for one real LV95/LN02 point (example coordinates):

```powershell
python tool/data/swiss_precision_reference.py --mode precision --source 2686526.653686167 1156701.143957397 2000 --online --output qualification/precision-point.json
python tool/data/swiss_precision_reference.py --mode precision --source 2686526.653686167 1156701.143957397 2000 --evidence qualification/precision-point.json --output qualification/precision-point-replay.json
```

Online sends the coordinates to swisstopo; offline replay validates the exact point and the two recorded requests and responses, not authenticity of user-edited evidence. `--mode surface` is an explicitly approximate offline alternative. New arbitrary precision points need the official service until a native offline implementation is independently reviewed. The generic converter accepts a recipe field `precisionAnchorEvidence` pointing at the saved JSON relative to the recipe. Omit `anchor` only for a new model explicitly authored around that surveyed ENU origin, or provide the identical ellipsoid anchor array. A mismatching existing anchor is rejected. Only the anchor is transformed precisely; absolute LN02 mesh vertices still follow the selected conversion adapter. No persisted route or scenery migration is implicit.

Create separate discovery plans without overwriting the previous ones:

```powershell
python tool/data/qualify_swiss_providers.py plan --extended --building-year 2026 --directory qualification/v17
python tool/scenery/conversion/regional.py discover qualification/v17/bern-terrain-discovery.json qualification/v17/bern-terrain-plan.json
python tool/scenery/conversion/regional.py discover qualification/v17/bern-lidar-discovery.json qualification/v17/bern-lidar-plan.json
python tool/scenery/conversion/regional.py discover qualification/v17/bern-structures-discovery.json qualification/v17/bern-structures-plan.json
```

The four plans per region are metadata only. Review actual edition, rights, size, spatial coverage and CRS. National building archives and older zipped LAS may exceed the existing regional acquisition cap; do not bypass it silently. For local extracted LAS/LAZ/COPC or a terrain GeoTIFF, `python tool/data/build_swiss_vertical_controls.py --help` describes the required SHA-256, reviewed LN02 declaration, bounded LV95 AOI, explicit edition-specific classification and optional online precision transformation. The 2025 swissSURFACE3D vertical datum correction must be considered before selecting files. LiDAR returns are reference candidates, not a one-to-one match of generated tree shape or infrastructure model. Missing matching feature identities still block qualification.

The existing browser observation now includes `failedManifests`, `skippedSamples`, `attemptedHeaders`, `visitedHeaders` and `rewriteWallMs`. A failed manifest does not publish provisional skip/correction statistics. Sample counts are bounded; `unsupported` and `skipped` remain separate blockers. No new geometry format support is claimed. Save the actual failed manifest URL and path for further investigation; do not disable the diameter or error budgets. For a synthetic scale check:

```powershell
node --expose-gc tool/benchmarks/benchmark_vertical_reference.cjs 100000 240000
```

This measures CPU rewrite and retained process memory, not peak browser GPU memory or live scene FPS. The production flag remains opt-in. A compare report's `editionBoundCandidate` additionally requires an observed matching single source version, the nationwide scope and no skipped/unsupported headers; it is still not automatic release approval.

### Recorded qualification evidence and local workspace

Use root `qualification/` for generated discovery plans, downloads, ad hoc
survey results and live diagnostics; it is ignored by Git. Reviewed public
control evidence belongs in [the vertical reference fixtures](../../test/fixtures/vertical_reference/README.md)
with a byte-level hash manifest bound to the bundled grid. The December 2026
surface and full profile reports are retained, along with terrain controls,
precision replay and a diagnostic record of the unsupported building root.
The offline regression recalculates recorded heights and statistics; the
geometry counters are historical diagnostics, not approval. Neither the reports
nor a matching hash enable production mode. Keep private coordinates and
credentials out of the repository.

The repository layout check also detects tracked paths matching repository
ignore rules when run in a Git checkout (not a source archive). Review the
reported paths before removing them from the index; ignore rules do not remove
previously committed files or history.


### Nationwide building geometry completion preview (0.21.18)

The nationwide experiment (`FPV_SWISS_NATIONWIDE_DATUM_TEST=true`) accepts a
contentless Cartesian building root with an explicit child tree and an invertible
affine transform. It expands the original oriented box in local units to cover
a 61 m world-space displacement; its coordinates do not establish a vertical
reference. Content-bearing boxes, unsupported nested boxes and unknown header
structures continue to fail the manifest transaction.

Small content retains the original bounded rigid translation. For nationwide
building content only, up to 6 km horizontal extent, a local ENU-derived
world-space affine displacement may be used when the rigid path is insufficient.
The matrix approximates the position-dependent grid offset and ellipsoid normal;
its error is checked over all intersected bilinear grid cells and both height
extrema. A conservative interpolation-remainder bound is added to the maximum
corner error. The 0.10 m approximation limit is unchanged and is separate from
source accuracy and the surface-grid qualification. Excessive extent, missing
grid coverage, height range or affine error still prevent correction. Children
retain their original world transform or receive their own independently
computed correction, not a second inherited correction.

The recorded 34 skipped geographic regions from the December provider evidence
are exercised offline, with dense point checks and a separate real Cesium header
construction test for a synthetic Cartesian root. These are not actual mesh
observations. Check `cartesianContainers`, `affineCorrected`, `maxAffineBoundM`,
`skipped`, `failedManifests` and `skippedSamples` in the live browser observation.
Any remaining unsupported or skipped content blocks edition-bound qualification.
National production activation, other provider qualification and simulation
acceptance remain separate. No imported scenery or grid rebuild is needed.

### Infrastructure completion and stable scene preview (0.21.18+140)

With both `FPV_SWISS_NATIONWIDE_DATUM_TEST=true` and
`FPV_SWISS_LN02_STRUCTURES_TEST=true`, swissTLM3D may use the existing affine
correction method for geographic content regions up to 60 km. This is an
upper work limit, not a relaxation of the 0.10 m approximation budget. The
algorithm checks the crossed grid cells and height extremes; excessive
nonlinearity, missing grid data, out-of-scope regions or work limits remain
rejection conditions. Known rejected intersecting direct content is removed
from the experimental manifest but its independently transformable descendants
remain. Unsupported infrastructure manifests fail the load rather than silently
returning the original raw source. Coverage gaps are not certified clear space.
A finer per-content geometry correction for rejected regions remains required.

The recorded December infrastructure diagnosis (source edition `20260520`) is
preserved as `test/fixtures/vertical_reference/providers/swiss-structures-20261211.json`
(SHA-256 `c29b87132cba2e6d3947c358fad27fd85fea533ca19e7575425666c2533189c8`).
This is a supplemental diagnostic, not part of the six-file REFRAME evidence
manifest. Its 64 recorded prior skip regions are replayed offline: 47 can be
certified by the expanded affine method and 17 remain quarantined. The sample
is not representative of the whole provider. The original report contained
810 corrections and 2,223 skips. No absolute datum or per-mesh accuracy is
established by this test.

`FPVManager.streamedVerticalObservation('structures')` reports `quarantined`,
`oversizeAttempted`, `skipReasons` and the affine bound. `partial` status is
expected while content is quarantined. In scope, model collision residency
reuse is unavailable at a known gap; the current approximate collision and RF
interfaces do not guarantee obstacle completeness.

In an idle ready Cesium console, discover actual indexed axes before selecting
an exact way and part for a bridge-profile observation:

```javascript
const center = {longitude: 8.052147, latitude: 46.295329};
const ganterCandidates = await FPVManager.bridgeProfileCandidates(center);
console.table(ganterCandidates.candidates.map(({wayId, part, name, bridgeType}) => ({wayId, part, name, bridgeType})));
```

Select the appropriate exact OSM way and part from that result, then call
`FPVManager.observeOfflineBridgeProfile(center, wayId, part, featureId, {spacingM:25})`
with the independently identified native UUID. Each part is sampled separately
with at most 64 controls. Use the Ganterbrücke UUID
`{5D51F25F-57AC-4574-9E4F-29BD4E724CCE}` only on the matching bridge span;
missing/mismatched results are not accepted as height controls. The ordinary
`observeBridgeProfile(axis, featureId, options)` accepts an explicit polyline.
Do not infer a surveyed deck shape or pier arrangement from OSM or a single
native ray hit. Mapped supports remain preferred; inferred beam/girder/viaduct
spacing is simulation-only. Known arch/suspension/cable-stayed classes still
require mapped supports rather than generic guesses.

The official SWISSIMAGE XYZ endpoint is unchanged. Linked matrix identifiers
are matched with their EPSG:3857 CRS rather than assuming a single spelling.
The fixed conservative envelope (5.5–11° E, 45.5–48.5° N) prevents network
requests for wholly disjoint tiles, retaining partial overlaps even when
capabilities are unavailable. These geographic bounds are an engineering
fallback, not the exact official product extent. `outsideCoverage` counts
locally returned transparent tiles. Real capabilities and edge imagery need
live verification.

### Infrastructure mesh fallback (+141, experimental)

Build 140's live 20260520 swissTLM3D manifest contains 2,463 accepted content
headers and 570 `affine-budget` skips (3,033 content headers). Build 141 may
keep those rejected b3dm content references as deferred mesh candidates. The
viewer-specific Cesium 1.145 content factory intercepts the selected candidate
before the native importer. It verifies the accumulated source ECEF matrix,
actual Cesium up/forward axes, source region, b3dm feature table/RTC_CENTER,
static embedded glTF 2.0 layout, vertex/index counts, and finite coordinates.
The correction is evaluated at each vertex with the existing Swiss surface
grid. The original batch table, feature IDs, index buffers, materials and
unmodified attributes remain intact; new float32 position/normal/tangent
accessors are appended. Node transforms are retained. A conservative bound
uses the maximum grid sample gradients, lower Swiss geographic metric factors,
triangle diameter and position encoding error. Limits: 16 MiB tile, 100k
vertices (200k for the fully Draco-encoded static tier from build 146), 200k
triangles, 100 m maximum edge, 2 cm encoding and 10 cm combined
chord bound. A margin around the declared content region must be covered by the
grid. Work is serialized per experiment with cooperative yields; no eager
nationwide mesh download. From build 142, `KHR_draco_mesh_compression` is decoded by the existing local
Cesium 1.145.0 / Draco 1.5.7 worker. Materialized accessors retain source
materials, texture bytes and batch metadata. From build 145, float batch IDs
are recovered using the original Draco GENERIC quantization codes and transform
metadata, not a fixed rounding tolerance. The same pinned worker supplies a
second decode with the GENERIC transform skipped. Require matching triangle
indices, scalar integer codes, integer origin/range, a quantization step strictly
below one ID, and a unique valid integer preimage in the code bin. Verify the
dequantized value and triangle-wise feature consistency. Non-quantized IDs must
be exact integers. Unsupported/ambiguous evidence remains rejected.
Overlong decoded triangles are subdivided using shared binary edge midpoints,
continuous supported attributes and unchanged categorical IDs. The accuracy
limits and byte/triangle budgets remain unchanged. From build 146 the larger
fully Draco-encoded static tier allows at most 200k decoded and final vertices;
other layouts retain 100k. The complete declared count and decoded byte budget
is preflighted before any worker decode. This is a bounded experimental tier,
not a measured mobile-memory guarantee or spatial tile partitioner. Conversion
remains serialized and cooperatively yields. The final vertex/index budget and
cumulative subdivision encoding error are still enforced. Unsupported encodings
(including meshopt, unsupported quantized attributes, instancing and external
textures), changed transforms, budget failures or missing content remain
incomplete; no raw fallback. This is not
an independent qualification of the source datum or a proof of actual surveyed
feature accuracy. Source editions other than 20260520 do not enter this fallback.

`meshCandidates` counts deferred header jobs; `meshDecoded` counts unique jobs
that completed Draco decoding; `meshTransformed` counts jobs that passed
correction; `meshAccepted` counts unique successful native factory calls;
`meshReady` counts jobs observed in native tileLoad events; `meshResident`
counts currently resident marked tiles. `meshFailed` counts rejected jobs,
`meshAttempts` counts attempts (including reloads), and `meshErrors` lists the
first 64 failures with stage, original bounds, matrix and up axis for exact
replay. `meshStageFailures` groups failures. `meshMaxBatchIdError` records the
observed decoded ID deviation, `meshMaxBatchIdStep` the maximum verified ID
quantization step, and `meshBatchIdRecovered` the number of decoded primitives
with deviations exceeding the old 0.01 threshold. These are ID units, not meters.
`meshLargeTiles` counts transformed jobs exceeding 100k vertices;
`meshMaxVertices` and `meshMaxOutputBytes` are per-tile high-water marks,
not process/GPU memory. Each transformed inventory row records its vertex limit,
corrected vertex count and output bytes. The per-experiment memory cache
holds at most 16 MiB / 8 entries, keyed by source URL, exact source SHA-256 and
up axis, with the grid/algorithm fixed for its lifetime. Cache hits return
separate byte copies; no persistent cache or new network dependency. The source
queue is bounded to 16 jobs and 64 MiB (`meshQueueRejected`); exceeding it
leaves incomplete coverage. Since build 151, the pinned Cesium 1.145.0
`Cesium3DTile.requestContent` path reserves at most four marked mesh requests
across owned scene layers before fetching. Each admitted source is capped at
16 MiB by the existing converter. A full admission window returns `undefined`
with Cesium's attempted-request accounting, leaving the tile eligible for
normal traversal retry instead of failing its content. Reservations last
through fetch and native content-factory completion, and are released on
scheduler decline, cancellation, rejection and success. Ordinary unmarked
content is unaffected. The defensive transform-queue limit and actual failure
quarantine remain unchanged. Mesh correction is unavailable if the pinned
request hook is missing; the existing conservative header-only path applies.
This bounds admitted source jobs, not total browser or GPU memory. `skipped` remains the count of header approximation skips;
`quarantined` includes pending and rejected mesh jobs and falls on successful
conversion. This does not prove the mesh is still resident, visible, or that RF
has complete collision coverage. Source-region checks retain conservative
unknown coverage for pending/failed regions. Native rendering, picking and
existing geometry queries receive the same corrected content bytes. Further
real browser, vertex format, collision and performance acceptance is required.

Capture `FPVManager.streamedVerticalObservation('structures')` after loading;
`skippedSamples` now records the raw source transform. Individual content can be
replayed in a local ignored qualification directory using the exact same kernel:

```powershell
node tool/data/correct_swiss_structure_mesh.cjs --header qualification/structures.json --sample 0 --download --up-axis Y --output qualification/corrected-0.b3dm --report qualification/mesh-report-0.json
```

For an already downloaded tile replace `--download` with `--input path.b3dm`.
Select an actual failed URI with `--failed-sample 0` or `--uri 5/15/5.b3dm`
when the matching build 142 error record contains its original header. The up
axis must be checked against the actual root tileset; when captured, it can be
omitted on the command line and conflicts are rejected. Source URL is
restricted to the known official edition; the grid, source and output hashes
are recorded. These files are diagnostic candidates, not release assets.

From build 143, the console-only `FPVManager.structureMeshInventory()` returns
all registered deferred mesh jobs (bounded by the existing 8,192-job cap),
not just the first 64 failure or skip samples. It does not force any content
loads. The exported `files` array records exact captured source bounds and
matrices, up-axis evidence, URI, header path, current lifecycle status and
source SHA-256 when actually read. `notRequested` is not a failure; `readyNotResident`
is historical native readiness, not a loaded collision surface. A differing
hash for the same observed pinned URI invalidates that job instead of silently
reusing its qualification. Collision depth-cache reuse remains unavailable in
intersecting deferred regions with unresolved or non-resident geometry; this
conservative gate is not proof of complete coverage or a full RF fix.

Save the inventory as `qualification/structure-inventory.json`. A bounded
sequential CPU replay can then use actual captured headers rather than derived
fixture bounds. Downloads require explicit opt-in; alternatively use
`--input-dir qualification/mesh-samples` with filenames such as `5-15-5.b3dm`.

```powershell
node tool/data/qualify_structure_mesh_batch.cjs --inventory qualification/structure-inventory.json --download --output-dir qualification/batch-0 --offset 0 --limit 10
```

Each batch processes at most 64 entries, refuses to overwrite output evidence,
reports success or failure for each requested entry, and writes
`batch-report.json` alongside per-tile outputs and SHA-256 reports. A nonzero
exit code indicates at least one failure. Use a new directory and increment
`--offset` by the number of entries processed for subsequent batches. To replay
only failed jobs of an original contiguous batch, use `--retry-report` instead
of `--offset` and `--limit`. The retry verifies the inventory SHA-256, exact URI
order and counts, and records the source report SHA-256 and inventory indices.
It does not overwrite the original evidence.

```powershell
node tool/data/qualify_structure_mesh_batch.cjs --inventory qualification/structure-inventory.json --retry-report qualification/batch-20/batch-report.json --download --output-dir qualification/retry-20-build145
```
 No
output is automatically added to the runtime cache. CPU replay remains separate
from real Cesium import, independently surveyed geometry and RF qualification.

Eight actual compressed provider files are retained in
[test fixtures](../../test/fixtures/vertical_reference/meshes/README.md).
The build 142 fixture manifest retains its original derived bounds for historical
regression. Build 143 inventory evidence now supplies the actual captured
20260520 regions and accumulated matrices for all three files. Build 144 tests
both sets of bounds for the original three, and the native browser test uses the captured regions
in synthetic single-content tilesets with a positive global geometric error
and zero leaf error (Cesium does not traverse a zero global SSE root). Only
fixture requests are routed to the local HTTP server; decoding, the production
scene loader, content factory, residency events and ray picking remain native.
The decoded cableway mesh exceeds its declared source maximum height by
0.803 m. The Draco-only source height-envelope tolerance is bounded at 0.9 m
(previously 0.5 m); all encoded vertices must also fit within the already
expanded header envelope with a reserve. This does not change the 0.10 m
chord or 0.02 m encoding budgets. Report source height overrun separately.

The original inventory and first two CPU batch reports are stored byte-for-byte
under `test/fixtures/vertical_reference/providers/`. The captured 20 jobs
contain 17 CPU accepts and three batch-ID failures. No production approval is
implied. Batch-ID error diagnostics include the offending value, nearest
integer, batch length, invalid count, observed deviation and available
quantization metadata. Build 145 adds three previously rejected native source
files with 109, 192 and 142 batch features and independently verifies each
integer preimage against the original 12-bit codes. All three pass CPU replay
with captured headers and unchanged geometry budgets. The next 128 historical
batch rows contain 114 accepts, twelve ID rejects and two declared geometry
budget rejects. Together, 148 of 570 candidates have historical CPU results
(131 accepted, 17 rejected); three of those rejects have since passed build 145
replay. Remaining failures require new replay, and the 422 untested candidates
are not qualified. The original reports and new source hashes are retained in
`test/fixtures/vertical_reference/meshes/batch-id-recovery-manifest.json`.

To replay the fixtures without any network use:

```powershell
node --test test/js/structure_draco.test.cjs
node --expose-gc tool/benchmarks/benchmark_structure_draco.cjs 3
node --test test/js/structure_draco_browser.test.cjs
```

The browser smoke test separately exercises the real worker, actual Cesium
content import and native ray picking. Its completion and live-provider
qualification are required independently of the offline CPU results.

Ganter bridge: the recorded OSM way 8115449 is `cable-stayed` and has no mapped
piers. Generic inferred piers remain forbidden for this type. An explicitly
scoped reference uses published south-to-north span lengths 35, 50, 80, 127,
174, 127, 50, 35 m (total 678 m):
https://www.heinze.de/architekturobjekt/ganterbruecke-wallis-schweiz/12704270/.
Require the matching full way, endpoint and length checks; scale station
chainage to the OSM polyline (approximate positions, not surveyed pier
coordinates). Require three coherent, UUID-matched native deck samples in the
corrected idle viewer, valid terrain and clearance before creating each
simulation-only support. Generic support rules for other cable-stayed, arch or
suspension bridges are unchanged. Radius estimates and cylinders do not
reproduce the original engineering structure. `supports.admission` exposes
candidate counts and rejection reasons, including the seven reviewed stations.

SWISSIMAGE reports actual advertised formats/styles, matrix set and individual
fixed XYZ compatibility checks. If compatible fixed JPEG routing is unavailable,
a same-layer HTTPS REST tile template with supported advertised format, style,
current time and Web Mercator matrix identifiers can be used; unknown URLs or
unavailable formats retain the WMS fallback and coverage guard.


### Offline map transport failure diagnostics (build 144)

The web service worker now returns a bounded `X-FPV-Map-Error` category instead
of returning 404 for every failure. A missing cached/prepared resource and an
actual upstream 404 remain distinguishable; network/queue unavailability is
503, upstream/request timeout is 504, rate limiting is 429, and invalid or
other upstream responses are 502. Terrain warning diagnostics consume only
known categories and numeric status codes. Confirmed missing/unsupported
resources are not retried immediately by the terrain manager. Transient errors
keep the existing bounded retries. Existing transport time limits are unchanged;
this is not proof of improved latency or upstream availability. The updated
service worker must be active before interpreting these diagnostics.


### Consolidate infrastructure CPU qualification evidence (build 146)

The complete captured 570-candidate inventory is now covered by original
contiguous CPU reports. A summary can merge the original reports, subsequent
failure-only retries, and individual successful captured-header replays:

```powershell
$reportArgs = @()
Get-ChildItem qualification -Recurse -Filter batch-report.json | ForEach-Object {
    $reportArgs += @('--report', $_.FullName)
}
node tool/data/summarize_structure_mesh_qualification.cjs --inventory qualification/structure-inventory.json @reportArgs --replay test/fixtures/vertical_reference/meshes/batch-id-recovery-manifest.json --replay test/fixtures/vertical_reference/meshes/large-draco-manifest.json --output qualification/cpu-summary-build146.json
```

Supply only reports for this exact inventory. Duplicate byte-identical reports
are ignored, overlapping distinct original ranges and mismatched retry parent
hashes/URI order are rejected. Retry inputs are applied in argument order;
conflicting later failures after a recorded success require manual review.
Individual replays must match the captured region, matrix, axis, grid and
Cesium version. A successful record must contain valid hashes, counts and
accuracy bounds. The summary distinguishes missing, rejected and passed CPU
records, never automatically approves the provider or fills a runtime cache.
It preserves a hash link to the evidence for each selected result. It cannot
recompute a transformation without the original content bytes. Exit 2 means
incomplete evidence or a validation error. Do not overwrite earlier reports.
The build 146 snapshot has 564 passing historical CPU records and six earlier
resource-budget failures awaiting replay; none are untested. The original
browser integration test and platform-specific acceptance remain separate.


### Final build 146 CPU retry evidence (recorded in build 147)

The four retry reports for original offsets 148, 212, 340 and 468
(`swiss-structures-retry-*-build146-report.json` under the provider fixtures)
close the last six resource-budget failures. A regression merges all 570
historical records and verifies 17,404,162 output vertices, 11,668,162
triangles, maximum chord bound 0.068169312 m and maximum encoding error
0.004130516 m. The original reports and replay manifests are unchanged.
These are reported historical CPU results, not a fresh download/replay of all
meshes; no runtime cache population, renderer, collision or source datum
approval follows. In a new browser session, candidates remain quarantined
until their actual runtime admission events; zero mesh attempts means no
candidate was requested at that observation, not a new CPU failure.


### Native structure CPU geometry pilot (build 152)

The existing offline replay CLI accepts `--collision-output <file.fpc>` in
addition to its normal corrected b3dm and JSON report outputs. It captures
only successfully validated corrected structure meshes, using the exact
Float32 positions written to the render asset (including the original
accumulated tile matrix, RTC_CENTER, declared up axis and glTF node transforms).
The positions are re-encoded in a tile-local ENU coordinate frame, anchored at
the captured source region midpoint interpreted in the WGS84 ellipsoid frame.
This arbitrary numerical origin is not a measured surface control. The report
includes `collision.anchor`, `collision.enuToEcef` (column-major), the collider
SHA-256 and separate/combined encoding and interpolation error bounds. The
combined errors must remain within the existing 2 cm and 10 cm budgets.

The deterministic offline BVH builder preserves every vertex and triangle;
leaf order changes but no welding, simplification or surface filling occurs.
FPC1 output is validated by the existing scenery collision parser. Its raw
coordinates are local ENU, not automatically a scenery model's glTF axis
convention. The asset must be interpreted using its accompanying frame.

Eight original captured-header provider meshes pass the pilot. This is not
runtime integration: only the vertex-correction path is exercised, not the
2,463 header-corrected contents or other providers. No feature/triangle
identity mapping is persisted, no RF material classification is inferred, and
no residency, replacement, LOD, coverage, lifecycle or memory scheduling is
implemented for these colliders. Existing GPU/depth collisions and RF decisions
remain unchanged. Do not treat the pilot as production qualification or import
the FPC1 files without the correct geographic frame. See
`tool/benchmarks/reference/native_structure_cpu_pilot_build152.json`.


### Native structure CPU worker and residency shadow pilot (build 153)

With the existing nationwide and structure datum experiments enabled, the
structure loader stages a bounded copy of a successfully corrected b3dm before
native import can consume it. This includes render-cache hits. After native
factory success, a dedicated local classic worker extracts final POSITION and
index accessors, applies the original tile/RTC/glTF up-axis/node transforms and
ECEF-to-ENU frame, builds the shared FPC1 BVH and validates it using the scenery
collision parser. The worker transfers the validated FPC bytes back; no new
Draco decode, height transformation or texture processing occurs. CPU admission
and worker errors do not change the visual tile's qualification.

Only one worker runs per structure tileset owner. Source-copy plus worst-case
encoded BVH bytes are reserved before copying; completed records retain only
FPC bytes. Desktop/mobile caps are 48/24 MiB and 4/2 pending jobs. These are
accounted payload limits, not measurements or upper bounds of total process
heap, worker sort scratch space, or GPU allocations. Budget-deferred tiles
remain unavailable for the CPU path until another native import of that tile;
there is no unbounded retry queue or second network fetch. Worker timeout is
30 s; unpublished records expire after 60 s. Tile unload, native failure,
replacement and owner disposal cancel work and release payloads. A worker
result alone never establishes residency: both the native `tileLoad` event and
a validated FPC must exist for that exact tile object. The internal access
path also checks the unchanged transform and tileset visibility.

`FPVManager.sceneStabilityObservation().layers.structures.nativeCpu` and
`layerStats.structures.nativeCpu.*` in performance exports report staged,
started, built, published, resident, pending, awaitingLoad, budgetDeferred,
failed, cancelled, retainedBytes, accountedBytes, peakBytes and related caps.
Counters belong to the current tileset owner; published is cumulative,
resident is current (including cached native content), not visible selected
coverage. A zero resident count with nonzero pending or deferred work is not
proof of a clear path. CPU worker errors never approve or reject a render
mesh. No RF material/feature metadata, LOD-selection/replacement qualification,
header-corrected content extraction, or full local coverage assertion yet.
The existing GPU-pick and RF decision paths remain unchanged. Production
flags remain gated.


### Selected native CPU contact shadow (build 154)

Only while performance diagnostics and the existing model-collision path are
active, the experimental nationwide structure layer can supply an observational
CPU swept-sphere query from its current selected tile list. Tile readiness,
exact registry identity, unchanged transform and tileset visibility gate access.
Conservative sphere filtering is only a broad phase. ENU uses the same rigid
frame from the validated worker output; no new datum transformation occurs.
Regional terrain datum transitions disable this pilot. A cooperative deadline
and shared node/triangle budgets limit work; incomplete
or missing geometry remains explicit. This is raw corrected mesh evidence,
not a replacement-aware collision oracle or proof of local/world clearance.
The current native depth response, synthetic and custom scenery contacts,
RF decisions, render cache and production flags are unchanged. See the
[performance guide](performance.md) for diagnostic semantics and bounds.

### Header-corrected native structure CPU capture (build 155)

For the nationwide experimental structure layer only, record the final ECEF
matrix and approximation bound of successfully rigid/affine-corrected b3dm
headers from provider revision `20260520`. A URI associated with incompatible
frames is not used for header CPU capture. The loader stages a copy of the
original content bytes before native import and commits only after native
factory success. The render path receives the original bytes and offset.
The worker reads supported static triangle glTF, decoding only Draco POSITION
and triangle indices where needed using the existing Cesium 1.145 resources.
RTC, glTF node hierarchy, axis conversion and the **already corrected** matrix
are applied exactly once, then vertices are encoded into a tile-local ENU frame
and a validated FPC1 BVH. The combined encoding/approximation limits remain
0.02/0.10 m; missing, unsupported or over-budget geometry remains unavailable.
The CPU representation does not claim shader- or feature-exclusion equivalence.

This extends eligible capture to the previously omitted header path; it does
not certify all 2,463 header-corrected contents as supported or resident. The
new local-worker tests use original compressed provider bytes with an explicitly
synthetic constant grid to force the header branch and compare against an
independent matrix calculation. They do not constitute an independent geographic
reference or a live-device acceptance test. The browser regression exercises
native import and the CPU worker separately on the same captured bytes. All
experimental/production gates remain in place.


### Offline exact-point bundle and scenery anchors (build 161)

Group previously acquired REFRAME evidence files without a network call:

```sh
python tool/data/swiss_precision_reference.py --mode precision --bundle-from point-a.json point-b.json --output anchors.json
python tool/data/swiss_precision_reference.py --mode precision --source 2686526 1156701 500 --evidence-bundle anchors.json --output anchor.json
```

The second command succeeds only if the exact three source ordinates are present.
The example coordinates are illustrative; replace with the captured point. The
bundle is sorted, limited to 256 points and 4 MiB, and carries a SHA-256 digest
of canonical point evidence. Duplicate points, changed evidence and missing
coordinates are rejected. The digest is an integrity check, not an official
signature or a survey accuracy certification. The scenery conversion recipe can
explicitly supply `precisionAnchorBundle` (relative filename) and
`precisionAnchorSource` (LV95 easting, northing, LN02 height); do not combine this
with `precisionAnchorEvidence`. Existing ENU anchors must exactly match. The
converter records evidence and bundle provenance without silently relocating
local geometry. This is a preparation path for ScanManager export/import, not a
completed ScanManager implementation. Arbitrary new offline precision points and
independent geographic accuracy validation still require the full qualified
transformation model; the approximate surface grid is never a precision fallback.
