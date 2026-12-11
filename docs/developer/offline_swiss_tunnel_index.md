# Swiss tunnel catalogue and build pipeline

The app bundles a generated Swiss OSM tunnel index in
`web/data/tunnels/ch_tunnels_v1.json`. The committed asset is a real, nonempty
catalogue, not the builder's placeholder. Verify it before packaging a release:

```sh
python tool/data/build_ch_tunnel_index.py --verify
```

## Rebuild the catalogue

This is a developer/release step. The app does not download a country-wide PBF
onto a user's phone.

```sh
python -m pip install "osmium>=4,<5"
python tool/data/build_ch_tunnel_index.py --download
python tool/data/build_ch_tunnel_index.py --verify
flutter pub get --enforce-lockfile
flutter build apk --release
```

`--download` reads the Geofabrik Switzerland PBF and caches it under the developer's
home `.cache/fpvmanager`. The PBF is not included in the app; only the compact JSON
index is bundled through `pubspec.yaml`. A cached PBF is reused. For a new extract,
provide a newly downloaded file with `--pbf path/to/switzerland-latest.osm.pbf` or
explicitly replace the cached file before rebuilding. Download size varies.

The Windows builder chooses a supported disk-backed `sparse_file_array` location
index, falling back to `flex_mem`. Each PBF pass runs in a separate worker
process; the parent cleans up its scratch index only after that process exits.
This avoids Windows file-sharing errors from native handles retained by pyosmium.
Only one scratch index is needed at a time; a failed worker leaves the existing
catalogue unchanged. If disk-backed indexing still fails locally, retry with
`--location-index=flex_mem` and adequate free RAM. The manual **Prepare Swiss
tunnel and bridge offline indices** CI workflow can also produce an artifact for release
preparation; it is not an automatic app update.

## Building-passage exclusion

Regenerate the bundled catalogue after updating the classifier. The builder now
writes `classificationPolicy: classified-cross-sections-v2` with a bounded
`routeAttributes` map keyed by original OSM way ID. `--verify` rejects the old
catalogue until rebuilt from its original PBF. The legacy catalogue remains
readable at runtime; do not relabel it or invent missing original attributes.

Explicit building passages, arcades, colonnades, corridors and culverts are
excluded from tunnel generation. Covered ways and avalanche protectors may
remain visible in the catalogue but do not generate closed tubes. Short
ambiguous legacy bores and non-motorized ways without explicit underground
classification require natural terrain cover before a schematic floor is
lowered. A negative OSM layer is not an absolute elevation. Genuine short
underground passages can be deferred if natural terrain evidence is inadequate.
Official in/on-building classes remain excluded. All exclusions apply to
automatic and manual synthetic geometry, not to explicitly imported meshes.

## Dimensions and source quality

- The v2 index retains physical and legal height/width tags, mapped width,
  lanes/tracks, transport type, location/layer and shape. The online tagged
  fallback uses the same parser. Metric, centimetre and feet/inch values are
  supported; ambiguous lists are not interpreted as a single measurement.
- Explicit physical dimensions have priority, mapped way width and official
  swissTLM3D road classes are estimates of carriageway width, not wall spacing.
  Legal restrictions are labelled estimates, never surveyed interior dimensions.
  Missing values use transport-specific defaults; unsupported physical sizes
  are deferred instead of narrowed to fit the model budget.
- Connected ways may use different section dimensions. Rendering, collision,
  portal clipping and tunnel queries consume the same section model. Rectangular
  and vaulted profiles are supported; circular tags are approximated by vaults.
  Explicit measured section/mesh models can use the existing import workflow.
  Open galleries and culverts do not yet have their own 3D generators.
- The official fallback reads swissTLM3D object/road class attributes (see the
  [swissTLM3D product and object catalogue](https://www.swisstopo.admin.ch/en/landscape-model-swisstlm3d)).
  No surveyed national tunnel cross-section dataset is bundled. The actual
  road grade and clearance remain unverified even when source tags exist.
- Network failures use per-source backoff; recent same-area successful results
  may remain available for up to 30 minutes without refreshing their age.

## Data and runtime behavior

- Only road/rail ways explicitly tagged as tunnel or covered ways are
  included; ordinary roads are not inferred to be tunnels. Connected road/bridge
  approaches are retained as portal-height evidence. Source coordinates, way IDs,
  types and the catalogue's snapshot metadata remain available.
- The spatial index returns at most 160 candidate routes for a viewport and marks
  truncated results incomplete. A valid catalogue, including an empty local query,
  avoids live tunnel lookup. Missing, invalid or placeholder assets are reported;
  the legacy online fallback may then query external services.
- Render budgets govern resident automatic tubes separately from discovery:
  Quality 96, Balanced 56, Performance 16 and Compatibility 10. Unsupported height
  or geometry evidence can produce fewer models; a positive axis count does not
  guarantee a visible or flyable tube.
- Connected ways, original portal anchors and underground junctions stay linked
  through long-tunnel handoffs. A rendered window has at most 96 sections and
  2.2 km length; adjacent windows overlap. The active corridor remains available
  while its replacement is prepared. Source catalogue coverage is not a survey.
- The user enables models under **Karte & Ansicht → 3D & Licht → 3D-Tunnel
  automatisch laden**. Catalogue search, model import and diagnostics are under
  **Tunnel tools** and **Tunnel status & data**. The retired surface-axis overlay
  and schematic surface exploration switches are no longer exposed.

Terrain-derived approaches, bridge profiles and slope-aware cutouts improve
simulated entrances. Source-derived widths and heights remain schematic where no independent survey is available; portal positions and interiors remain estimated. Exact collision against a generated tube is not a real clearance
measurement. See [architecture](architecture.md) and [renderer fixtures](cesium_assets.md)
for the visual/collision tests; [performance](performance.md) describes bounded
background work and device-measurement limits.

## Validation and provenance

```sh
python -m unittest discover -s test/tool -p "test_build_ch_tunnel_index.py" -v
node --test test/js/*.test.cjs
flutter analyze --no-pub
flutter test --no-pub
```

The source is the [Geofabrik Switzerland extract](https://download.geofabrik.de/europe/switzerland.html)
of OpenStreetMap. Preserve `web/data/tunnels/ODBL_NOTICE.txt`: data © OpenStreetMap
contributors, extract © Geofabrik, derived database under ODbL 1.0. This dataset is
separate from Apache-2.0 application code and from independently licensed swisstopo
products. See [map sources and attribution](../user/map_sources_and_attribution.md).

`snapshotDateUtc` records the local source-file modification time. It is not a
certified survey or per-tunnel revision date. Rebuilding from an updated extract
can change coverage; record the catalogue shipped with each release.


## Swiss bridge catalogue (0.21.18+139)

The bridge builder reuses the exact same downloaded PBF cache. Before packaging:

```sh
python tool/data/build_ch_bridge_index.py --download
python tool/data/build_ch_bridge_index.py --verify
```

The first preview ships an explicitly ungenerated placeholder; replace it with the
real generated `web/data/bridges/ch_bridges_v1.json` and commit the generated
ODbL database. Never commit the raw PBF. The manual infrastructure workflow
produces separate tunnel and bridge artifacts. Runtime loads the bridge catalogue
once on demand (20 MiB input limit, matching the offline web asset limit), spatially indexes candidate axes and mapped
supports, and prefers local discovery. A missing catalogue is diagnosed and the
existing online fallback remains available. XML test fixtures are not production
catalogues. The snapshot timestamp records local source file mtime; source bytes
are identified by SHA-256. OSM is not evidence of absolute deck elevation.
Native classified deck observations and explicit height estimates retain their
existing checks; the offline index does not replace or download the native 3D
bridge deck. Inspect `FPVManager.bridgeProviderObservation()` in the Cesium
console. The experimental infrastructure datum switch is separate from the
nationwide building/vegetation switch until the provider has been qualified.
