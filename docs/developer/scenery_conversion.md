# External geospatial and photogrammetry conversion

The developer CLI at [tool/scenery/conversion](../../tool/scenery/conversion)
creates a complete [scenery package v1](scenery_package.md) from trusted local
files. No reconstruction or Python dependencies enter the mobile app. No
provider streaming service or cache is used, and the tool never downloads
source data or PROJ grids automatically. Do not use this developer tool as a
public upload service: the native geospatial/image/mesh parsers process trusted
inputs only. The existing app package validator remains the import boundary.

## Install and reproduce the synthetic example

Python 3.13 is the reference interpreter; a separate virtual environment is
recommended. The tested Python library versions are in
[requirements.txt](../../tool/scenery/conversion/requirements.txt). Install on
Windows from the repository root:

```powershell
python -m venv .venv-scenery
.\.venv-scenery\Scripts\python.exe -m pip install -r tool/scenery/conversion/requirements.txt
.\.venv-scenery\Scripts\python.exe tool/scenery/conversion/convert.py tool/scenery/conversion/examples/open_wall.json open-wall.fpvscenery
```

On Linux replace the interpreter path with `.venv-scenery/bin/python`.
The output must not already exist and its parent directory must exist (use a
local hardlink-capable filesystem, e.g. NTFS). Both the synthetic CityGML file
and recipe are CC0-1.0 test data. They describe a 10 m by 6 m wall with a 2 m
by 2 m aperture, not a real building. The wall is geographically anchored
near longitude 9°, latitude 47.85334°. Expected surface area is approximately
56 m², with eight triangles; the projected UTM scale is correctly transformed
to local metres. The small reference archive in
[test fixtures](../../test/fixtures/scenery) is an independently checked-in
output for the Dart import test. Repeated conversion within the same library
and data environment is deterministic. Different GDAL/PROJ/GEOS builds can
change the tessellation or transformed coordinates; no cross-platform
bit-identical promise is made. Keep the recipe, source files, dataset edition,
source SHA-256, dependency versions and datum grid versions for reproduction.

In FPVManager: Manage scenery → Import scenery package → select file → review
license → confirm → enable after checking placement. Test a collision at the
wall and passage through the opening. The reference frame is absolute WGS84
ellipsoid, not a terrain-relative height. The base terrain/imagery still
requires its own available source; package import does not create a basemap.

## Library choices

| Library / tool | Purpose and decision |
| --- | --- |
| NumPy / existing FPC builder | Local mesh arrays, exact attribute welding, median BVH, existing FPC1 format |
| pyproj / PROJ | Strict horizontal and compound CRS transformations; require installed best-operation grids |
| lxml / Shapely 2.1+ | No-network XML and constrained polygon triangulation, including concave outlines and holes |
| Rasterio / GDAL, Pillow | Georeferenced DEM and orthophoto pixels, texture resampling, embedded PNG/JPEG |
| laspy + lazrs, SciPy | Read LAS/LAZ, bounded classified-ground triangulation |
| trimesh | Static mesh import with scene transforms and base-color UVs |
| Blender, MeshLab, CloudCompare | Optional external mesh cleanup, LOD authoring, interiors and review |
| COLMAP, Meshroom, OpenDroneMap | Optional external reconstruction, not mobile or CLI runtime dependencies |

PDAL is appropriate for large point-cloud clipping, classification and
reprojection before this tool. This initial tool uses laspy to avoid a hard PDAL
runtime dependency. The converter deliberately does not implement a generic
point-cloud-to-building or photogrammetric reconstruction algorithm.

## Recipe

A JSON recipe defines one package. Start from
[open_wall.json](../../tool/scenery/conversion/examples/open_wall.json).
`id`, `name`, `anchor`, `source`, `redistributionAllowed` and `visual` are
required; optional `description`, positive `revision`, `lods`, `collision`,
`replacementEnu` extend it. `anchor` is `[longitude, latitude, WGS84 ellipsoid
height in metres]`. An arbitrary but nearby ellipsoidal anchor is valid: source
coordinates are transformed to absolute ECEF before subtracting the anchor.
It is not an instruction to place source vertices at that height.

Every input object has `type`, `path` (relative to recipe directory or local
absolute path), `crs`, `vertical`, `author`, `license`, `attribution`, and an
explicit `redistributionAllowed: true`. The package has its own aggregate
source author/license/attribution and optional safe HTTPS URL. Individual
credits and CRS/vertical declarations are appended to the attribution; too
long an attribution fails rather than dropping credit. Ensure all licenses
are compatible with the actual derivative and redistribution. A true flag is
not proof of permission. Keep download/caching-restricted sources outside
complete packages and use the existing reference-only export in the app.

`visual` is a list of compatible data sources merged into GLB primitives in
a single common frame; `lods` maps `low`, `balanced`, `high` to independent
lists in the same frame; `collision` is a list of lists, each inner list
produces a separate FPC1 collider. Visual and physical sources are entirely
independent. For an interior, include a separate local mesh for the interior
in the appropriate visual and collision lists. Do not merge an uncut original
wall with a replacement wall containing a new opening: both would remain
physical. The converter does not automatically boolean-subtract or deduplicate
coincident surfaces from distinct source meshes.

### Coordinate references and control points

All projected data stays float64 through the source-to-WGS84-to-ECEF-to-local
ENU transform; float32 only after subtracting the anchor. The local basis
matches the current Cesium renderer (normal at the ECEF anchor). Geometry is
quantized to a binary millimetre lattice (1/1024 m) before export to eliminate
submillimetre noise and ensure stable GLB bound encoding; at long local
baselines float32 spacing is larger. The package format has no runtime
coordinate transformations beyond the anchor and identity rotation/scale.

- `vertical: "ellipsoidal"`: `crs` is the source horizontal CRS; the third
  coordinate must already be **WGS84 ellipsoid metres**, not arbitrary source
  ellipsoid heights or AMSL. `axisOrder: "xyz"` is easting/northing/height or
  lon/lat/height for GML, `"yxz"` explicitly swaps the first two coordinates.
- `vertical: "compound"`: use an explicit compound CRS, for instance
  `EPSG:25833+7837` for ETRS89/UTM 33N + DHHN2016 height. A true 3D geographic
  CRS is also accepted. Install the appropriate grid files locally in PROJ's
  search path. Missing best-operation grids, unknown or ballpark transforms
  fail rather than silently interpreting orthometric heights as ellipsoid.
  PROJ network access remains disabled. Verify datum edition, units and
  operation accuracy with independent surveyed control points.
- `crs: "LOCAL_ENU"`, `vertical: "local"`: explicitly set
  `alreadyAligned: true` for known metre coordinates relative to the anchor,
  or supply `controls` with at least three non-collinear pairs of
  `{"local":[x,y,z], "wgs84":[lon,lat,h]}`. A proper 3D similarity transform
  estimates scale, rotation and translation, rejecting RMS residual >0.5 m.
  Control coordinates are in the source's selected axis convention after any
  mesh axis conversion. RMS is fit error, not independent absolute accuracy.
  Include additional surveyed check points and review their errors manually.

Imported local meshes may specify `axisConvention: "enu"` (default, source
x=east, y=north, z=up), `"cesium_gltf"` (source x=north, y=up, z=east), or
`"y_up_east"` (source x=east, y=up, z=south). Choose this based on source
metadata, not filename. Generated GLB coordinates are `(north, up, east)`
so Cesium's default axis correction yields ENU; FPC1 stores ENU directly.

### CityGML LoD2

Set `type: "citygml"`, `path` to a CityGML 1/2 GML file containing explicit
LoD2 `gml:Polygon` surfaces and 3D LinearRing `pos` / `posList` elements.
Local ID references are resolved, external XLinks and DTDs rejected.
Constrained polygon triangulation preserves inner rings and concavities;
nonplanar (>0.10 m) or invalid polygons fail. GML 3.2/CityGML 3, curved
surfaces, arbitrary appearance/texture themes and fully semantic conversion
are not supported. Preprocess them with appropriate CityGML tools and inspect
results before converting. LoD2 roofs and walls are generalised geometry,
not measured interior structure. Do not infer flyable openings from a façade
texture; author them as actual mesh geometry.

**Real-world candidate: Brandenburg LoD2.** The [LGB product page](https://geobasis-bb.de/lgb/de/geodaten/3d-produkte/3d-gebaeudemodelle/)
and [metadata](https://geoportal.brandenburg.de/detailansichtdienst/render?url=https%3A%2F%2Fgeoportal.brandenburg.de%2Fgs-json%2Fxml%3Ffileid%3D0414a37a-a749-4ee6-9f59-a41226919c58)
identify CityGML, EPSG:25833 and DHHN2016, with attribution `© GeoBasis-DE/LGB,
dl-de/by-2-0, Daten geändert`. Use the official download for a small area in
Rüdersdorf or another test site and verify the downloaded edition, CRS,
axis order, license and extent. The [PROJ grid](https://cdn.proj.org/de_bkg_gcg2016.tif)
is required for the DHHN2016-to-ellipsoid operation in the tested PROJ build;
install it locally and verify the transformation. Start from the [Brandenburg recipe template](../../tool/scenery/conversion/examples/brandenburg_lod2.json),
place your locally cropped file alongside it as `lod2.gml` (or change the
paths), review the declared `EPSG:25833+7837` / `compound` reference and
credits/rights. Choose a nearby anchor and your own ID/name. Then run:

```powershell
python tool/scenery/conversion/convert.py tool/scenery/conversion/examples/brandenburg_lod2.json brandenburg-lod2.fpvscenery
```

No automatic source download is included. Crop to a small
building group first and review the LoD2 surfaces against photographs and
control points. Real-dataset conversion and device acceptance remain unverified. Do not redistribute the existing BKG test streaming service cache.

### LAS/LAZ and DEM

For LAS/LAZ choose `type: "las"`, declare header CRS, `groundOnly: true`,
and `maxEdgeM` (0–100 m, exclusive of zero). Input must contain classification
2 (ground). XY Delaunay plus edge threshold produces a 2.5D ground TIN;
classification is not performed and narrow voids can be bridged. It is not
appropriate for walls, ceilings, multilevel interiors or overhangs. Crop and
classify using PDAL or CloudCompare before conversion; inspect the result.

For GeoTIFF select `type: "dem"`, declare the horizontal/vertical CRS and
optional integer `stride` (1 = all samples). Raster cells are triangulated at
pixel centers; missing/NoData samples prevent cells from being filled, including
across coarser stride blocks. A `low` LOD can use stride 4; a `balanced` LOD
stride 2; a `high` LOD stride 1. The endpoints of rows/columns are retained.
Choose collision mesh resolution independently; terrain replacement remains
disabled until separately calibrated with the existing replacement workflow.

Use an optional cropped byte RGB GeoTIFF as `orthophoto` with an
`orthophotoSource` object (`author`, `license`, `attribution`,
`redistributionAllowed`). UVs are mapped using the two actual CRS transforms
and raster geotransforms; the orthophoto must cover the mesh. `textureMaxSize`
(1–4096 pixels) controls resampling per LOD. Alpha in an RGB(A) orthophoto is
not used; the workflow expects valid RGB coverage. Orthophotos and DEMs are
not building interior textures. In QGIS or GDAL crop the input GeoTIFF to a
small window before running the converter. Do not merely assign a new CRS or
vertical datum without reprojecting and checking the data.

### Photogrammetry and manual interiors

Use rights-cleared imagery with sufficient overlap, calibrated cameras and
control points. Retain original images, alignment reports and processing
settings; the source license and privacy requirements apply to derivatives.

1. COLMAP: run feature extraction, matching and sparse mapping, then image
   undistortion, dense stereo and fusion. Use the mesh stage or an external
   mesh/texture authoring tool. Export a static triangle mesh (OBJ/PLY etc.)
   plus its authorized texture. COLMAP's reconstruction frame is usually not
   a geographic CRS; align with known controls.
2. Meshroom: build the camera/SfM, dense reconstruction, meshing, filtering and
   texturing graph; export the final textured mesh and keep the source graph.
   Validate axes, scale and texture seams.
3. OpenDroneMap: process images with verified GCPs and appropriate camera
   metadata; export the georeferenced DSM/orthophoto or the textured model.
   Check the actual model's CRS, height reference and any offsets before use.
   The raster adapter can process a cropped DSM/DTM; overhangs require a mesh.
4. In Blender/MeshLab/CloudCompare, remove floaters, build separate wall/deck/
   stair/roof collision geometry, retain open portals and windows. Avoid voxel
   remeshing/hole closing on the physical geometry. Export explicit Low and
   High visual alternatives in the same frame using validated simplification
   and texture downsampling. For interior replacement remove any original
   collision surface in the passage. Run the tool separately from Blender;
   no device reconstruction is needed.

Use `type: "mesh"` for static OBJ, PLY, STL, GLB or glTF from these tools.
Scene node transforms are flattened. Base-color textures with UVs are embedded
as JPEG (or PNG for alpha); non-textured geometry is neutral unlit. Vertex/face
colors and extra material maps are not faithfully retained (explicit
`allowUntextured` / `allowBaseColorOnly` options where applicable). Review
complex appearances and multi-material photogrammetry in external tools;
full PBR, material semantics and animation are outside scope. External
texture resources must be local authorized source files. For generic meshes,
LOD geometry simplification is deliberately externally authored rather than
an automatic topology-changing operation. Exact vertex attribute welding,
unused/degenerate removal, local coordinates and indexed triangles produce
compact canonical GLB without altering openings beyond the stated resolution.

### Compression, bounds and limits

Draco (`KHR_draco_mesh_compression`) reduces geometry transfer but introduces
decoder work; Meshopt (`EXT_meshopt_compression`) supports fast decode and
GPU-oriented data layouts; KTX2/Basis (`KHR_texture_basisu`) reduces texture
transfer and potentially GPU memory. These extensions are rejected by the
current managed GLB validator. Evaluate decoder support, peak memory and
browser/mobile compatibility separately before enabling them in the portable
format. The current tool uses indexed uncompressed geometry and embedded
JPEG/PNG (and ZIP STORE), never emits unsupported compression extensions.

The converter derives geographic bounds from asset local bounds, writes the
versioned package manifest and checksums, and optionally converts exact
`replacementEnu` polygons (arrays of `[east,north]` local metre vertices) to
WGS84 building replacement regions. These are manually supplied reviewed
footprints; never cut an entire bounding box by default. Building replacement
requires collision geometry. Terrain cut regions require the app's existing
seam and physical-ground validation and are not generated here.

Caps: 512 MiB per trusted input file, 4 million DEM pixels, 500k LAS/LAZ points,
2 million vertices/triangles per output mesh, 2 million entries per GLB
accessor (maximum 666,666 indexed triangles per primitive), 4096 px textures, local geometry
within 100 km of its anchor, 128 MiB decoded visual estimate, 16 independent
colliders and a 64 MiB total `.fpvscenery` package. Limits are not a guarantee
of peak conversion memory. Crop and split large datasets into multiple
independent packages before conversion. Source file parsing/cleanup can use
more RAM than the output; run on a suitable desktop. No runtime setting or
existing renderer code is changed.

## Verification and acceptance

```powershell
python -m unittest discover -s test/tool -p test_scenery_conversion.py -v
flutter test test/features/scenery/scenery_conversion_fixture_test.dart
```

The Python tests exercise projected-to-local precision, control point
alignment, CityGML triangulation/openings and local XLinks, ZIP/sha256 and
reproducibility, raster LOD and texture creation, external mesh conversion and
explicit rights checks. The generated FPC is checked with the real JS collision
parser and RF path tests. The LAS/LAZ test requires laspy/lazrs; the dedicated
CI job installs those dependencies. The Dart test opens a generated package
using the actual app importer. Hardware and real public dataset import must
still be verified, including georeferencing, visible textures, independent
collision/LOD and license display on Windows and Android. No performance or
accuracy results from real devices or public datasets are claimed here.

## Regional official-data preparation (experimental)

`python tool/scenery/conversion/regional.py --help` exposes a four-stage
workflow. It runs exclusively on a developer computer, not in the app.
Discovery uses the locally generated Swiss source registry and STAC API v1;
no rendering tile requests or automatic bulk downloads occur. Acquisition is
explicit and requires a reviewed download plan. The offline build consumes
pinned local files. It emits a v2 scenery package, a separate building RF JSON
region, optional clipped rasters, a saved recipe and a checksum-bound report.
The package remains subject to the existing native import validator.

### Reproduce without network access

Install the conversion requirements including Fiona/OpenFileGDB as described
above. From the repository root:

```powershell
.\.venv-scenery\Scripts\python.exe tool/scenery/conversion/regional.py build tool/scenery/conversion/examples/regional_synthetic.json regional-test-output
```

The two source buildings are artificial CC0 fixtures, not Swiss survey data.
Import `regional-synthetic.fpvscenery` through Manage scenery; separately
import `regional-synthetic.rf.json` through the experimental building RF
section. The RF region has a reviewed synthetic interior rectangle. To test
RF by itself, leave the overlapping scenery disabled. The existing custom
scenery overlap handling conservatively suppresses overlapping RF proxies;
it does not yet map EGIDs to FPC components. The exported RF region is still
session-bound; persistent tiled RF storage and automatic live acquisition
are not implemented.

### Regional building appearance and vertical-datum comparison

Regional builds default to `buildingAppearance: "lit"`: rough, non-metallic
PBR materials, flat face normals and deterministic, inclination-based roof
and facade colours. Orthophoto-derived colours, when explicitly selected,
are applied only to estimated roof surfaces. This is decorative classification,
not surveyed construction-material metadata. No windows or new openings are
created. Existing generic textured/unlit mesh exports are unchanged. Use
`buildingAppearance: "legacy"` to reproduce the previous unlit regional
style. For regions with at most 25,000 detailed triangles, the low visual LOD
references the same detailed GLB to preserve roofs. Larger regions retain the
bounded simplified envelope LOD. Collision and RF geometry are independent
of these visual settings. To update an already installed package, retain its
ID and increment the recipe's package `revision`; build into a new directory.

Do not shift a qualified ellipsoidal scenery anchor to match an unverified
streamed terrain surface. Compare terrain-only heights at the **same**
coordinates using the explicit developer diagnostic:

```powershell
python tool/scenery/conversion/compare_swiss_terrain.py --lon 8.179810 --lat 47.387235 --rendered-height 405.2 --live
```

The command verifies the installed LN02 grid, performs one bounded official
point-height request, records its raw response and computes the ellipsoidal
reference locally. The point-height response is interpreted as LN02; this
assumption is explicit in the report. Alternatively pass `--ln02-height`
with an independently known ground height instead of `--live`. The comparison
reports both residuals and a tentative point-level match within 3 m. Repeat at
several nearby open-ground points and record the actual active terrain provider
and whether terrain is prepared offline or streamed. A point match is not a
provider-wide datum certification. No offsets, replacement regions, terrain,
collision or RF state are changed by the diagnostic. A display label alone is
not proof of the provider's vertical reference.

### Official acquisition

Use `area: {"centerRadius":[lon,lat,radiusMetres]}` (up to 250 m),
`area: {"bbox":[west,south,east,north]}` or
`area: {"polygon": {"type":"Polygon","coordinates":[...]}}`.
An explicit nearby `anchor: [lon,lat,ellipsoidHeightM]` is required for build.
The single-package area limit is 200,000 m² and 650 m per projected axis;
large regional partitioning belongs to the later regional storage work.

The `datasets` list uses registry keys `buildingDownload3`,
`buildingDownload2`, `terrainRaster`, `satelliteRaster`, `tlmDownload`.
Discovery requires only `area` and the dataset `key`. Optional `datetime`,
full-match `itemPattern` and `assetPattern` narrow the candidates. Discovery
is metadata-only, does not certify usage rights, and returns a schema-2
candidate plan (including item ID, dates, footprint bounds, format and
available size/checksum). It does not select a preferred edition or format.

The first real reference example deliberately uses a 150 m radius around
8.2 E, 47.4 N in Aargau and the 2024 tile `1090-13`, reported by an actual
STAC query on 2026-12-05. The annual aggregate archives and older tile
editions are excluded by the exact item filter. Building inventory inside
the smaller AOI, actual file size and FileGDB schema remain to be checked.

Activate the scenery virtual environment before **every** stage, including
discovery and acquisition. Use new output paths or explicitly remove obsolete
reports; the tools never silently overwrite existing outputs.

```powershell
.\.venv-scenery\Scripts\Activate.ps1
$examples = "tool/scenery/conversion/examples"
python tool/scenery/conversion/regional.py discover "$examples/aargau_reference_discovery.json" aargau-plan.json
Copy-Item "$examples/aargau_reference_acquisition_review.json" aargau-review.json
code aargau-review.json
```

Read the official OGD terms and review the exact asset URL against the
candidate plan. Enter the actual licence review date and set `downloadAllowed`
to true only after review. The review is bound to the same area and exact
selected URLs; it does not require a final adapter, anchor, source edition
or redistribution approval. Do not select multiple asset formats or overlapping
historical editions. The following commands are separate opt-in stages:

```powershell
python tool/scenery/conversion/regional.py acquire aargau-plan.json aargau-acquired.json --cache regional-cache --review aargau-review.json
python tool/scenery/conversion/regional.py inspect aargau-acquired.json aargau-schema.json
Copy-Item "$examples/aargau_reference_recipe.json" aargau-recipe.json
code aargau-recipe.json
```

Store working files under `scenery-references/<region>/` (see the
[local reference workspace](../../scenery-references/README.md)); raw source
archives, local reviews, plans and generated packages are excluded from Git.
Keep external backups of reviewed recipes and reports. Existing acquisition
reports use absolute cache paths: if relocating a cache, rerun acquisition
with the original plan and review and a new report filename to verify/reuse
the local files, then regenerate any locked recipe.

`inspect` rehashes local files and reports FileGDB layer names, geometry
schema, fields, CRS and feature counts without guessing the complete building
layer or performing a coordinate transformation. Fiona 1.10.1 may report
OGR geometry code 2147483648 (unknown with Z flag) as a missing schema key.
The inspection-only fallback reports `Unknown 3D`, `geometryStatus:
unclassified` and the original code; it does not qualify that layer for
mesh conversion or assume it contains a supported polygon/solid. Complete the recipe using
this evidence and independently qualified reference coordinates. Supply the
actual edition per item in `editions`, and an explicit boolean decision per
dataset in `redistributionAllowed`. A negative decision is supported for
recipe locking but cannot produce a portable FPVScenery package under the
existing package contract. Unknown ellipsoid anchor height is deliberately
left null in the example. Only after review and adapter qualification:

```powershell
python tool/scenery/conversion/regional.py recipe aargau-recipe.json aargau-locked.json --acquired aargau-acquired.json
python tool/scenery/conversion/regional.py build aargau-locked.json aargau-output
```

For the inspected Aargau FileGDB, use the dedicated preparation command instead
of manually completing the anchor and checkpoint fields. The official solid
model stores building bodies and roof overhangs separately; the first reference
uses `Building_solid` only, with `UUID` as the feature identity. EGID and
GEBAEUDEEINHEIT are retained in the inspection report, not assumed unique mesh
identifiers. Separate roof overhangs are not imported yet. The local inspector
reads actual XYZ faces intersecting the reviewed AOI and reports unsupported
geometry, missing/duplicate IDs and source height ranges. It does not certify
solid topology or survey accuracy. No additional building tiles are downloaded.

```powershell
$ref = "scenery-references/aargau-1090-13"
python tool/scenery/conversion/qualify_swiss_reference.py "$ref/acquired.json" "$ref/locked.json" --report "$ref/qualification.json" --install-grid --live-reframe --approve-redistribution
python tool/scenery/conversion/regional.py build "$ref/locked.json" "$ref/output"
```

Run these commands separately, proceeding only on success. Use
`--approve-redistribution` only after reviewing the source terms. To examine
actual feature geometry without any network access or creating a recipe, use
`--inspect-only` instead of the three approval flags, and a fresh report path.
The optional grid installation uses the same pinned CHGeo2004 LN02 GeoTIFF
and SHA-256 as the bundled offline terrain grid. A mismatching existing file
is not overwritten. The explicit live step compares three non-collinear local
reference positions with swisstopo REFRAME (`ln02tobessel`, then `lv95towgs84`),
recording the responses. The offline PROJ transform must agree within 0.5 m.
The anchor is the projected AOI centroid with a height derived from the median
source minimum height, converted to ellipsoidal height. It is a numeric origin,
not a ground survey. Reference calculations are not independently surveyed
building checkpoints; the package continues to report unverified accuracy.
The locked recipe records the source hash, reference checks and grid digest;
the offline build rechecks these. Coverage and replacement remain disabled
until reviewed. The initial solid-body package intentionally excludes roof
overhangs and retains the globe terrain. The build fails on unsupported faces
rather than substituting flat buildings; it identifies failing surface meshes
by UUID. The RF envelope remains an estimate. Existing output files are never
silently overwritten. If preparation fails, read the qualification report and
use new output filenames for the next attempt.

Review `aargau-plan.json` before acquisition. Legacy schema-1 plans retain
their earlier strict redistribution/edition gate; rediscover to use the new
review workflow. STAC pages are bounded to 16 per
collection, 512 items overall and 64 selected assets. The downloader allows
only official HTTPS `data.geo.admin.ch/<collection>/...` files, without
redirects or URL credentials. It downloads sequentially, caps a source at
512 MiB and total acquired bytes at 1 GiB, uses a 30 s socket timeout and
15-minute streaming deadline per asset. Strong ETags and Range/If-Range
permit resumable transfers; otherwise restart. A file is published only
at the expected length with a SHA-256 digest; STAC SHA-256 multihash is
checked when present. Unsupported checksums fail closed. Reused files are
rehash-checked; URL-identical tiles are acquired once per plan. A local
checksum alone does not establish source authenticity. Cache files and
reports are developer artifacts, not distributable app assets.

The `adapters` object in the recipe maps each selected dataset key to
its reviewed local conversion parameters. The `recipe` command copies the
acquisition paths, SHA-256, date, URL, item ID, asset name and source rights
into the locked recipe. For manually prepared files, specify `buildings`
and optionally `rasters` directly; see the synthetic recipe. Each local
source requires exact SHA-256, original source reference and review fields.
A manually provided source may lack a known acquisition date; do not invent
one. The locked recipe uses the original resolved acquisition file paths;
relocation requires updating paths while retaining hashes.

### Source adapters and height validation

- `geometryMode: "footprint"`: Fiona reads local GeoJSON/GPKG or ZIP with a
  single FileGDB; specify `layer` when applicable, `idField`, `baseField`,
  `roofField` and explicit horizontal CRS/vertical mode. These fields must
  represent absolute source heights, not building height relative to ground.
  Closed simplified prisms preserve concave outlines and holes. A single
  Polygon or single-part MultiPolygon is supported; multipart footprints
  require preprocessing. Missing heights or conflicting IDs fail, not guess.
- `geometryMode: "surfaces"`: one building per feature with explicit planar
  PolygonZ/MultiPolygonZ faces. Select the complete building layer, not only
  a roof layer. Closed three-vertex faces are exported directly, preserving
  vertex order, including valid faces below 1 cm². The existing binary
  millimetre mesh lattice remains unchanged. Only zero-area triangles and
  collapsed triangles of at most 1 cm² are omitted; counts and area are
  recorded in `surfaceDiagnostics`. Such cleanup disables confirmed coverage
  and replacement. Invalid polygons and meaningful collapsed faces fail.
  Use `build <recipe> <output> --diagnostics <new-json-file>` to retain
  bounded face-index and source-coordinate diagnostics even on failure.
  The reader rejects unsupported/nonplanar surface types; actual
  Swiss multipatch/solid, separate-component and CityGML tile mapping still
  needs provider-specific validation. The existing `convert.py` CityGML/OBJ
  adapters remain available for manual local preprocessing. Do not silently
  flatten 3D source surfaces to 2D. Intersecting whole buildings are retained
  rather than cutting open walls at the selected polygon boundary.
- `crs: "EPSG:2056+5728"`, `vertical: "compound"` for verified LV95/LN02;
  `EPSG:2056+5729` for LHN95. Install the corresponding official PROJ grids
  locally. Each compound building source also needs `checkpoints` containing
  at least three non-collinear independently qualified `source` XYZ and `wgs84`
  lon/lat/ellipsoid XYZ pairs. The explicit REFRAME method checks software
  agreement only; field survey accuracy remains unverified. `checkpointToleranceM` defaults to 0.5 m, max 1 m. The build rejects
  missing best-operation grids or residuals outside the tolerance. A valid
  transform is not evidence of actual source survey accuracy.
- `rasters`: specify `kind` (`terrain`/`orthophoto`), `crs`, and for DEM an
  explicit `vertical`. Matching GeoTIFFs are clipped/mosaicked to the AOI
  with a mask; use `resolutionM` to coarsen, never upsample. No terrain mesh or
  imagery replacement is automatically activated. Clipped rasters are
  separate developer resources for the existing textured DEM converter.
  `orthophotoRoofColors: true` uses quantized sample colours on building
  primitives and includes the raster's source attribution; these are not
  surveyed façade materials or UV-mapped orthophoto textures. Synthetic
  deterministic palette is the default. TLM assets are retained as context
  sources only; no automatic 3D extrusion from TLM is performed.

The existing GLB and FPC encoders are reused with a canonical geodetic ENU
frame. The low visual LOD and RF model use conservative convex, flat height
envelopes (bounding rectangle if >8 hull vertices); neither adds physical
openings. Detailed visual and FPC geometry is stored separately. The region
is capped at 1,024 buildings and 250,000 detailed triangles; the existing
64 MiB package, 128 MiB decoded model, and RF 2 MiB/16,384-membership limits
remain enforced. Material colours do not influence RF, which defaults to
unknown material. An explicit `coverageConfirmed: true` is the operator's
inventory assertion; without it the survey AOI is also marked no-data.
Even with that assertion the RF rectangle must lie wholly within the AOI and
contain every proxy, otherwise coverage remains incomplete. Provide optional
`rfCoverageEnu` for a reviewed interior rectangle. Building replacement
candidates require `buildingReplacement: true`, confirmed inventory and
at most 24 exact convex footprints without holes wholly inside the AOI.
The candidates are not activated automatically. Terrain is preserved.

### Source permissions and open validation

Official product documentation: [swissBUILDINGS3D 3.0 Beta](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta),
[swissALTI3D](https://www.swisstopo.admin.ch/en/height-model-swissalti3d),
[swissTLM3D](https://www.swisstopo.admin.ch/en/landscape-model-swisstlm3d),
[STAC API](https://docs.geo.admin.ch/download-data/stac-api/overview.html),
[swisstopo OGD terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices).
OGD terms permit use/processing/distribution subject to attribution and
applicable conditions (e.g. ©swisstopo). Do not equate the STAC `license`
string or registry presence with permission. The [OBJ and terrain FBX samples](https://www.swisstopo.admin.ch/en/various-services-3d-geodata)
are explicitly offered for testing; do not include them in redistributable
packages without separate permission. Commercial/custom formats, raw source
archives, sample data and external grids are not bundled. The synthetic tests
exercise real GDAL FileGDB reading, planar surfaces, clipping, source hashes,
resuming HTTP and deterministic packaging; real official tile downloads,
independent Swiss vertical-control validation, app import and device
performance are still required before publishing real reference environments.

### Textured regional building appearance (developer experiment)

`prepare_regional_appearance.py LOCKED OUTPUT [--roof-solids]` creates a new
revision without changing the absolute anchor, building-source hashes or
coverage assertions. Use the most recent imported recipe as input. The
`textured` preset directly encodes the canonical mesh, flat PBR normals,
shared procedural plaster/window/shutter/ground-storey textures and roof-tile
textures. Doors and facade details are decorative, not measured. The original
`legacy` and `lit` modes remain available. A small region retains the detailed
visual model in the low LOD; larger regions use the existing envelope LOD.

To use real SWISSIMAGE roof pixels, discover `satelliteRaster` GeoTIFF assets
for exactly the locked AOI, review the exact asset URLs and source terms, then
use the existing `regional.py acquire` command. Select compatible tiles from
one imagery edition, not overlapping historical editions. Pass the verified
acquisition to `prepare_regional_appearance.py` with
`--orthophoto-acquired REPORT --approve-redistribution` only after explicit
rights review. The helper checks the asset identity, hash, dated edition,
AOI and LV95 RGB(A) schema; mixed SWISSIMAGE item years are rejected. The build stays offline. The regional atlas is
limited to the existing 4-million-pixel budget (minimum 0.2 m resolution in
the helper), and projected onto roof triangles using their real geographic
coordinates. Any triangle whose conservative pixel extent touches no-data or
falls outside the atlas uses a procedural texture instead. Orthophoto pixels
can contain shadows, oblique displacement or changes since the building survey.

Starting with app 0.21.9, the same clipped raster produces a separate
`orthophotoGroundLayer` resource (enabled by the appearance helper). A bounded
EPSG:4326 RGBA image preserves transparent invalid pixels and is carried in
an embedded-texture GLB. Cesium extracts the image and drapes it over the
active terrain; the carrier triangles are never rendered or collidable.
It is loaded and unloaded with the scenery, hidden after manual placement
changes, and placed below user-selected overlay layers. Failure retains the
base map and building visual assets. `orthophotoGroundDiagnostics` reports
image width, height, valid pixels and total pixels. `orthophotoState` and
`orthophotoError` in runtime diagnostics report loading/fallback. Disable
only the ground image with `orthophotoGroundLayer: false` in a new locked
recipe if the package or device memory budget is exceeded. The source raster
and roof textures remain available. No terrain/provider datum conversion is
performed by imagery. Larger AOIs automatically use coarser image resolution
within the existing pixel and package budgets.

`--roof-solids` is opt-in and uses only `Roof_solid` from the qualified Swiss
3.0 FileGDB, matched to selected `Building_solid` objects by
`GEBAEUDEEINHEIT`. Missing/unmatched units are counted; exact duplicate
triangle vertex sets are not appended. Zero-area triangles and faces that
collapse at the existing 1/1024 m mesh precision with at most 0.0001 m²
source area per triangle are omitted, as in the building surface pipeline.
Entirely collapsed optional roof objects are skipped and counted. Unsupported
geometry and larger collapsed faces still fail the build. Roof cleanup does
not modify physical coverage or base geometry. Added eaves are visual only until independently qualified for
collision and RF; the existing collision asset and RF sidecar remain unchanged.
No implicit building or terrain replacement is introduced. The report includes
`appearanceDiagnostics` and `roofDetailDiagnostics` for the generated result.
The latter counts removed triangles, removed source area, empty faces, skipped
roof objects and up to 64 samples with roof UUID, building unit and face index.
Use `build --diagnostics NEW_FILE` to retain roof diagnostics even on a failed
build; the regular output directory is only published on success.
The real source layer, texture orientation, lighting, possible coincident
surfaces and GPU memory/rendering require device acceptance testing.

Known pure swisstopo OGD regional packages keep `©swisstopo` on screen and
full source metadata in the Sources dialog. The generic import path retains
unknown/third-party notices on screen. The experimental LN02 live terrain
flag changes terrain only; streamed buildings and other infrastructure have
not been vertically qualified. Do not shift surveyed packages to compensate
for a potentially buried unqualified streamed model.

### Explicit Swiss identity replacement (0.21.13)

For a new revision of the locked Swiss regional recipe, set `identityBuildingReplacement` to `true` and increase `revision`. Preserve all acquired source paths and checksums; rebuild without network access. This opt-in is limited to qualified `ch.swisstopo.swissbuildings3d_3_0` `Building_solid` UUID sources with pinned LN02 grid and independent REFRAME comparison. Empty/collapsed source building faces, invalid/duplicate UUIDs or an excessive manifest fail the build. The converter retains complete detailed visual geometry for every LOD and declares exactly the included UUIDs in the survey metadata and enabled replacement rules. It does not claim full geographic coverage or enable terrain clipping. The report records `identityReplacementBuildings`. Optional `Roof_solid` visual details remain independent of the collision mesh. Existing packages do not gain replacement rights retrospectively; import the new revision and enable it.
