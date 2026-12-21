# FPVScenery interchange format (.fpvscenery)

Status: experimental format. This specification is
published with the repository; no external service is required to use it.

## Scope and container

A package is a single ZIP32 archive, named `<id>.fpvscenery`. Versions 1 and 2 use
**STORE (method 0) only**. ZIP encryption, ZIP64, split archives, directory
entries, symlinks, extra fields, comments, data descriptors, prefixes, gaps and
trailing bytes are unsupported. Local headers must agree with central headers;
CRC32 must match. Only ASCII file names below are accepted. Nothing is extracted
using an archive-provided filesystem path. Stored entries avoid decompression
bombs in the archive itself. The GLB/FPC importers enforce decoded resource limits.

| Limit | Value |
| --- | --- |
| Entire ZIP, including headers | 64 MiB |
| Entries | 34 (manifest, up to 32 unique assets, optional preview) |
| manifest.json | 256 KiB; nested scenery manifest at most 128 KiB |
| Visual assets (including LOD alternatives) | 16 |
| Collision assets | 16 |
| Single managed asset | 64 MiB |
| PNG preview | 32 KiB, at most 512 × 512, one frame |
| Local managed storage | 512 MiB across all sceneries |

Allowed paths: `manifest.json`, `preview.png` (optional),
`assets/<sha256>.glb`, `assets/<sha256>.fpc`, where SHA-256 is 64 lowercase hex
characters. No unlisted files, duplicate names, or extra executable resources.
Textures, buffers and other glTF auxiliary resources must already be embedded
in a canonical self-contained GLB 2.0 created using the local model importer.
The format does not support arbitrary glTF sidecar paths, scripts, offline 3D
Tiles directory trees or downloading provider assets for redistribution.

## Manifest schema

The root `manifest.json` is UTF-8 JSON. Required keys:

| Field | Type / constraint |
| --- | --- |
| `format` | literal `fpvmanager-scenery` |
| `version` | integer `1` (legacy) or `2` (survey interchange) |
| `revision` | integer 1–2147483647 (publisher-controlled revision of this scenery ID) |
| `metadataOnly` | boolean |
| `redistributionAllowed` | boolean, must be true for a complete package |
| `scenery` | existing `SceneryManifest` schema version 1, detailed below |
| `files` | object mapping every non-manifest entry to `{ "bytes": integer, "sha256": string }` |

`manifest.json` is protected by ZIP CRC32. Each resource has both CRC32 and
SHA-256, and its managed filename must match its SHA-256. These are integrity
checks, not signatures, proof of identity or a license verification service.

The `scenery` object is the application-independent definition used by the
scenery catalog (see [scenery.md](scenery.md) and `scenery_manifest.dart`). Its
fields include `schemaVersion`, `id`, `name`, `description`, `source` (author,
license, attribution and optional HTTPS URL), `anchor` (longitude, latitude,
heightM, reference), `bounds`, `rotation` (headingDeg, pitchDeg, rollDeg),
`scale`, `assets`, `collision`, `visibility`, `minimumAppVersion`, and optional
`replacement` and `extensions`. Bounds derived from managed geometry are
recomputed, not trusted. Geographic polygons use `[longitude, latitude]` and
existing replacement validation. Absolute height is WGS84 ellipsoid height,
not mean sea level. Terrain-relative placement requires the relevant terrain
provider or its available offline data. The package contains scenery geometry,
not the entire base map or terrain provider cache.

A complete package requires all assets to use `provider: "managed"`. Each
visual asset has `role: "visual"`, `format: "glb"`; each collider has
`role: "collision"`, `format: "fpc"`. `uri` is the bare content key, e.g.
`<sha256>.glb`. The `model` metadata object contains `localBounds` (six ENU
coordinates), `vertices`, `triangles`, `textures`, `estimatedBytes`, and
`byteLength`. The importer recomputes and compares these fields using the
existing model and collision validators. Duplicate content keys are stored once.
Collision asset IDs and sidedness remain independent of visual quality.

### Visual LODs

`scenery.extensions.lods` optionally maps base visual asset IDs to preset-specific
alternative IDs. All referenced entries must be managed visual assets declared in
`scenery.assets`. Alternative IDs must not be LOD bases. Example:

```json
{
  "lods": {
    "visual-main": {
      "low": "visual-low",
      "high": "visual-high"
    }
  }
}
```

The base is used if a preset has no alternative. All alternatives use the same
local coordinate frame, orientation and scale. An author must verify alignment;
resource validation cannot establish that meshes represent the same real object.
The renderer loads only the chosen model for each base. The collision geometry
is not changed. Per-preset texture quality is encoded in the alternative GLBs.

For a version-1 `TERRAIN_RELATIVE` anchor, `anchor.heightM` is the signed
base translation in metres **after local scale**, independent of manual fine
tuning. With a resident ground height `g`, root height is
`g + anchor.heightM + fineAdjustment` (plus any local active provider correction).
For example, a model with minimum local Up 63.143646 m and scale 1 needs
an anchor of −63.143646 m. A rebased model with minimum Up 0 needs anchor 0.
The optional portable field `extensions.cesium.terrainRelativeFineAdjustmentM`
defaults to 0 and must be finite and within ±20 m, inclusive. It is not a
second copy of the anchor. Exports requiring the separated representation
declare at least FPVManager 0.21.45. This is not a survey positioning mode.

Portable extensions are restricted to the managed LOD map, numeric alignment
opacity, the explicit bounded terrain-relative fine adjustment, and the version-2 survey contract below. Arbitrary runtime Cesium extensions, provider-specific underlays and
terrain calibration certificates are not imported/exported; they may reference
unlicensed resources and require independent calibration. The explicit
`replacement` configuration is preserved. The importer attaches locally stored
`extensions.package` metadata (revision, redistribution permission,
metadata-only status, and optional bounded base64 PNG preview). It is not
necessary to include this local metadata in the archive.

### Survey interchange (package version 2, survey extension version 1)

The shared contract for ScanManager and compatible producers reuses the same
ZIP32 STORE container, asset keys, checksum validation, resource budgets,
canonical GLB/FPC importers and scenery schema version 1. Legacy packages
remain version 1. Version 2 requires `scenery.extensions.survey`; version 1
must not contain it. Unknown package or survey versions are rejected rather
than silently dropping survey metadata. Set `minimumAppVersion` to at least
`0.21.1` for version 2. Old importers reject version 2 explicitly.

The exporter must transform reconstructed coordinates to the local metric
ENU frame at an absolute WGS84 ellipsoid anchor before building assets. Use
EPSG:4979 longitude/latitude/ellipsoid height and EPSG:4978 ECEF as appropriate;
source CRS and vertical datum are recorded separately. Use the existing
canonical GLB axis mapping (glTF X = north, Y = up, Z = east) and FPC ENU
coordinates. Do not apply the source transform a second time in FPVManager.
Package placement must match the original survey anchor, scale 1 and zero
heading/pitch/roll. Local alignment edits retain survey provenance but must be
reset to the original metric placement before re-exporting a survey package.

`scenery.extensions.survey` has the following closed, versioned fields:

| Field | Contract |
| --- | --- |
| `version` | integer `1` |
| `producer` | `application`, `version`, `reconstructionId`, `method`: nonempty strings, max 256 characters each |
| `sourceReference` | `horizontalCrs`, `verticalDatum`, `transformation`: nonempty strings, max 2048 characters each; identify CRS/vertical reference and applied operation or calibration |
| `anchor` | original `longitude`, `latitude`, `heightM`, `reference: WGS84_ELLIPSOID` |
| `localFrame` | literal `ENU_METRES` |
| `accuracy` | `method`: `unverified`, `estimated`, or `checkpoints`; optional `horizontalRmseM`, `verticalRmseM` (0–10000), `controlPointCount` (integer 0–1000000). `unverified` cannot claim RMSE; `checkpoints` requires both RMSE values and at least 3 independently checked points (reported as `controlPointCount`) |
| `coverage` | nonempty list of geographic polygons |
| `noData` | list of known missing/unreliable survey polygons; may lie within coverage |
| `replacementRegions` | object with independent `terrain`, `buildings`, `imagery` polygon lists |
| `orthophotoBounds` | optional geographic rectangle `[west, south, east, north]` for a separate managed `orthophotoVisual` PNG carrier; requires app 0.21.9+ |
| `resources` | optional entries `terrainVisual`, `terrainCollision`, `orthophotoVisual`, each a declared managed base asset ID |

Polygons use open rings of 3–64 `[longitude, latitude]` vertices, at most 24
polygons per list, with the existing local replacement distance (1 km from
anchor), area (1–250000 m²) and self-intersection constraints. Winding is
normalized. Duplicate polygons are rejected. Candidate replacement polygons
must exactly match a declared coverage polygon (cyclic vertex order is
irrelevant) and must not overlap even the bounding box of any no-data polygon.
This deliberately conservative rule may require producers to subdivide
coverage; it does not implement arbitrary polygon subtraction. Larger surveys
must be split into bounded local packages for now.

Terrain resources are canonical GLB ground meshes and independent FPC assets;
the orthophoto reference is a base GLB with at least one embedded texture (it
may be the same ground mesh). These are not raw DEM/GeoTIFF or imagery-tile
providers. Terrain replacement candidates require both terrain resource
references; imagery candidates require the orthophoto reference. Collision
references must occur in `collision.assetIds`. Existing managed LOD maps and
material assumptions remain supported. Survey coverage and candidate masks are
metadata, not a certificate of reconstructed geometry or survey accuracy.
Existing explicit active building/terrain replacement is allowed only for
matching declared candidate polygons, no feature-ID masks, and enabled
collision. Imagery replacement candidates are not activated by this contract.
When `orthophotoBounds` is present, the referenced separate visual asset is
an embedded RGBA PNG carrier rather than a rendered model. The app drapes
it onto existing terrain through a bounded geographic imagery layer, retains
the underlying map for transparent pixels and hides it when the original
survey pose is edited. Older v2 packages without this field retain their
existing GLB rendering behavior. Survey
metadata is preserved in the catalog, backups and portable re-export;
imported scenery is still initially disabled. No automatic datum conversion,
coverage clipping or terrain provider replacement is performed by this format extension.

Shared synthetic fixtures (CC0 geometry, not actual ScanManager exports):
[open wall](../../test/fixtures/scenery/survey_open_wall.fpvscenery) and
[textured terrain with LOD and separate collision](../../test/fixtures/scenery/survey_textured_terrain.fpvscenery).
The existing offline conversion pipeline generates both using
`python tool/scenery/conversion/survey_fixtures.py <empty-output-directory>`.
Copy these fixtures and this contract to the producer application's validation
suite; use the same asset hashes, coordinate frame and version rules. The
FPVManager Dart tests cover import/export and rejection cases. A passing
producer-side suite and a measured real-world ScanManager reconstruction are
separate integration requirements, not established by synthetic fixtures.

### Metadata-only packages

Set `metadataOnly: true`, `redistributionAllowed: false`, and `files: {}` to
exchange the definition without any asset or preview bytes. Existing managed,
bundled and remote-tiles references are retained as references, not fetched or
activated. Source and provider URLs with query strings are rejected rather than
risk exporting access tokens. Reacquire the files from the authorized provider;
import a complete licensed package to activate the scenery. The exporter does
not download or copy remote provider or bundled resources. Rights must be
explicitly confirmed for every complete export; a claimed boolean does not
supersede actual third-party terms. Metadata-only exchange also requires the
right to share the metadata itself.

## Installation, updating and removal

In **Manage scenery**, select local package import or enter an HTTPS URL.
Remote download requires confirmation before the request; the download is
bounded and rejects redirects/non-200 responses. Web additionally requires CORS.
A second confirmation shows source, license, revision and optional preview after
validation. No definitions or asset bytes are committed before validation and
confirmation. Import is disabled during navigation. Every installed package is
initially disabled; review alignment and collision geometry before activating it.

A reserved bundled ID cannot be overwritten. An existing non-package ID can
only be repaired if its managed asset descriptors and source match exactly;
the existing definition and local alignment are retained. A package ID collision
requires explicit confirmation. Higher revisions replace
package definitions; lower revisions are rejected. At the same revision,
identical asset descriptors permit repair of missing bytes while retaining local
alignment. A metadata-only package cannot downgrade a complete installation.
A matching metadata-only definition can be upgraded to complete at the same
revision; changed asset descriptors require a higher revision. Newly created
files are rolled back if the database commit fails. Committed files remain
available if the renderer bridge fails. The last actual reference to a managed
file is removed during normal removal/update; shared resources are retained.
Filesystem/cache deletion failures remain subject to existing storage recovery
limitations. Physical deletion is not a secure erase guarantee.

The export dialog asks for the revision and an explicit redistribution
confirmation; metadata-only exports read no asset bytes. For local source
models, set author/license/attribution in the existing model editor first.
Package LOD authoring and optional preview creation can currently be performed
by constructing a conforming archive; the UI imports and re-exports them but
has no LOD/preview editor. Exporting an installed package preserves its preview.

## Backup / restore

Personal-data `.fpvbackup` files continue to contain scenery definition rows,
including content keys, package revision, rights, attribution and metadata-only
status. They do **not** contain model files or provider caches. Keep separate
licensed `.fpvscenery` archives for the offline bytes. After restoring a backup
on another device, import the matching package to repair missing bytes. A
same-revision repair with matching asset descriptors retains the restored local
placement; the scenery is disabled until reviewed again. No network recovery
runs automatically. This does not change the backup format or require a database
migration. Reference-only packages remain unavailable after restore.

## Verification

Run the [pre-push checks](../../CONTRIBUTING.md) and `flutter test test/features/scenery/scenery_package_test.dart`. Verify offline cross-device import, saved placement, licence display, removal and Web CORS/storage on target devices.

## Optional RF material assumptions

Collision assets may carry an optional `rf` object directly in their scenery
manifest asset entry. Existing packages and manifests without this property
remain valid and use the `unknown` preset. No new archive entry or format
version is required. The property is preserved through manifest, package and
backup workflows; it does not change collision mesh bytes or visual LOD.

```json
{
  "material": "reinforcedConcrete",
  "thicknessM": 0.3,
  "surfaceLossDb": 24,
  "lossDbPerM": 35
}
```

Only `material` is required if `rf` is present. Allowed values: `unknown`,
`concrete`, `reinforcedConcrete`, `brick`, `metal`, `glass`, `wood`. Thickness
must be finite and between 0.01 and 20 metres; optional loss overrides must be
finite and in the inclusive 0–100 dB or dB/m range respectively. Unknown fields,
invalid values and RF declarations on visual assets are rejected. A material
classification applies to one complete collision mesh. These settings are
simulation assumptions, not measured RF data. See [RF analysis](radio_and_rescue.md).

### Absolute survey positioning and local calibration

Survey extension v1 describes an already calibrated, local metric ENU asset
set. The package anchor is a WGS84 ellipsoidal position (EPSG:4979); the
runtime does not interpret the source vertical datum as an additional offset.
The source CRS, vertical datum and producer accuracy are retained as evidence,
not as runtime transformation instructions. The canonical GLB basis is
X=north, Y=up, Z=east; Cesium's pinned Y-up/Z-forward correction maps it to
ENU exactly once. FPC is already ENU. Local vertex offsets and node transforms
remain part of the assets; no centering on a bounding box or terrain is applied.

For survey geometry the renderer and editor use the geodetic ENU basis at the
anchor longitude/latitude, not the ellipsoid normal evaluated at an elevated
ECEF point. This matches the CPU collision/RF transform and the Dart bounds
calculation. A terrain provider switch cannot change a survey's absolute
anchor, scale or orientation. Collision readiness and replacement seam checks
still depend on the existing terrain safety policy. A mismatch between base
terrain and survey surfaces can remain visible; automatic terrain/imagery
replacement is a separate capability, not an implied datum correction.

The existing alignment editor permits optional local absolute translation,
heading/pitch/roll and uniform scale corrections. The original survey anchor
and metadata are retained; the management page identifies manual overrides and
provides **Restore survey placement**. This restores the original unit scale,
zero rotation and absolute anchor, while preserving assets, opacity and enabled
state. Geographic replacement settings are removed when the pose changes or
is restored; review and explicitly configure them again. Producer RMSE is not
a measurement of the manually adjusted pose. The legacy terrain-relative and
provider-specific height offset workflow is unavailable for survey packages;
legacy non-survey scenery retains its existing calibration workflow.
Noncanonical placements must be restored before portable v2 export. Native
remote 3D Tiles corrections are not part of this local ENU survey contract.

The shared synthetic reference `test/fixtures/scenery/survey_positioning_reference.json`
contains independent PROJ topocentric inverse coordinates, nonzero local
origins, known 10/20/6 m dimensions, elevated, high-latitude and antimeridian
anchors. Regenerate with `python tool/scenery/conversion/survey_positioning_fixtures.py`
using the existing conversion dependencies. The Node test compares actual
Cesium axis correction and matrices against the references (1 micrometre
ECEF/distance tolerance), collision inverse transform (10 micrometres), and
provider-switch/preview/restore behavior. The Dart test checks bounds and
package placement with the same reference data. These tolerances quantify
numerical import-transform error only; they do not quantify photogrammetry
accuracy, GPU precision, source datum conversion accuracy or base-terrain
alignment. Independent physical survey checkpoint validation remains required.

### Unavailable geometry coverage at the antimeridian

Geographic fallback bounds run eastward from `west` to `east`. A wrapped
interval such as `179.9999` to `-179.9999` spans 0.0002 degrees, not
359.9998 degrees. The canonical full-longitude interval is `-180` to `180`;
identical meridians (including `180` to `-180`) describe zero longitude
width. The fallback clips the shortest wrapped longitude segment against the
latitude band and eastward interval. RF expands the interval by the existing
Fresnel padding before testing coverage; if the expanded span reaches 360
degrees, it covers all longitudes but still respects the padded latitude band.

Unavailable collision-relevant scenery affects local paths, including either
side of the dateline, without invalidating unrelated paths. RF with missing
or invalid catalog bounds remains uncertain when RF relevance is not explicitly
disabled. Collision availability retains the existing policy: a missing catalog
region does not invent a global collision exclusion; the local collider and
other existing collision readiness checks are unchanged. These bounds are
conservative availability hints, not measured mesh intersections or terrain
clearance guarantees. Regression tests exercise the actual scenery manager in
`test/js/scenery_custom_collision.test.cjs`.

### Swiss survey building identity replacement (0.21.13)

The optional survey `buildingFeatureIds` list (1–1024 unique canonical uppercase UUID strings) declares whole imported source building identities from the qualified official Swiss regional converter. The package requires `minimumAppVersion` of `0.21.13` or newer. Active building feature rules must be a subset of this list, with provider `swisstopo` and property `UUID`; arbitrary EGIDs or property names are not permitted. The runtime hides only corresponding source features while original survey placement, ready visible models and physical collision assets are available. The rules never imply geographic coverage and cannot activate terrain replacement. Disabling or moving the scenery restores base features; replacement settings can reload declared package IDs after original placement is restored. Package integrity checks are not proof of authenticity or survey accuracy.
