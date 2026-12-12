# Live LoS, modeled RF and GPS Rescue

This is an illustrative simulator model, not measured receiver telemetry.
Geometric terrain visibility and modeled RC/video reception are separate.

## Data flow

`LiveRadioController` receives aircraft/home telemetry, selects the configured
antenna position and schedules `LiveTerrainSampler`. The sampler uses the shared
`calculateRadioLink()` route kernel. `set-live-radio-result` carries geometry,
observation quality, generation/request IDs and expiry through the existing
[globe bridge](globe_bridge.md). The renderer's `rf_estimation.js` supplies
independent RC/video estimates; `simulated_failsafe.js` consumes only valid modeled
RC evidence. `free_flight.js` and `rescue_velocity.js` implement flight movement.
Changing the antenna location does not change GPS Rescue home.

## Scheduling and sampling

One request is active with at most the latest aircraft pose pending. Timeout,
provider generation, pause, respawn and disable guards release obsolete work;
older messages cannot replace newer observations. Expiring a displayed result
does not cancel a newer in-flight calculation. Timings use a monotonic clock.

| Horizontal distance | Coarse points | Refinement budget | Clear-coverage gap | Preferred refinement gap | Minimum tier interval |
|---|---:|---:|---:|---:|---:|
| 0–6 km | 256 | 384 | 16 m | 16 m | 200 ms |
| >6–15 km | 128 | 128 | 80 m | 40 m | 450 ms |
| >15–30 km | 96 | 96 | 165 m | 82.5 m | 850 ms |
| >30–50 km | 96 | 96 down to 64 | 300 m | 150 m | 1500 ms |

Speed-dependent scheduling uses estimated end-to-end pose-to-publication
turnaround (not just terrain request time) to prioritize fresh current-pose
profiles up to 50 km. Renderer pose capture time is carried across the bridge;
expired captured poses cannot become fresh observations. Moving aircraft at
12 m/s or faster emit at 200 ms cadence; slower motion uses 750 ms, with
immediate state transitions. Urgent RF work protects publication for a bounded
40 ms grace under rendering pressure. The per-tier point budgets and 4096-point
bridge limit remain. Midpoint waves may be fused into the initial query
(511 samples near 5–6 km, up to 255 near 10 km). Further refinement ranks
relief, Fresnel margin and gap size while the current pose remains eligible.
Preferred spacing is a target, not a guarantee. Sparse clear coverage remains
uncertain; qualified obstruction can be accepted without full clear coverage.

Profiles expire within five seconds from the captured aircraft pose, sooner if
movement/provider changes invalidate them. Near-field position drift is bounded
to 12–24 m with a separate 12 m height guard. A departed ray can reuse only recent,
closely aligned, deep obstruction evidence; it cannot establish a new clear ray.

Vertical and near-vertical links above the station are supported. Fractions on an
exactly vertical profile use the height interval; clearance is measured against
the finite antenna segment. The RF minimum of 1 m applies to spatial antenna
separation. Valid ground samples remain necessary. BKG 3D Beta RF requires a locally prepared GCG2016 grid and is limited to the experimental Rüdersdorf region. Other German coverage remains unavailable.

## Observation quality and flight state

`valid`, `pending`, `stale`, `unknown` and `error` describe observation quality.
They do not mean RC recovery or loss. Failures are classified as `PENDING`,
`TIMEOUT`, `TERRAIN_UNAVAILABLE`, `SAMPLING_ERROR`, `STALE`, `SUPERSEDED`,
`BRIDGE_ERROR` or `INVALID_RESULT`. Optional diagnostics are disabled by default,
retain bounded latency history and update the HUD at most once per second.

Uncertainty alone is a passive HUD notice: it must not initiate Hold, descent,
failsafe or GPS Rescue or intercept pilot controls. Brief gaps pause a pending
loss interval; beyond the five-second evidence horizon an unconfirmed interval
is discarded. A maneuver already activated by confirmed modeled RC loss keeps
its configured recovery criteria and requires fresh valid recovery evidence.

## Link budget and Rescue

`rf_estimation.js` uses each profile's frequency, EIRP, assumed receive threshold,
fade reserve and heuristic terrain loss:

```text
FSPL(dB) = 32.44 + 20 log10(frequency_MHz) + 20 log10(distance_km)
RX estimate = EIRP - FSPL - terrain loss
margin = RX estimate - assumed threshold - fade reserve
```

The score is not RSSI, packet probability or real-world range. Antenna patterns,
multipath, foliage and adaptive radio behavior are incompletely represented.
Preset constants and validation live in `rf_estimation.js` and `rf_profile_settings.dart`;
keep them out of duplicated documentation tables. A free-space-only preview when
terrain is missing cannot supply RC evidence. Blockage alone does not guarantee
RC loss; limited coverage may provide obstruction evidence only under the existing
strict negative-clearance/sample-count rules.

Failsafe is opt-in with configured loss/recovery thresholds, delays and hysteresis.
GPS Rescue uses home, configured rescue altitude/return/climb speeds, normal
collision handling and the selected physics model. GPS Rescue handoff requires the existing fresh recovery evidence and deliberate
pilot action; other failsafe modes retain their configured `autoRecover` option. Manual training input is explicitly labeled and resets independently of
terrain observations. Geographic benchmark activation evidence records the actual
observation used by the state machine, including threshold, loss duration, age
and available modeled attenuation. It is correlated with an accepted geographic
publication; a Fresnel-related loss need not have negative geometric clearance.
Unmatched activation attempts do not validate the scenario.

## Checks

Run signal Dart tests and the full JS suite from [Contributing](../../CONTRIBUTING.md).
The regression set covers vertical paths, mountain ridges, missing data, timeouts,
out-of-order/provider changes, fast motion, uncertainty and Rescue transitions.
Reproduce device behavior using [performance procedures](performance.md); dated
benchmark files are not current phone latency claims.

## Imported scenery RF geometry

The renderer intersects the antenna-to-aircraft segment in each enabled,
resident FPC1 collider's committed local frame. It reuses the collision BVH,
not visual GLB triangles, texture alpha, GPU picking or the aircraft's swept
sphere. Walls, roofs, floors, beams and other structural surfaces are
intersected from either side regardless of physical collision sidedness.
Alignment, scale and terrain calibration follow the same committed transform
as the scenery collider. Visual LOD changes do not select RF geometry.

Each collision asset may specify `rf` with a material and optional thickness
and attenuation overrides (see [package format](scenery_package.md)). The
built-in model uses these illustrative surface losses at 868/5800 MHz and a
nominal material loss in dB/m. They are simulator tuning assumptions, not
published measurements or surveyed construction properties.

| Material | 868 MHz (dB) | 5800 MHz (dB) | Nominal dB/m |
|---|---:|---:|---:|
| Unknown | 12 | 22 | 12 |
| Concrete | 14 | 24 | 20 |
| Reinforced concrete | 22 | 36 | 35 |
| Brick | 9 | 16 | 15 |
| Metal | 35 | 55 | 60 |
| Glass | 3 | 6 | 5 |
| Wood | 4 | 8 | 8 |

Interpolate on log frequency, clamping outside the two reference frequencies.
An explicit thickness adds material loss along the oblique path with a cosine
floor of 0.2. Default dB/m increases by up to 50% with frequency; user overrides
are constant. Surface loss is limited to 100 dB, total scenery loss to 160 dB.
Coincident surface intersections (within 1 cm) count once, retaining the
strongest assumption. Opposite faces are treated as one slab only when the
explicit thickness agrees with separation and normals; the model does not
infer solid volumes or actual thickness from photogrammetry. For unclassified meshes without explicit thickness or attenuation overrides,
use an effective NLOS loss of the unknown preset plus 5 dB (868 MHz) to 7 dB
(5800 MHz) per doubling of the number of distinct unknown crossings. This
heuristic avoids counting scan surfaces as surveyed independent walls; it
is not a measured alternate-path model and may underestimate dense barriers.
Explicit material or attenuation assumptions retain additive wall loss.
Raw intersection counts remain visible in diagnostics. Material applies to the entire
collision asset, not individual triangles; split distinct materials into meshes.

Direct intersections take priority. An otherwise clear path is checked against
a conservative swept envelope of the configured first Fresnel-zone fraction
using the actual band and length. Possible intrusion adds an illustrative 4 dB
if there are no direct crossings. This is not exact diffraction or a multipath,
reflection, antenna polarization, or material transmission solver. The
terrain profile and user-supplied surface model remain intact. To avoid double
counting potentially overlapping terrain/surface/scenery loss, the link budget
uses the larger of terrain and scenery loss, not their sum. Coincident custom
geometry is also deduplicated; the base visual building tiles are not queried
as a second RF mesh, and terrain-only underlays are excluded. Distinct terrain
and scenery obstacles may therefore have underestimated combined loss.

Live video and control profiles use separate frequency-specific rays in the
existing asynchronous terrain-result path, not within a fixed physics step.
The result augments existing diagnostics with crossings, assumed materials,
scenery loss, coverage completeness and processing time. Explicit external
modeled links remain authoritative. Unavailable terrain does not become a
valid link estimate merely because scenery exists. For incomplete scenery
coverage, clear or merely partial results cannot establish modeled recovery;
confirmed terrain obstruction keeps its previous RF model, and a computed
zero-quality link can retain its positive loss evidence. No new failsafe
thresholds or rescue movement logic are introduced.

Saved-route LoS uses the existing configured route frequency and antenna
height and sends terrain-valid target paths in batches of at most 16. The
renderer yields between rays. The selected profile retains the scenery
summary; its plotted terrain samples remain terrain samples. A scene that
is not resident is not loaded just for analysis. If its declared coverage
intersects the ray, a clear route becomes unknown until the scene loads and
the analysis is repeated. A confirmed terrain or scenery obstruction is
retained. Visual-only scenes have no RF geometry; provider-specific terrain
height-reference restrictions (including the BKG beta gate) still apply.

### Bounded work and benchmark

One band query slice shares a maximum of 8192 BVH nodes, 4096 triangle tests
and a 6 ms cooperative deadline. This is a soft monotonic wall-clock deadline,
not a real-time guarantee. Scheduler delays count against it. Each traversal
retains its node stack, current leaf cursor and raw hits between slices;
direct intersections finish before the optional Fresnel pass. A raw crossing
cap of 128 is a hard limit, not a resumable timeout. The manager still caps
combined crossings at 128. Exhaustion produces an incomplete result.

A weak-key cache retains up to four exact local rays per resident mesh
(including the frequency, Fresnel fraction and scale). Changed endpoints or
mesh identity start new work; there is no position rounding. Catalog changes
clear custom traversal state. Building proxy install/configure/clear resets
its own state, and overlap and availability checks run on every observation.
No cached result can qualify an unloaded or unavailable mesh. Fixed route rays
can resume over up to 16 slices with a yield and cancellation/revision checks
between slices. Live observations resume only if the ray is identical; moving
endpoints can still restart. `pendingTraversals` and `reusedTraversals` describe
resumable and reused work; node/triangle counts and duration describe the current
slice. In the Cesium console, `FPVManager.liveRadioObservation()?.scenery`
reports the last published per-band scenery result (not a fresh probe). No mesh copies, GPU readbacks or network requests are made for traversal.
The existing live sampling intervals and fixed-step physics clock are unchanged.

`benchmark_incremental_rf.cjs` compares a one-shot trace with a resumed trace
on the bundled FPC using fixed 32-node/16-triangle quotas and checks identical
final intersections, Fresnel and traversal work. It does not measure device
latency or validate the complete live terrain/RF chain.

Run from the repository root:

```sh
node tool/benchmarks/benchmark_scenery_rf.cjs 200
node tool/benchmarks/benchmark_incremental_rf.cjs
```

CPU-only reference results are in `tool/benchmarks/reference/scenery_rf_node.json`; see [device measurement](performance.md) for full validation.

### Detailed terrain cache and speculative warming

Exact-point heights use a separate 4096-entry, 30 s provider-scoped cache.
Decoded highest-available terrain tiles use a transient 256-entry cache with
an estimated 48 MiB resident budget and a 120 s TTL. Up to 32 entries within
500 m of the selected station receive dedicated retention. Station changes
clear that partition; provider changes clear both partitions. Four workers
process the complete supported profile distance, without a 7 km path switch.
Missing/unreadable groups and changed availability use native highest-detail
fallback in batches of up to 32 positions, up to four waves; recheck availability
and reject incomplete or unstable results. Providers lacking decoded access
retain the native path. Reuse interpolates the actual requested coordinates;
no coarse substitution or persistent tile storage is introduced.

Speculative warming uses two actual poses to predict 0.5–2 s ahead only for
terrain tile selection. Require measured spare frame capacity, cache headroom,
no pending foreground/optional work and matching station/provider. At most two
new requests per 1.2 s, no retry or native fallback, and no foreground-cache
eviction. Foreground sampling, station/flight/provider changes and cooldown
cancel speculative waits; provider cancellation is best-effort. Predicted
positions never supply an authoritative assessment or failsafe input.
See [performance diagnostics](performance.md#live-rf-performance) for counters
and device validation.

### German terrain height diagnostic

The BKG terrain RF guard remains active outside the explicitly prepared experimental region. The [basemap.de 3D product documentation](https://sgx.geodatenzentrum.de/web_public/gdz/dokumentation/deu/basemap.de_3d.pdf)
identifies the DGM5 mesh and its horizontal CRS but does not explicitly establish
the height datum of delivered mesh values. DHHN2016 source heights and WGS84
ellipsoid heights must not be interchanged.

For independent control heights, obtain an official local DGM GeoTIFF with
ETRS89/UTM32 or UTM33 and documented unscaled DHHN2016 metre heights. Obtain
the [GCG2016 PROJ grid](https://cdn.proj.org/de_bkg_gcg2016.tif) and place it
in a local directory. With the scenery conversion dependencies installed, run
`tool/scenery/reference/prepare_bkg_rf_controls.py --help`. Supply the DEM,
`--source` (edition and attribution), `--grid-dir`, `--confirm-dhhn2016`,
`--output controls.json` and at least three distinct `--point LON LAT` pairs
on stable, flat, unobstructed ground inside the raster. The tool rejects
missing grids, invalid heights and steep or duplicate sample cells. The
result records both independent normal and ellipsoid heights at actual DEM
pixel centers. Repeat with separate DEMs across different regions.

From the repository root, start `python -m http.server 8765 --bind 127.0.0.1`
and open `http://127.0.0.1:8765/tool/scenery/reference/bkg_rf_probe.html`.
Select the control JSON and run the comparison. It uses the existing BKG
runtime-only transport and RF terrain tile cache, then compares cold and warm
sampling with native Cesium most-detailed sampling and the independent heights.
Only export the diagnostic report, not provider tiles. Local agreement (2 m RMS,
3 m maximum residual as initial diagnostic thresholds) is not certification:
confirm provider metadata and representative regions, then validate live/route
RF, coverage, provider transitions and real device performance. The diagnostic
never changes application settings or authorizes RF automatically.

### Local Rüdersdorf RF test

The September 2026 [provider update](https://basemap.de/die-basemap-de-3d-bleibt-vorerst-im-beta-status/) retains beta status. Keep explicit test consent and runtime-only transport. The local probe matched DHHN2016 at eight controls; a ninth southern point differed by 14 m and is outside the test rectangle. This is a local experimental hypothesis, not nationwide validation.

Generate the small local correction grid from the actual GCG2016 raster and exported probe report:

```powershell
python tool/scenery/reference/prepare_bkg_rf_grid.py --grid "$HOME/Downloads/de_bkg_gcg2016.tif" --report "$HOME/Downloads/bkg-rf-probe.json"
```

Rebuild the app after generation. The unprepared default asset is null and fails closed. The grid covers 13.775–13.800° E, 52.481–52.491° N; positions outside return unavailable. GCG2016 is credited to BKG, CC BY 4.0 (local interpolated derivative). Eight independent DGM control heights are checked once against the current terrain provider before RF sampling; a failed check is retried after a cooldown. The existing RF cache retains native heights; query responses and live poses are converted to ellipsoid heights, while rendered RF paths and scenery RF intersections use the native scene frame. No per-sample network request is added. General elevation queries, absolute route preview/playback and recording semantics are unchanged; do not use unverified recordings as absolute RF targets. Device and regional coverage validation remain required.

## Experimental standard-building RF proxies

Both Live Radio and saved-route Radio Path dialogs expose the same experimental
**Building RF model** section. It defaults to off, is session-local, and never
loads or renders a 3D tileset. Import a qualified region JSON, then enable the
option. Stop navigation before changing or removing the region. Renderer reload
or restart discards the region and resets the setting to off. Neither backups
nor map caches contain this imported data. A synthetic, not real-world, example
is [building_rf_region.json](../../test/fixtures/scenery/building_rf_region.json).

### Source selection and qualification

[swissBUILDINGS3D 3.0 Beta](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta)
provides roof and building geometry plus attributes (including EGID where
available). [swissBUILDINGS3D 2.0](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-2-0)
is also a candidate. The visual 3D Tiles stream is not a qualified RF source:
view-dependent residency and LOD cannot prove coverage. TLM footprints alone
do not establish building heights. Do not infer construction material from
appearance, building usage, or EGID. The raw official-product reader and
region discovery/downloader are not implemented yet. Obtain source files
separately and verify [swisstopo OGD terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices)
and source-specific restrictions before processing or sharing. No automatic
network, bulk downloads or redistribution is enabled by this feature.

The offline converter accepts a qualified WGS84 GeoJSON FeatureCollection
with simple convex closed 2D Polygon footprints (3–8 unique vertices, no holes),
unique `id`, `baseEllipsoidM`, `roofEllipsoidM` (absolute WGS84 ellipsoid heights)
and optional known `material` properties. Obtain base and roof heights from
verified source geometry, not guessed storey counts or unrelated terrain.
Transform original LV95/LN02/LHN95 heights correctly before export; this tool
only converts EPSG:4979 to local geodetic ENU. Preserve original datum metadata
in the source arguments. The existing scenery conversion dependencies provide
pyproj. Use the tool's `--help` for required arguments:

```text
python tool/data/prepare_building_rf.py --help
```

The output uses an explicit WGS84 anchor and metres, with conservative flat-roof
prisms and a local height envelope, not exact roof shapes or surveyed material
properties. Concave footprints, holes, missing heights and over-budget data are
rejected, not silently simplified. `coverageComplete` defaults to false in the
converter; set `--confirm-coverage` only after checking that all buildings in
the stated ENU rectangle are represented, except explicit `--no-data` boxes.
Even qualified coverage is an estimate, not a guarantee of a clear real-world
radio path. The import stores source, edition, attribution, licence and original
horizontal/vertical references; these are producer assertions, not an automatic
license or survey certification.

### Runtime and bounds

- One region per renderer session, maximum 2 MiB JSON in the file picker, 4096
  descriptors, each within +/-5 km of its anchor and with at most eight footprint
  vertices. A 250 m spatial grid limits admission to 16,384 memberships total.
- Query uses the ECEF antenna segment transformed to local ENU, a Fresnel-padded
  horizontal search envelope, and slab tests; only intersecting candidate prisms
  are admitted. At most 256 grid cells, 1024 unique descriptors and 128 candidates
  per query. A 256-mesh LRU reuses warm geometry across nearby station rays.
- Cache misses are queued and built eight per event-loop turn; route analysis
  can explicitly warm a ray asynchronously. No physics tick, GPU or camera
  query is used. Direct walls and roofs use the existing RF triangle/BVH and
  frequency-dependent material functions. Missing material uses the existing
  unknown effective NLOS model. Known material does not imply known thickness.
- Custom and proxy RF queries share the existing 8192-node, 4096-triangle,
  128-crossing and nominal six-millisecond trace budget. Missing coverage,
  pending geometry, no-data, inside-proxy endpoints and exhausted work report
  incomplete; no unavailable data is interpreted as confirmed clearance.
- Overlapping custom collider intervals suppress corresponding standard proxies
  and mark the result incomplete because no reliable building identity mapping
  has yet been established. Where a configured building replacement polygon
  intersects the Fresnel envelope, suppress proxies for that ray conservatively.
  This may omit distinct buildings, but does not add duplicate attenuation.
  The existing combined terrain/custom loss uses the maximum rather than adding
  potentially overlapping estimates. Distinct terrain/building attenuation is
  not yet independently calibrated; no unqualified additive dB rule is applied.
- Live results include `buildingRf` coverage and crossing diagnostics for both
  frequencies; the renderer benchmark resource snapshot includes cache state.
  Route results retain the same incomplete-state behavior and estimated loss.
  Existing failsafe consumes the existing qualified modeled evidence only.

Before production use, validate real official buildings (datum and roof/footprint
accuracy), add provider-backed spatial region loading, exact replacement identity
mapping and run matched Android/desktop RF continuity and rendering benchmarks.
The synthetic example is not suitable for navigation or actual link assessment.
