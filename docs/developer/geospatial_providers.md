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

The registry currently describes 46 datasets, including the cantonal themes already accessed via federal services. No direct cantonal geodienste.ch service is introduced. Dataset IDs, publisher/provider, endpoints, edition, horizontal and vertical reference, attribution, license reference, cache and redistribution restrictions and expected formats are represented. Unknown values stay null; `current` and service API versions are not survey acquisition dates. Some metadata links are documentation references rather than machine-readable endpoints. The inventory is a configuration aid, not a complete authoritative licence register. Specific existing source notices, feature-specific rights, coordinate transformations, checksums, source host allowlists, download limits and no-store policies remain authoritative. A descriptor does not authorize any new caching, downloading or redistribution. See [map sources and attribution](../user/map_sources_and_attribution.md).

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
