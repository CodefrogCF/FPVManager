# Performance and validation

Measure a named build, device and reproducible scenario. Synthetic Node timings,
user observations and instrumented device measurements are different evidence.
None establishes real-world flight safety or universally stable frame rates.

## Repeatable checks

From the repository root:

```sh
node tool/benchmarks/performance_suite.cjs --check
node tool/benchmarks/benchmark_advanced_validation.cjs
node --test test/js/advanced_validation.test.cjs
flutter test test/features/signal/live_radio_motion_benchmark_test.dart
```

The CI suite enforces protocol/geometry invariants rather than machine-dependent
timing thresholds. It measures transfer encoding and scene scheduling without
Cesium GPU/network work. Advanced validation covers two controlled aircraft
profiles, scripted scenarios, 30/60/120 render FPS, both physics models and an
injected frame stall. Definitions live in
[profiles](../../tool/benchmarks/physics_validation/profiles.json) and
[scenarios](../../tool/benchmarks/physics_validation/scenarios.cjs).

Use `benchmark_live_rf_reliability.cjs` and `compare_live_rf_motion.cjs` under
`tool/benchmarks/` for explicit RF report runs/comparisons. CLI usage is reported
by each script. Never compare different route/speed/provider fixtures as a
controlled before/after measurement.

## Collect device evidence

Use a Flutter profile build on the target Android/Windows/browser device. Record
build/SDK, OS, CPU/GPU, display refresh, graphics profile, cache state, source data
size, network conditions and thermal/power state. Repeat cold and warm runs.

Cover spawn/loading, 1/3/6 km terrain-obstructed RF paths, 100–140 km/h motion,
hover above home, turns, provider outages/recovery, complex scenery, collisions
and a sustained flight. Capture frame P50/P95 and long frames, CPU, memory/GPU,
bridge traffic and RF calculation P50/P95, valid/unknown rate/duration and request
counts. Keep sampling precision and known terrain fixtures constant.

Opt-in scene/physics counters and the live RF panel are diagnostics, not measured
RF reception. RF diagnostics are disabled by default, bounded and throttled.
Unknown data must remain distinguishable from a valid clear or blocked profile.

Enable developer options and the performance overlay for a platform comparison.
Record WebGL renderer/vendor (masked if unavailable), Chromium UA engine version,
canvas/CSS/drawing-buffer dimensions, DPR and resolution scale. Observed rAF
cadence is not the physical monitor refresh or Flutter presentation rate. Update
and scene P95 cover the observed Cesium event spans, not the entire native frame.
Terrain busy time is elapsed time with pending tiles, not CPU processing time.
Compare the same viewport, display refresh, provider, route and graphics profile
with recording disabled; compare the browser build to the Windows WebView build.

Use the [device template](../../tool/benchmarks/reference/advanced_physics_device_template.json)
and [scenario definitions](../../tool/benchmarks/reference/scenarios.json).
Save deliberate exports under `.local-performance/` (ignored by Git). Tools do not
upload telemetry or automatically discover/profile other devices.
Performance JSON and CSV exports are limited to 32 MiB on all platforms,
including Android. Other file-export limits are unchanged.

## Physics trace comparison

The validation runner accepts a local telemetry CSV and explicit time offset:

```sh
node tool/benchmarks/benchmark_advanced_validation.cjs --profile=reference-7-inch --scenario=climb --telemetry=local-trace.csv --offset=0
```

The parser/aligner in `tool/benchmarks/physics_validation/telemetry.cjs` defines
accepted columns, units and interpolation. Match axes, timestamps and SI units;
do not compare arbitrary Blackbox channels as equivalent. Keep script-clock stall
traces separate. Generic drag, inertia, resistance and thrust coefficients remain
estimates. Validate against independent real profiles and a holdout before changing
global model defaults.

## Retained evidence and limits

Dated original JSON records are preserved under
[benchmark references](../../tool/benchmarks/reference/), including older device,
rendering, Advanced-physics and paired RF-motion measurements. Their bytes and
recorded conditions are retained; they are not current acceptance targets.
RF before/after evidence is explicitly synthetic where labeled. It does not prove
current phone latency, network throughput or sustained thermal behavior.

Advanced's default selection is a usability decision. User-reported device
stability is useful observation, not a complete benchmark. Independent real-flight
calibration, repeatable platform profiling and thermal/memory endurance remain
separate follow-up validation. Report failed/not-run checks and measurement limits
alongside successful automated results; do not call a source ZIP release-ready.

The flight graphics settings allow an independent 40–100% render scale, or the
profile default. Compare at a fixed scale and record the actual drawing buffer.
In Settings → Developer options → Performance recording, start a local session,
return to the flight, then stop and export JSON or CSV. A session retains at most
600 one-second snapshots (rolling profiler windows, not individual frames); no
files are written until explicitly exported. Disabling Developer options stops
profiling and clears the unexported session. Terrain request timings measure
settlement wall time, grouped by whether Cesium supplied a rendering request;
layer progress distinguishes pending downloads and processing, not exact CPU time.

## Automated route benchmark

In **Settings → Developer options → Automated benchmarks**, select a saved
Swiss route and one to three repetitions. Use the same route hash, graphics
profile, render scale, viewport and RF profile on each device. A route must
last at least 10 s; the runner uses its first 60 s (35 s for multiple repeats).
Planned AGL is resolved once to an absolute trajectory; recorded timing is
retained. Replay at 1× uses the route spawn as RF station, fixed lighting time
when enabled, and does not test manual flight physics or actual reception.

### Matrices and comparison profiles

| Matrix | Variants |
|---|---|
| `layers-v2` | Reference, no buildings, no Structures, no vegetation, terrain, no RF |
| `structures-tuning-v9` | Reference SSE 24/cache 16 MiB; SSE 32/40/48/64; cache 24/32/48 MiB; supports off; frozen warmed supports; compute-only supports; GPU timer off |
| `infrastructure-v1` | Reference; schematic tunnels only; obstacle vectors only; vectors + models; vectors + models with model collisions off; combined tunnels/vectors/models; vectors + models without synthetic bridge supports |
| `bridge-discovery-v1` | One paired initial/revisit flight per repetition, SSE 24/cache 16 MiB, dynamic supports, RF and standard tilesets on, tunnels/obstacles off, FOV 100°/tilt 0° |

Structures tuning fixes overflow to 4 MiB, dynamic SSE factor 24 and foveated
cone 0.1. Each variant changes one factor; all three standard tilesets and RF
remain requested. Compute-only does not create support primitives. Frozen
mode holds the last warmup geometry (not a full-route bake) and performs no
new discovery/picks during measurement. The layer matrix's infrastructure
case toggles Structures and its synthetic supports, not independent tunnels
or custom scenery. The Structures switch also gates auxiliary synthetic bridge
supports. Automatic tunnel discovery, meshes and masks are controlled only by
the separate schematic tunnel switch. Native portals remain part of the mixed
official Structures tileset; manual one-shot tunnel catalogue searches remain available. Repeat 2 reverses order; repeat 3 rotates by half the matrix.

Choose original settings, **Tunnel / obstacles off**, **3D tunnels only**,
**Obstacle models only**, or **3D tunnels / obstacle models on**. Standardized
profiles fix FOV to 100° and tilt to 0°, disable obstacle WMS/hazard overlays,
and independently set schematic tunnels and obstacle vectors/models. They do not overwrite saved preferences or
change collision settings, other overlays, route, RF, render scale or actual
buffer resolution. Remove prepared custom tunnels before using these profiles.
The export includes original and effective requested map settings; flags are
not proof of loaded geometry. Record actual layer availability and inspect the
scene. For comparisons with extras on, check obstacle categories and collision
settings too.

### First pass, warmed pass and rotation

For each case, the runner records a separate `warmup` summary (snapshot count,
median FPS, first observed support time in ms, support coverage and last
sampled pick/cache counters), then resets the profiler before the measured
replay. The dedicated discovery matrix uses this same paired procedure: a
new Structures instance per repetition, followed by a revisit on that instance.
`firstComputedMs`, `firstPublishedMs`, maximum support populations, initial
revisit cache occupancy and last counters distinguish discovery from publication.
Null first times mean no observation in the sampled pass; times are sampled,
not exact events. The HTTP cache is not cold and retained supports can be
outside the current view. Compare counts/hashes and inspect the scene. The Structures matrix recreates its tileset per case; HTTP/browser,
other tileset and terrain caches are not explicitly flushed. The layer matrix
retains resident tilesets. Warmup counters can include flight initialization;
these are not cold-network/device starts. For an independent cold session,
reload the renderer before the suite and record HTTP cache state separately.

Optional `stationaryRotation` runs **after** a measured reference replay at its
endpoint. It waits up to 20 one-second polls for existing geometry, then
pauses at a fixed position and tests 30° heading steps with alternating
0°/+20°/−20° pitch and return to the original heading. Without a baseline the
result is unverified, no empty rotation is recorded, and subsequent reference
runs can retry. Diagnostic-only interruption is also reported as unverified. Stable means no recorded removals or transform modifications;
new piers are allowed. Cylindrical piers have no independent heading parameter.
The test is separate from FPS samples, not an on-screen visibility test.

The JSON includes requested/observed layer and tuning state, per-run status,
FPS and frame-time snapshot percentiles, triangles/commands, memory-adjusted
SSE, RF validity and support coverage/counts. CSV contains the measured samples.
Support-enabled cases require observed geometry, support-off cases require zero
computed/rendered supports, and frozen/compute-only cases verify their mode.
One populated sample is not full coverage; compare first-support latency and
coverage as well as FPS. `visibleSupports` counts admitted primitive instances,
not pixels actually visible. GPU timings require timer-query support; JS
geometry-construction time excludes later Cesium/GPU uploads.

### Infrastructure diagnostics (0.20.2)

The `infrastructure-v1` matrix standardizes FOV/tilt to 100°/0°, SSE to 24,
Structures cache to 16 MiB and overflow to 4 MiB. Buildings, Structures,
vegetation and RF stay requested. It temporarily overrides tunnels, obstacle
vectors/models and the model-collision preference per case; WMS/hazards stay
off. The models case **adds models to vectors** (including fallback markers
and stems), so compare against vectors-only for the incremental model cost.
Existing layer and Structures matrices and their five comparison profiles remain.
The collision-off case compares the model-collision preference. Route playback
does not run regular fixed-step flight physics, but 0.20.2 exports show scheduled
model depth picks and tunnel clearance queries during playback. Use the actual
query/pick counters and a separate manual flight to interpret collision cost.
Mandatory schematic tunnel walls retain their collision behavior.

The following fixed-size groups are returned only during active profiling and
flattened into JSON/CSV sample columns:

| Group | Measurements |
|---|---|
| `infrastructure.obstacleDiscovery` | Flutter viewport/database query batches, cache hits, payload preparation and wall time, cached/admitted feature counts |
| `infrastructure.obstacleVectors` | Source and admitted features/vertices/entities, staged batches, reused/created/removed records, complete/partial rebuilds, synchronous creation/update/disposal and terrain sampling/binding time |
| `infrastructure.obstacleModels` | Requested models, associated primitives, ready/failed/pending models, lifecycle counts and timing, eligible/ready model populations, batch chunks, build/reuse/disposal/failure counters, visual/source triangles, vertices, estimated bytes, LOD and independent physical collision statistics |
| `infrastructure.tunnelDiscovery` | Catalogue scan and flight-index query wall time, cache hits/entries, loaded routes, pending operations |
| `infrastructure.schematicTunnels` | Resident/admitted/ready windows, source surface primitives/instances/vertices/triangles/bytes, window replacement/reuse, construction/disposal and route update timing, aperture count |
| `infrastructure.tunnelCollision` | Lazy collision mesh builds and time, cache hits and resident mesh triangles, intersection query counts and time |
| `infrastructure.modelCollision` | Model collision preference, support/availability, actual scheduled depth-pick attempts, failures, wall time and query counts |
| `bridgeSupports` | Discovery/height counters, computed/current/published supports, chunk lifecycle, geometry readiness, estimated resident geometry and owner-matched commands |

Counts describe source/admitted or ready geometry, not screen-visible pixels.
Source buffer bytes exclude Cesium's combined buffers, GPU uploads, textures,
shader allocations and JS overhead. Batched models report source double-position,
normal and index byte estimates; legacy models use `Model.statistics`. These
byte estimates are not directly comparable to 0.20.2's GLB statistics.
`statsKnownModels` distinguishes known geometry. Vector entities do not expose
complete primitive ownership; `batchedLine*` fields describe only the optional
compatible cable collection subset. Bridge/tunnel `commands` counts match the direct primitive
owners in the observed command list, excluding unowned commands and tunnel
portal guides. Model `ownerMatchedCommands` is a partial attribution, not
complete layer commands; scene command count is a separate global metric.
The command list is only inspected on snapshot, with an 8,192-entry cap. Per-layer
GPU timing, actual rendered/culled object counts and unsupported mesh counts are
`null` (blank CSV), not zero; global GPU timing still depends on the timer extension.
Timing categories may overlap (e.g. commit includes terrain updates/disposal);
wall times include waiting and yields and must not be summed as CPU/GPU time.
Tunnel source-buffer counts are captured once during existing mesh construction;
other new timings/counters and snapshot scans are opt-in, without per-frame export.

JSON run summaries retain `setup` (infrastructure matrix), `warmup` initial and
final infrastructure/cache counters, and `measuredInfrastructure`. Measured CSV
samples carry `benchmarkPhase=measured-revisit` and effective layer preferences.
Inspect initial cache occupancy and discovery/cache-hit counters to distinguish
first discovery in an empty observed working set from warmed or reused geometry.
There is no full HTTP/OS/database cache flush; even a fresh Structures tileset
may reuse cached resources. A fully cold process test requires a fresh session
and separately controlled data/cache conditions. Cases lacking required admitted
vectors, ready models, tunnel geometry or matching collision preference are marked
`completed-infrastructure-unverified`. Model cases also require at least one
measured snapshot with all terrain-eligible models ready and no reported failed
models. `obstacleModelReadiness` reports ready/complete/fully-batched and full-
population snapshot counts, maximum requested/eligible/legacy counts, and median
FPS for complete snapshots. A complete eligible set need not equal the entire
requested population; compare these counts and the complete-only FPS before
claiming a gain. These checks do not certify pixel visibility or collision
execution. Existing exports retain schema version 1 and prior fields.

The runner retains at most 1,500 measured snapshots (manual recording: 600),
exports locally within the 32 MiB limit and restores temporary settings.
Timeout, collisions, terrain changes, backgrounding, cancellation or exhaustion
stop the suite. Export partial data if needed. Reload the renderer if restoration
cannot be confirmed. No route coordinates or raw provider errors are exported.

## Obstacle rendering, visual LOD and collision (0.20.4)

The 0.20.3 S22 benchmark verified all 21 infrastructure runs (546 measured
samples) with the same route/RF hashes and Balanced/50% render scale as 0.20.2.
All model cases retained the full 623-model population throughout measurement.

| Infrastructure case | 0.20.2 FPS | 0.20.3 FPS | 0.20.2 / 0.20.3 median commands |
|---|---:|---:|---:|
| Reference | 52.08 | 54.71 | 100.5 / 97 |
| Tunnels | 56.93 | 48.34 | 141.5 / 143.5 |
| Vectors | 51.33 | 41.34 | 91.5 / 154 |
| Vectors and models | 27.29 | 36.76 | 234.5 / 208 |
| Models, no model collisions | 23.94 | 34.71 | 224.5 / 212 |
| Combined | 20.66 | 24.93 | 275.5 / 268 |
| Models, no synthetic bridge supports | 37.28 | 58.87 | 220 / 199 |

FPS values are means of three run medians. Model primitives fell from 616 to
58 and owner-matched commands from 134 to 58. Terrain refinement batches fell
from 675 to 170, with no changed bindings during measured phases. The manual
0.20.3 flight had a median 24.98 FPS over 57 active samples. Differences in
scene content, thermal state and device history are not controlled.

### Current visual pipeline

- The eleven local GLBs remain the reference schematic meshes. The byte-exact
  batch catalog is generated by `python tool/data/generate_obstacle_batch_meshes.py`
  and checked with `--check`. Geometry batching is not hardware GPU instancing.
- Reuse source-space templates, geographic ENU/AGL transforms and original
  picking IDs. Preserve 6/12 km distance display conditions and the 2.5 km
  cells, 48-instance and 60,000-source-vertex limits. The partition uses original
  vertex counts to avoid reshuffling chunk membership when visual detail changes.
- Three visual levels: full, medium (1.8% unit-height vertex clustering), far
  (4.5%). Retain axis extrema, remove degenerate/duplicate faces, recompute
  visual normals, and retain a higher-detail template if simplification cannot
  preserve its bounds. Not every asset can be reduced (e.g. communication-lattice).
  Geometric bounds are preserved, not pixel-identical silhouette or topology.
- Full detail within 300 m conservative object distance or at large projected
  height. Enter full at 36 px, leave below 26 px and beyond 375 m. Medium/far
  hysteresis uses 1,000/1,500 m and 14/9 px thresholds. Check no more often than
  every 2 s after 80 m translation or 15% projection change, and after existing
  batch work settles. Nearby cells get priority. A visual replacement retains
  existing geometry until ready; movement or source changes hide stale members.
- Restore the standard Cesium Entity path for elevated power lines/cableways by
  default: the 0.20.3 dedicated collections coincided with a vectors-only
  regression. The experimental line batch path remains available internally
  for comparison. Keep all line coordinates and attachment heights; no visual
  cable decimation is introduced.
- Retain the terrain-event coalescing, 250 m translation threshold, 8 s known-anchor streaming/translation cadence, 2 s settlement refinement,
  faster unresolved-anchor retries and immediate provider/readiness invalidation.

### Independent physical geometry and RF

The original schematic meshes, resolved terrain anchors and AGL transforms
form the physical obstacle population. Source/terrain commits rebuild only
changed physical records; visual LOD and GPU readiness do not modify them.
A 500 m ECEF broad phase and shared original-mesh BVHs use the existing
swept-sphere/triangle kernel for short (up to 15 m) simulator sweeps with the
existing 0.25 m radius. Contact remains a hard stop, not a surveyed obstacle
or rigid-body response. The previous depth-pick surface approximation for
these known models is replaced rather than assumed equivalent. Exclude their
visual primitives and associated markers/stems from general scene depth picks;
other scene geometry and line handling retain the existing collision path.
Explicit model visibility/category and model collision preferences retain
previous participation semantics. Unknown terrain does not invent a collider.
The physical data cover the committed obstacle working set, not all real hazards.

The existing RF path uses terrain and Scenery RF geometry/materials; the
schematic obstacle GLBs did not independently contribute material-aware RF
attenuation. That path and source obstacle records are unchanged. Do not claim
new obstacle RF coverage or use the simulator as authoritative safety data.

### Validation

`infrastructure.obstacleModels.triangles` now describes admitted visual mesh
triangles (plus legacy statistics where available), `sourceTriangles` the
eligible original geometry; `lodFull/Medium/Far`, `lodTransitions` and
`lodEvaluations` describe visual detail and transitions. `physical` reports
resident objects/cells/original triangles, build/query counts and times,
candidate and triangle tests and contacts. `lineBatchEnabled` indicates whether
the experimental line path is used; its unavailable counters remain null.
Benchmark metadata identifies diagnostics version 2 and the visual/collision
policy. Use the same `infrastructure-v1` matrix on S22, S25 Ultra and Windows,
with three repeats and 50% scale. Compare complete populations and visual LOD
counts; a lower triangle count is now expected. Verify manual near-field
contacts, distant silhouettes, cable attachment, RF continuity, model picking,
and layer off/on. GPU timing and actual visual pixel coverage remain unavailable
where the renderer cannot measure them. No 0.20.4 device gain is claimed yet.

## Bridge supports: current architecture

Synthetic piers are illustrative, visual-only and independent of RF and
collision sampling. Native discovery uses official road axes and classified
hits from the selected Structures tileset. It uses contiguous matching
source IDs where available; unidentified hits cannot be committed for session
reuse. Unobserved points split spans, and excessive slopes/outliers are rejected. Stations use a fixed 24 m source-axis raster with a 12 m offset.
Mapped piers and explicit mapped-only exclusions take precedence; unsupported
suspension/arch inference is avoided. No missing height is fabricated.

- **Discovery:** prioritize nearby/upcoming axes and existing classified bridge
  source records as scheduling hints only. Use a bounded road-area cache (8
  areas, 5 min), supplement current axes with up to two overlapping cached
  areas, and sweep alternate anchor offsets across roads rather than exhausting
  one road first. Exact complete-axis geometry is canonicalized for reversed
  coordinate order and stable source IDs; clipped/changed axes are not assumed
  equivalent. At most 48 new native picks mobile/64 desktop and 192 visits
  per refresh, reserving 16 picks for profile expansion. With committed anchors,
  new anchor sweeps use at most 12 mobile/20 desktop picks per refresh. An initial preview
  expands ±144 m and stops after two misses per direction; follow-ups extend
  contiguous same-ID sections. An isolated preview anchor is temporarily
  deprioritized. Partial previews retry after at least 2.1 s. Ordinary replay
  prefetch streams up to three road areas only, never blocking flight start.
- **Session reuse:** exact source-axis native observations (4,096 entries) are
  committed after a corresponding station passes terrain/deck clearance
  validation. Index committed anchors by exact axis and station; search them before new GPU
  picks; publish previously
  validated transforms before waiting for discovery on a revisit. Uncommitted
  positive hits expire after 120 s; explicit ordinary road classifications
  after 15 s. Unavailable or rejected observations are separate retry states
  (4–8 s bounded backoff, 4,096 entries), never confirmed negatives. Unknown
  data is retried and cannot invalidate validated sections. Ground samples
  (2,048) remain provider-scoped; identified native stations may reuse them
  within the session. Temporary visibility changes with the same tileset and
  terrain preserve validated records; actual source destruction/replacement or
  terrain invalidation clears height caches. Road axes remain RAM-only.
- **Deck validation:** source-identified native profiles avoid redundant deck
  picks. Other candidates require coherent three-probe measurements (2.5–150 m
  clearance, local consistency) or an explicit source height. Selected-content
  signatures permit short reuse; two independent agreeing groups within 25 cm
  permit session reuse (512 records). Optional promotion of a still-reusable
  short-cache hit waits for an observation at least 30 s old and is limited to
  one attempt per 30 s across refreshes. A missing/ground-only optional result
  does not erase or renew the valid short-cache observation. Necessary new
  measurements and independent corroboration without a reusable hit remain
  eligible. Detailed fallback
  uses a whole coherent group, never mixed passes; requests are serial with an
  8 s refresh deadline. An outstanding Cesium request prevents a new one.
- **Continuity:** retain validated native or independently confirmed deck records (512) until eviction
  or invalidation. Admit new geometry within 700 m; keep already admitted piers
  within 900 m, or up to 1,200 m if their bounding sphere intersects the camera
  frustum. Existing profile budgets still cap rendering. Missing/partial scans
  do not invalidate source-backed piers. Source/terrain changes and explicit
  conflicting/excluded geometry remain authoritative. Portal visibility changes
  invalidate visual picking signatures only. Native height corrections above
  25 cm need a second independent observation.
- **Scheduling:** picks yield across frames; shared cost/frame-cadence feedback
  adds up to 16 ms recovery before first geometry, up to 120 ms afterward. Pending flight scans
  survive movements within 700 m of their center. Native piers publish as a
  batch; other incremental updates coalesce to 250 ms. Identical geometry
  reuses its primitive. No data is persisted to disk.

The default Structures cache is 16 MiB on every renderer and profile. The
Xclipse 920 48 MiB exception was removed after V8 failed to reproduce the V7
benefit. Explicit benchmark tuning can still select 24/32/48 MiB. Structures
SSE remains 24 (Quality/Balanced), 40 (Performance), 52 (Compatibility), and
32 (Navigation); RF/physics precision is unchanged.

Diagnostics: `nativeEarlyProfiles`, `nativeEdgeDeferred`, `nativeSessionHits`,
`nativeSessionCommitted`, `nativeClassifiedRoadHits`, `deckIndependentRechecks`,
`deckStableHits`, `deckPromotionDeferred`, `deckPromotionMisses`, `nativeBatchMissHits`,
`nativeRetryDeferred`, `nativeUnavailable`, `nativeRejected`, `nativeCachedAnchors`,
`nativeAnchorSweeps`, `nativeRoadAreaHits`, `nativeRetryEntries` and
`sessionReadmitted` track discovery and reuse alongside pick counts/times.
`supportTransformHash` fingerprints sorted identity/position/height/radius;
`supportAudit` retains only recent hashed IDs and reasons. Addition, removal,
position, height, radius and clear counters are separate (clear and draw
removal may overlap). Cache/LOD observations cannot establish surveyed accuracy;
initial consistently incorrect heights may survive until eviction or explicit
invalidation. Frustum retention does not guarantee on-screen visibility or
unlimited geometry beyond the search radius.

### Historical cross-device evidence (V8, 2026-11-28)

| Device | Reference FPS, extras off | Reference FPS, extras on | Without supports, extras on |
|---|---:|---:|---:|
| Windows RX 6900 XT | 54.28 | 38.07 | 50.48 |
| S25 Ultra / Adreno 830 | 105.29 | 80.69 | 113.56 |
| S22 / Xclipse 920 | 48.45 | 21.19 | 34.82 |

Mean of the three run medians, Balanced, 50% render scale, 100° FOV, SSE 24,
16 MiB cache, model collisions enabled. 216 completed runs, 211 tuning-verified;
all six stationary rotations preserved their baseline transforms. S22 used a
different route hash. V7 reference results with extras off were 58.66/118.02/58.69
FPS; S22 model collisions were disabled in that series. V7's S22 48 MiB result
(92.20 FPS) did not reproduce in V8 (46.97 off, 17.07 on). These are short-scene
measurements, not sustained thermal or memory guarantees. V8's extra deck
picks cannot be attributed solely to optional promotions (72/23/42 attempts in
extras-off measured runs, at most three picks each). V9 subsequently isolated obstacles as the largest additional layer cost;
0.20.2 further separated the model and vector paths (see baseline above).
Keep real visual checks, identical route/settings and long-flight tests.

## Bridge geometry publication (0.20.5)

The 0.20.4 S22 infrastructure run used the same Wassen route/RF hashes and
Balanced/50% render scale as 0.20.3 (546 measured samples, 16/21 verified runs).
Model-case median resident visual triangles fell from 354,276 to 63,212.
Mean run-median FPS rose from 36.76 to 43.81 (models) and 58.87 to 72.69
(models without supports). The latter cases all passed infrastructure validation;
other cases include missing tunnel geometry or failed model/tuning verification.
Support-enabled measurement coverage fell from 429/468 to 401/468 samples.
Full primitive replacements fell from 246 to 59, but reduced discovery coverage
confounds this comparison. Native/deck pick durations still total 139.26 s
across measured runs; geometry constructor time totals only 40 ms.

- Stable 512 m geographic cells (fixed Swiss grid approximation), unchanged
  cylinder geometry, IDs and height validation. Profile support limits still
  bound all desired instances (maximum 128); at most one additional pending
  chunk, so resident instance estimates include both old and staged geometry.
- Reconcile by exact support transform and opacity. Preserve unchanged chunks;
  coalesce pending additions, cancel stale pending transforms and immediately
  hide removed members. Prepare at most one new chunk per scene update; use
  Cesium's asynchronous worker path for 16 or more cylinders. Suppress pending
  draw commands until readiness, then replace the old primitive before the
  next scene render. Failed replacement retains the old valid members; retry
  on a subsequent refresh after a short cooldown. Layer/source/terrain reset
  removes pending and published resources.
- `geometryBuilds` / `chunkBuilds` count primitive constructions;
  `fullRebuilds` counts replacements of the only active and desired chunk,
  `incrementalUpdates` counts publications alongside other active geometry.
  These are not directly comparable to old global replacement counters. Use
  `builtInstances`, `reusedInstances`, `chunkReuses`, `chunkPublications`,
  `chunkCancelled`, `chunkFailures`, `chunkReadyWallMs`, `primitives` and
  `commands` alongside the prior metrics. `visibleSupports` counts published
  instances, not visible pixels; `currentSupports` matches their desired
  transforms, `unpublishedSupports` is the remaining difference.
- `geometryReady`, `pendingChunks`, `queuedChunks` and `publishedTransformHash`
  distinguish publication lag from discovery. Frozen benchmarks flag any
  unfinished geometry and cancel staged work before measurement. Rotation checks
  require a ready baseline and compare published hashes/counts in addition to
  existing transform/removal counters. These checks are sampled, not pixel tests.
- Keep `infrastructure-v1` for continuity. The existing Structures matrix
  provides dynamic/frozen/compute-only/disabled support cases at SSE 24 and
  16 MiB. Compare verified cases with comparable support coverage; no new GPU
  RF or collision approximation is introduced by the geometry publication change.

### Discovery baseline (S22, 0.20.5)

Same Wassen route hash, Structures matrix, extras off, Balanced/50% render
scale, 36 runs (35 verified; one empty frozen run), 938 measured samples.
Mean reference run median FPS 57.15 vs 45.75 in 0.20.1 V9. Dynamic 57.15,
compute-only 51.46, disabled 88.53; the two verified frozen runs average
82.60 FPS but contain different support populations (2 and 47).

| Measured pass counters | V9 (0.20.1) | 0.20.5 |
|---|---:|---:|
| Native picks | 3,195 | 5,963 |
| Native pick duration | 110.57 s | 185.32 s |
| Deck picks | 3,030 | 885 |
| Deck pick duration | 113.12 s | 26.20 s |
| Native session hits | 35 | 139 |
| Geometry builds | 620 (global) | 273 (chunks) |

Only 11/30 dynamic/compute-only warmups observed any support, at 7.8–17.8 s.
Warmups recorded another 5,167 native picks. All 273 measured chunk builds
were published, no chunk failures or cancellations; the sampled rotation
retained 16 transforms. Different bridge coverage and counter definitions
limit direct performance comparisons. Re-run the paired discovery matrix
and the Structures matrix after the discovery changes; do not accept a
latency/FPS improvement produced by missing geometry. The v0.20.6 S22 paired discovery report measured 410 initial and 268 revisit native picks; first publication was absent in one initial pass and observed at 6.705/7.783 seconds in the others. Revisit geometry was already resident in two passes; this confirms retention, not complete cold discovery.

### Adaptive rendering (0.20.8)

Opt in under simulation graphics settings. Manual profiles and resolution remain the baseline. Targets are 30/60/90/120 FPS, limited by observed animation cadence and explicit renderer caps. A bounded three-second rolling window is evaluated once per second; three consecutive overloaded evaluations permit degradation, 15 healthy evaluations permit recovery (five/ten-second cooldowns). A loading episode has at most three seconds of grace; only a ten-second quiet gap starts a new episode. Continuous streaming does not block adaptation. Repeated fast rAF intervals establish cadence even with missed slots; Developer recording shares its rAF samples with the controller. This is scheduling evidence, not measured display refresh.

Levels 1–2 pace optional native bridge discovery near existing validated sections and apply distant obstacle visual LOD pressure. Visual chunk preparation is spaced by 80/120 ms under pressure. Original physical meshes, collision indices and near obstacles are retained. Native Structures SSE and framebuffer resolution remain locked while depth-based collision is enabled. SSE overrides respect the user ceiling; dynamic resolution remains experimental and restricted to benchmark playback without model collisions because manual flight uses rendered terrain heights. RF, physics frequency, cache capacity and manual preferences are unchanged. Validated bridge geometry is not invalidated by these adjustments.

Discovery reuses source-identified tentative stations for expansion within the existing 120 s TTL; independent terrain/deck validation is still required before committing. Unconfirmed profiles retry sooner. Native diagnostics separate missing features, wrong tileset hits, unknown classifications and pick exceptions. Terrain refinement coalesces duplicate settlement events; known anchors are rechecked at most every eight seconds during streaming/translation (settlement can trigger an earlier scan). Unresolved anchors and explicit provider/readiness changes retain prompt handling. Tile progress is a coarse global signal, not per-anchor tile identity.

Use `adaptive-rendering-v2` for the same four fixed/adaptive collision-policy pairs as v1 (SSE 24, cache 16 MiB, obstacle vectors/models on, schematic tunnels off). Compare equivalent per-device route and graphics settings, complete model population, bridge publication, P95, interruption ratio, and adaptive level/peak/degradation/recovery counters. A long healthy phase after degradation is needed to demonstrate recovery on devices; unit tests simulate sustained load, intermittent streaming and recovery. Other matrices disable adaptation.

**Measured 0.20.7 baseline:** S22 Balanced at 85% render scale: fixed/adaptive 36.19/35.57 FPS with model collision, 38.33/40.62 without; P95 63.57/65.17 ms with collision. S25 Ultra Quality at 100%: 94.07/94.80 with collision and 102.06/101.49 without. All 24 runs verified their requested configuration, but bridge coverage varies; route hashes and render settings differ across devices. S25 Ultra native unavailable observations were 1,258/1,390 measured picks, with no deck picks. The cause is not established. S22 obstacle terrain sampling examined 25,368 locations without a changed binding. Neither device provides separate GPU timings in that series.

### Shared infrastructure scheduling, ultra-far LOD and terrain residency (0.20.9–0.20.11)

The combined patch retains the adaptive v2 controller thresholds and collision locks.
Both fixed and adaptive cases use a cooperative flight-time infrastructure scheduler.
RF terrain bridge requests reserve priority until completion (released on success,
failure or cancellation); physics and collision queries do not enter the optional
queue. Depth-pick work and unresolved obstacle anchors count as critical work.
Native/deck picks, synthetic bridge terrain requests, new bridge/obstacle visual
chunks and already-known obstacle height refinement share admission. At most one
optional admission per scene update while actively flying; measured launch/work
costs and frame duration inform the budget (roughly 1–6 ms before pressure).
Bounded lane aging prevents continuous RF or collision work from starving initial
bridge discovery; an initial bridge-pick lane can override budget/priority after
100 ms, other lanes after 250 ms, subject to frame availability and older queued
lanes. Existing pick recovery pacing still applies. These are admission targets,
not hard deadlines or preemptive GPU scheduling. No restriction is applied to
critical calls or initial authoritative obstacle publication. Existing GPU uploads,
network transfers and Cesium internal work may continue asynchronously.

Ultra-far visual LOD is only selected when adaptive pressure is active: enter at
least 3 km away with conservative projected bounding size <=3 px (pressure 1)
or <=5 px (pressure 2); leave below 2.2 km or above 1.4 times the entry pixel
threshold, and return to baseline when pressure ends. Simplification derives from
the same mesh templates and preserves their bounding extrema, falling back to Far
if no valid reduction is available. Power-pylon Far/Ultra-far meshes have 127/37
triangles; the original physical mesh has 792. Individual model picking IDs,
source transforms, spatial partitions, near-field policy, distance coverage,
original collision mesh and RF data path are unchanged. No line thinning or
removal. Chunk-ready replacement is still asynchronous; a successful lower
triangle count is not proof of fewer draw calls or higher FPS.

When available, a bounded index of Cesium rendered terrain mesh identities permits
known obstacle anchors with the same mesh and provider to skip redundant height
queries for up to 30 s at subsequent refinement events. A different mesh or
unresolved anchor remains eligible for resampling; explicit terrain changes force
an audit. Weakly keyed mesh tokens avoid retaining evicted terrain objects. Missing
or unsupported renderer internals fall back to the previous conservative scan;
no height is inferred from the tile identity. All related mast/cable bindings are
committed together. Native bridge discovery skips GPU picks if the source explicitly
reports zero resident content tiles, and ranks loaded selected-tile bounding-sphere
intersections as a soft hint only. Missing hints or missing hits are never evidence
of absent bridges. Existing validation, source-keyed session reuse and retention
remain unchanged.

Use `adaptive-rendering-v3` (same four comparison cases) and long manual flights
with a complex-to-simple scene transition. JSON/CSV include `infrastructure.scheduler`
with per-lane admitted/deferred/wait/work counters, `lodUltraFar`,
`terrainAnchorReuses`, `terrainAnchorTileChanges`, `nativeResidencyDeferred` and
`nativeResidentAxisHints`. Lane counters are cumulative; waiting time is not CPU
work, and `bridgeTerrainMs` measures synchronous request launch, not network time.
Compare RF valid/stale/pending samples, P95, complete physical/visual population,
first bridge publication and rotation continuity. Separate GPU timing and real
flight collision contacts must be verified on a capable device. A higher FPS
result with missing geometry is not an improvement.

**Measured 0.20.8 baseline:** S22 Balanced at 85% render scale, fixed/adaptive
with model collisions 48.73/44.86 FPS and frame P95 51.60/54.90 ms; without model
collisions 52.45/53.15 FPS. S25 Ultra Quality at 100%: 97.57/97.68 and
101.38/97.84 FPS respectively. All 24 playback runs verified their configuration;
geometry coverage varies. The additional S22 manual flight had 25.32 median FPS,
86.70 ms median frame P95, 78/92 valid RF snapshots (8 stale, 6 pending) and
120 Hz physics, with 0.177 s dropped simulation time. These reports motivate
priority and visual-budget changes; no 0.20.11 device results are available yet.

### 0.20.12–0.20.15: startup, RF continuity, headroom and obstacle admission

During flight, bounded spatial candidates are selected before applying the
visible feature limit. Ranking uses aircraft position, nearest line segment,
view heading, height and retained identities, with deterministic ID tie-breaking.
The near tier covers all obstacles within 1.5 km and power/cable lines within
3 km. Prominent point obstacles (AGL >=80 m) are queried separately; their
height-dependent model range is 32–50 km. Local features have a 15 km selection
radius, and ordinary model ranges remain 6/12 km. This is prioritization, not
proof of visibility or guaranteed complete coverage. Candidate, feature,
attachment, part and vertex caps still apply. Quality admits up to 2400 visible
features during flight; other profiles retain 1200. Up to 1200 additional
matching support-only anchors are admitted within overall geometry budgets.
Non-flight map selection retains the previous cap.

Initial empty flight layers can publish a near-first subset before full
selection. Visual templates and physical BVHs are prepared with yields, and
feature construction yields after bounded batches; individual operations and
atomic publication can still exceed the time budget. Existing compatible geometry
is reused. The terrain path retains prior anchor metadata for unchanged locations
and records lookup, template preparation, synchronization and publication costs.

Live RF retains one in-flight request and the latest queued pose. Near-field
profiles can finish their initial sampling pass under slow conditions; an overtaken
request schedules a bounded urgent follow-up. A transient failure may retain a
previous valid observation only within existing age, pose and configuration
constraints. Attempt and publication timing are recorded independently; invalid
or stale results are not promoted to valid. Physics frequency and RF precision
are not reduced automatically.

The scheduler uses measured headroom and rolling frame gap P95 with hysteresis
to allow up to three distinct optional lane admissions per scene update when
capacity is available. RF reservations, critical collision work and bounded aging
remain in effect. Ready inactive obstacle LOD primitives can be reused for exact
matching transforms and membership, with a 32-chunk, 24 MiB estimated geometry
cache limit. Hidden cached primitives are not counted as active rendering
commands; memory estimates exclude driver overhead. Changes in source membership
or transform invalidate incompatible cached primitives.

Use `adaptive-rendering-v4` for the four existing benchmark cases. Compare
identical profiles and actual loaded populations: the higher Quality admission
limit makes earlier Quality benchmarks potentially non-equivalent. Check nearby
line selection, long-range landmarks, RF result age, startup dropped time, LOD
cache hits and first validated bridge publication. In the measured 0.20.11
baseline, S22 fixed/adaptive FPS were 55.81/56.31, and S25 Ultra 89.46/90.75.
The S22 manual flight had 31.52 median FPS, 66.70 ms median frame P95,
87/102 valid RF snapshots and 2.332 s dropped simulation time. Device validation
of the new changes remains outstanding.

### Stable obstacle streaming and flight preparation (0.20.16–0.20.19)

The 0.20.15 S22 measured benchmark phases created and removed 16,689 obstacle
features and built 936 model chunks. Only 22/312 snapshots had complete model
readiness. The manual S22 flight measured 20.33 median FPS, 102.05 ms median
frame P95, 2.377 s dropped simulation time and 98/104 valid RF snapshots.
The Quality profile incorrectly used the Balanced limit due to a duplicate
JavaScript accessor/method name. These measurements are a regression baseline,
not a prediction of the new performance.

Flight admission now reads the actual graphics profile: 1,200 visible features
in other profiles and 2,400 in Quality, plus the existing bounded attachment
budget. Protect objects within 1.5 km and cable segments within 3 km, with a
500 m retention margin. Use actual horizontal velocity for up to eight seconds
of lookahead, capped at 800 m. Retain previously admitted landmarks within their
model range and reserve up to 80/160 landmark slots after near hazards. Outside
protected admissions, exchange at most 24/48 retained features per selection;
require a 35% score and 15% approach-distance improvement for optional swaps.
Source/category/coverage changes and near entrants may exceed this exchange
budget. Hard feature, geometry and candidate limits still apply; report partial
near coverage rather than claim complete coverage if a known near feature is
omitted or the separate near query saturates. This is not a separate unlimited
physical obstacle pool, nor does it introduce cable collision geometry.

Spatial chunk membership retains surviving instances instead of repacking
unrelated chunks. Unchanged physical index records retain their original mesh
and transform; LOD does not control collision fidelity. The existing ready
replacement and LOD cache mechanisms remain in place. During flight entry,
request near obstacle preparation for the current flight and renderer revision.
After the existing shader preparation, wait up to four additional seconds for
known near geometry and visual readiness. Disabled, unavailable, partial and
timeout states remain explicit in startup diagnostics; flight can proceed on
these fallback paths, so this does not guarantee a stall-free or fully populated
scene. No physics time after activation is discarded by the preparation logic.

Opt-in physics phase instrumentation records calls, total and maximum elapsed
time, including terrain, wind, forces and collision processing. Nested timings
are inclusive; do not sum all phases as mutually exclusive CPU costs. RF
near-field expiry and superseded results request a bounded urgent follow-up
without changing spatial/temporal validity limits or terrain sampling precision.
Use `adaptive-rendering-v5` for the existing four cases. The coverage summary
adds distinct population hashes, matched renderer/admission revisions and known
near physical/visual readiness. Strict coverage is a separate flag from the
legacy infrastructure check, and only covers known candidates from the source,
not real-world completeness. Compare identical routes, obstacle settings and
profiles. Verify new Quality coverage, rotation, long-range landmarks, startup
fallbacks and manual RF continuity on physical devices.

### Active flight physics benchmark (0.20.23)

The **Active flight physics: profiling / collisions** matrix starts Advanced GPS flight
from the saved route's initial pose and uses the route duration to select a fixed
number of physics steps. Six deterministic four-second stick phases repeat until
that step count is reached. It does not teleport the aircraft along the saved
route. The four cases pair detailed/coarse physics diagnostics with model
collisions enabled/disabled; RF remains enabled and adaptive rendering is off.
Coarse diagnostics still time entire steps, but omit nested phase timers. Each
case includes a warmup and a measured flight. Compare equal step counts, end
poses, collision outcomes and dropped time before comparing FPS or phase costs.
Different terrain residency, weather or contacts can affect live trajectories.

Terrain ray traversal is bounded by the exact swept segment; exact height results
and synchronous collision-state lookups may be reused within a physics update,
never across asynchronous terrain or scenery publication. Original mesh tests and
configured fixed-step frequency are retained. Spawn terrain warming is bounded
and opportunistic. Physical obstacle readiness is distinguished from visual
readiness; visual preparation can continue after physical readiness. The existing
bounded timeout remains for incomplete physical preparation.

Coverage reports include an acknowledged publication revision and monotonically
increasing report identifier. The benchmark distinguishes pending revision/report
transitions from hash discrepancies on matching revisions, without counting
pending observations as verified. This checks known admitted data, not missing
source data or independent physical coverage beyond admission limits.

### Staged flight preparation and Acro validation (0.20.28)

Flight preparation retries the frozen spawn viewport while waiting for a matching
flight, revision and coverage report acknowledgment. Shader work yields between
small groups; environment, shader, terrain and geometry wait timings are recorded
separately. Individual renderer calls can still block; the bounded fallback
remains available when required data cannot be prepared.

Exact obstacle anchors retain terrain mesh identity and sample age across
re-admission; mesh changes, forced refinement and the existing age fallback still
trigger sampling. Unchanged model synchronization is skipped. Existing LOD cache
and physical admission limits are preserved. Validated tall bridge supports can
remain resident or be readmitted within a bounded height-dependent frustum range
(up to 6 km), without treating unavailable native picks as negative evidence.

Near-field motion scheduling uses estimated terrain latency and speed to request
current-pose RF profiles earlier. It never publishes a predicted result or
relaxes spatial/temporal freshness. Existing exact sample and terrain tile reuse
remain subject to provider and resolution checks.

The **Acro: physics / collision diagnostics** matrix (`active-acro-physics-v3`)
uses eight cases: four profiling/collision comparisons, terrain drop, targeted
model approach, real ridge passage and controlled RF regression. The route
supplies the initial location, not the flown path. One repetition uses 60 s per
pass; multiple repetitions use 50 s, sampled every 1.5 s. The first four cases
start at at least 100 m AGL and climb toward 180 m AGL (or 30 m above a higher
spawn) before rolling, flipping, diving and changing direction. Each maneuver
has a recovery phase; insufficient clearance prevents continued maneuvering.
The model scenario checks a bounded provider terrain profile and known physical
geometry before climbing, transiting, descending at a standoff point, and
approaching the selected triangle. No safe candidate or no verified target
contact is not-exercised. Terrain drop and model approach stop at the first
contact event and export collisionEventMetrics separately from sustained-flight
FPS summaries. Technical completion does not imply scenario validation. Controlled RF uses fixed
synthetic clear/obstructed terrain assessments through the RF estimator and
real failsafe controller; it does not verify geographic terrain sampling.
The separate ridge case searches eight radial provider terrain profiles up to
300 m, then attempts clear, blocked and recovery phases at a selected point.
Live RF samples must confirm these phases; planning alone is not evidence.
Geographic RF disables failsafe actuation for that case only; the independent
controlled RF regression retains its failsafe controller. Missing profiles or
missing live evidence are not-exercised. Exported effective settings, wind fields,
initial/final states and bounded events support comparison across devices.
Dynamics schema 2 explicitly projects physical settings and hashes recursively
sorted keys, excluding visual HUD and graphics settings. Native collision probes
can reuse an exact stationary observation within its original freshness bound
when verified resident identities agree. Bridge retry observations are scoped
to native content residency; identical successful deck rays may be reused within
a batch, excluding independent validation probes.

Compatible Structures working sets are retained across physics cases, unlike
fresh-tileset Structures tuning benchmarks. Compatible obstacle admission is
retained between benchmark passes and briefly across ordinary flight exits.
Terrain shader warmup reuse is conditional on matching context and shader
options and already compiled programs. Bridge hints group validated supports
by section; all heights continue to require existing source validation.
Canonical generated KML IDs use SHA-256 over exact IEEE-754 coordinates, ordered
geometry parts and sorted relevant attributes. Explicit source IDs remain
unchanged. Identical generated features retain duplicate ordinals. The cache
migration stages a replacement generation and publishes it only on success;
legacy snapshots remain usable if migration fails. Dataset fingerprints and
per-feature geometry/content hashes are exported with acknowledged protected
reports. Compare matching datasets and poses; pending revisions are not evidence
of missing geometry. Raw source IDs or changed geometry can still differ.

### Geographic distance matrices and regression comparison (0.20.40–0.20.45)

The eight-case Acro baseline is retained as `active-acro-physics-v4`. Model target
validation separates canonical object and mesh identity from world translation
(10 mm diagnostic tolerance; collision physics is unchanged). Native collision
and bridge observations use local tile/content residency with conservative
fallbacks when bounds are unavailable. Bridge exports include computed and
published endpoint support geometry.

The developer benchmark dialog provides independent RF distance, live Hold and
live GPS Rescue matrices, each with 100, 500, 1000, 3000, 5000 and 10000 m
requested station offsets. Live evidence must confirm the station, distance,
fresh terrain assessments and required state sequence. No corridor or missing
evidence is `not-exercised`, not a successful test. GPS Rescue measures
activation and climb, not a complete multi-kilometre return or landing.

Android resource snapshots are collected at most every five seconds in a
background worker. Thermal status (API 29+), app PSS, available system memory,
active display mode and readable CPU/GPU frequencies are best-effort. Denied
or unsupported values remain null; app PSS excludes the separate WebView
renderer. No root permissions are required.

Use **Compare JSON** in the benchmark dialog to select a baseline and up to
three candidates, or run the local CLI:

```sh
dart run tool/benchmarks/compare_device_exports.dart baseline.json candidate.json
```

The comparison separates functional evidence from timing equivalence. Rendering
settings, dynamics, duration, verified obstacle endpoints and bridge coverage
must match before automatic timing regression candidates are flagged. Raw
per-run deltas remain available when coverage is unknown. A 10% change is a
screening threshold, not statistical significance; bridge endpoint observations
are not a survey of all real-world bridges. Collision events are never pooled
with sustained-flight measurements. Older exports without bridge endpoint
snapshots cannot establish strict bridge coverage equivalence.


### Terrain-aware remote RF planning and device conditions (0.20.46–0.20.49)

The independent RF distance/Hold/Rescue matrices now use `geographic-rf-*-v2`.
The Acro v4 baseline and the live terrain sampler are unchanged. The planner
uses the same spherical distance convention as Dart's route analysis and
checks independent station and aircraft ground heights. The route anchor is
preferred; up to sixteen bearings and four alternate aircraft centres can
be considered, subject to the planning budget. The selected scenario starts
at its terrain-verified clear altitude. Where a vertical passage cannot be
qualified, adjacent same-range endpoints with a terrain-checked transit can
be used for a horizontal/vertical passage.

Planner terrain queries use batches of at most 64 coordinates, a per-plan
coordinate cache and bounded cancellation-aware waits (up to 7 seconds per
batch, approximately 45 seconds total search budget). Candidate altitude is
bounded to 350 m above local terrain; flight durations can expand up to 150
seconds. These are developer benchmark bounds, not general flight limits.
The planner's approximate profiles do not replace the production RF terrain
sampling or establish actual RF evidence. Clearance and modeled control-link
quality are checked with the configured RF and signal settings; Hold/Rescue
candidates must qualify against the configured recovery and loss thresholds.
The live RF assessment must still confirm the station, terrain height,
distance and expected sequence, and the existing failsafe must actually
activate. A planned geographic case can remain unexercised.

Exports include `rfPlanning` (including sanitized rejection categories and
timeout counts), `geographicRfPlan`, `warmupGeographicRfPlan`,
`rfPlanReproduced` and `plannedDurationSeconds`. A missing plan is
`skipped-no-rf-corridor`; a recoverable per-case failure is `failed-scenario`
and does not terminate subsequent RF cases. Cancellation, renderer/terrain
generation changes and failed cleanup still terminate the benchmark. Raw
profile sampling for the planner is separate from live RF analysis. For
longer runs the raw diagnostic export can be thinned to retain the global
1500-row bound (`rawSampleBudget`, `rawSampleIntervalMs`, `rawSamplesOmitted`);
live observations and summary metrics retain the original sampling cadence.

Android benchmarks request `FLAG_KEEP_SCREEN_ON` for the active window and
release only the owned flag when finished, cancelled, paused or destroyed.
No synthetic input events, wake lock, permanent brightness setting or
power-policy changes are required. Record `interactive`, `powerSaveMode`,
`displayState`, `keepScreenOn`, window brightness override and the system
brightness setting/mode, in addition to refresh rate, thermal status and
available clocks. Brightness settings are not a measurement of physical
panel luminance; vendor-specific dimming and performance policies may remain
unobservable.

Optional **Thermally controlled measurements** wait up to three minutes
before each case and before measured active-physics passes if Android
Thermal Status exceeds 1. The wait is cancellable; unavailable status and
timeout-hot are exported without claiming a cool device. Warmup and measurement
diagnostics remain separate. Reports identify severe/moderate thermal states,
observed power-save and noninteractive states, and whether the screen flag
was observed. Changed device conditions or mismatched warmup/measurement RF
plans disqualify automatic timing regression flags. Android thermal status
and clock samples do not prove a single causal explanation for FPS changes.

### Terrain-following and RF continuity (0.20.55–0.20.60)

The continuous RF matrix is now `geographic-rf-continuous-v2`; the geographic
Distance/Hold/Rescue matrices use v4. Continuous corridors use terrain samples
at intervals of at most 25 m, a 35 m nominal planning reserve and a forward/
backward altitude envelope limited to 45% of the configured climb rate at
planned cruise speed (up to 15 m/s). Guidance uses altitude lookahead and
reduces horizontal speed if the required altitude is not attained. Actual
flight dynamics and collisions remain enabled. Sampled terrain is not a
certificate that the complete corridor is free of structures or narrow
terrain features. Candidate bounds and the 1800-second runtime cap remain.

Remote candidates use nested sampling of the original detailed grid, with
per-plan height reuse. Initial ranking remains coarse and heuristic; extreme
coarse candidates may be skipped to bound work. Planning budgets are 55 s
for RF distance and continuous scenarios, 65 s for Hold/Rescue. For long
range stationary scenarios the clear altitude cap is 1000 m AGL; the
150-second event duration cap remains. Event duration budgets count the
outbound transition rather than a mandatory recovery transition for Hold/
Rescue. Production RF samples and collision geometry are unchanged.

**Export RF package** in the benchmark dialog writes a small JSON candidate
package; **Import RF package** loads at most 32 candidates into memory. The
standard Swiss terrain source class, exact planning-configuration key,
coordinates, transition and candidate indices are exported without terrain
heights, raw profiles, tile data or provider credentials. Imported candidates
are prioritized, not trusted: matching configuration and a new full local
terrain qualification are required. `portableHintMatched` and
`portablePlanReproduced` distinguish matching input and reproduced geometry.
Source class is not an immutable provider data revision. Differing local
terrain data can produce different heights or an unavailable corridor.

The failsafe state machine records the actual activation observation ID,
quality, age, configured threshold and accumulated loss duration, and modeled
clearance, Fresnel margin, attenuation and link margin if available. The
benchmark correlates this with a fresh geographically compatible published
RF observation. Actual control loss may occur before geometric occlusion;
Fresnel-related loss can therefore qualify Hold/Rescue without a minimum
negative clearance. Missing matches are exported as `rfActivationAttempt`
without claiming success. The RF model estimates link budget, not measured
SNR or RSSI. Synthetic fixtures remain separate.

Thermally controlled preflight disables the default render loop and adaptive
cadence polling, pauses new bridge refresh and RF requests, and aborts active
bridge and radio work without explicitly flushing the resident scene/plan
caches. Restore in `finally` and benchmark cleanup; timeouts remain visible.
In-flight provider tile I/O and OS work may finish; the policy does not force
an OS cooling state or guarantee a thermal recovery. The screen stays on.

Continuous validation requires target arrival, zero contacts/blocked steps,
complete physics-step accounting, at least 99% valid simulated time, at most
0.5 s uninterrupted invalid simulated time and at most 1500 ms between
successive accepted RF publications in wall time. Age is bounded in both
simulated and wall time. Export 1 km distance bands (index 0 = [0,1000) m,
last band also includes final arrival tolerance), valid and invalid steps,
maximum invalid streak and maximum age, publication counts and limited
profile counts. Band ratios are diagnostic; the acceptance criteria apply
to the full flight. Limited profiles remain separately identified. No
production RF sampling resolution is reduced by these benchmark changes.

### Satellite imagery refinement in fixed and adaptive quality modes

Manual Quality flights always request one additional SWISSIMAGE imagery zoom
level for terrain tiles at level 10 or above, including fixed Quality benchmark
flights and paused active flight views. The highest adaptive quality tier
(level 0, Quality or Balanced baseline) may request the same extra level only
with measured rendering headroom. The standard Cesium 1.145 imagery-layer
skeleton method is wrapped only for the active standard satellite base layer;
a scoped geometric-error facade affects imagery selection only. The actual
terrain provider, globe SSE, geometry, RF and physics are unchanged. The
provider's declared maximum imagery level is still enforced by Cesium.
Unsupported versions, custom/offline providers, other map styles and lower
fixed graphics profiles keep the original behavior.

Adaptive promotion requires three stable evaluated windows, settled tile
loading and frame P50/P95 within 105%/115% of the effective frame budget.
Sustained poor pacing or adaptive thermal pressure withdraws the bias; a
20-second retry delay prevents oscillation. Switching from fixed Quality to
adaptive rendering requires a fresh promotion. Frame pacing is a proxy, not a
measurement of GPU headroom. The fixed Quality override is not revoked by
frame pacing or thermal pressure. Android thermal adaptation is already part
of the Adaptive Rendering switch; Android API 29+ supplies thermal status
when available in active simulation. Status 2 caps the adaptive target at
60 FPS; status 3+ caps it at 30 FPS (neither increases a lower configured FPS
target). The optional benchmark cooldown is separate from this policy.

One optional native imagery reload, limited to at most 256 resident tiles per
attached session, allows already loaded views to refine once tile loading has
settled. Larger sets benefit on new tile loads only until the resident count
falls below the bound. Existing imagery is kept when the bias is withdrawn;
no forced cache flush, additional provider, or persistent prefetch is
introduced. At maximum provider LOD no further detail is available.

Inspect `adaptiveRendering.imageryDetail` in scene diagnostics (numeric/boolean
fields are also flattened into performance exports). `fixedQuality` identifies
the explicit Quality override, while `maxRequestedLevel` is imagery demand,
not confirmed texture residency. Compare a fixed camera view of a mountain and
a reproducible approach on the same device with the same profile, render
scale, source and cache conditions. Record frame pacing, RF availability,
and visible texture arrival, with particular attention to thermal status and
bandwidth. Node regression coverage uses the pinned Cesium runtime's actual
imagery selection without network or WebGL; device image quality and
performance still require direct measurement.

### Continuous long-range live terrain tile reuse

The 0.20.60 S22 continuous 10 km export recorded a persistent loss of new RF
publications around 7.05 km, with pending/timeout-like terrain requests rather
than a completed terrain obstruction calculation. The previous decoded terrain
cache switched to native bulk most-detailed sampling beyond 7 km of profile
extent. Keep the same provider-scoped decoded highest-available tile path at
all supported RF distances, preserving warm-first processing and station
reservation. No RF sample grid, coverage gap, freshness limit, link model,
collision or physics changes are required. The hard entry limit is 256 with
an additional estimated 48 MiB resident budget (known typed buffers and a
64 KiB per-entry floor, not a measured total process/GPU memory bound).
The exact height cache remains separate and unchanged. The decoded cache is
transient, provider-scoped and expires entries after 120 seconds.

Retain four per-profile tile workers. For providers supporting decoded tile
access, only missing or unreadable groups and changed availability require
native highest-detail fallback, in batches of at most 32 points. Recheck
availability after each fallback wave, with a maximum of four waves; incomplete
or unstable detailed coverage fails closed. Providers without decoded tile
APIs retain their existing native request path. An aborted profile does not
publish incomplete results; independently bounded same-provider tile work can
still warm the cache. This does not guarantee network latency or prevent all
provider failures. No raw terrain is written to persistent storage.

Performance exports contain `terrainRequests.liveRf` counters for tile
requests, cache hits, native fallback batches and samples, tile timeouts,
resident entries/estimated bytes and byte evictions. These counters are
cumulative across flights until renderer recreation; compare deltas rather
than absolute totals. The long-ray regression crosses the former 7 km limit
and verifies highest-detail reuse through approximately 10 km. Device tests
must confirm RF continuity at 5, 10 and eventually longer distances; the
production provider and network are not exercised by the synthetic tests.

### RF turnaround, speculative terrain reuse and thermal adaptive matrix (0.20.64–0.20.67)

- Live pose messages include the renderer capture timestamp. The controller
  measures end-to-end pose-to-publication latency and can request earlier
  current-pose profiles at long distances, without changing the established
  spatial or five-second freshness bounds. Moving aircraft receive pose updates
  at most every 200 ms. Under pressure, urgent sampling gives the subsequent
  publication a 40 ms cooperative scheduling grace; optional lane deadlines
  and initial bridge admission remain bounded. Collision work is never delayed
  by this gate. Cached visual obstacle swaps use the same optional admission.
- Predictive RF warming extrapolates two recent actual poses by 0.5–2 seconds.
  Only highest-available decoded tiles are warmed; no predicted height or link
  is published. Requires measured spare frame capacity, no pending RF/optional
  lanes, the same terrain provider and station, and cache headroom. At most two
  speculative requests per 1.2-second interval, no retries or native fallback.
  Foreground sampling, provider/flight/station changes and cooldown cancel
  speculative waits. Completed tiles must fit the existing resident budget
  without evicting foreground data. Provider cancellation is best effort.
- Beyond 6 km, the preferred sampling gap is half the existing tier coverage
  limit, within the unchanged per-tier point budget. Complete midpoint waves
  are fused into the first batch when possible; further refinement is ranked
  by relief/Fresnel margin and only performed on a still-current pose with time
  remaining. The existing coverage qualification and freshness rules remain
  authoritative. Preferred spacing is a target, not a guaranteed resolution.
- Select **Thermal: Adaptive rendering (3 km)** in the developer benchmark
  dialog. Five cases use the same continuous 3 km physics scenario: fixed,
  adaptive 30, 60, 90 and 120 FPS targets. Thermal preflight and pre-measurement
  cooldown are always enabled. These are adaptation targets, not fixed frame
  caps except for the existing thermal caps. Physical collision locks remain
  enabled; all actual RF observations use the normal live pipeline.
- The JSON includes `thermalAdaptiveMetrics` (first sampled moderate/severe
  status, observed quality-level and imagery durations, sampled time basis),
  `thermalComparison` (plan/dynamics equality and cool-start verification),
  and existing distance-resolved `rfContinuity`. Durations are approximated
  between samples, not exact transition timestamps. Unavailable Android
  thermal readings remain null; hot starts are not claimed as controlled.
- Inspect `rf.turnaroundEstimateMs`, `rf.profileComputeMs` (non-terrain wall
  time), `rf.capturedPoseExpired`, `rf.profileSampleCount`,
  `rf.profileMaximumGapMeters`, `rf.profileCoverageLimited`,
  `terrainRequests.liveRf.prefetchRequests`, `prefetchStored`, `prefetchHits`,
  `prefetchSkipped`, `prefetchCancelled`, and
  `infrastructure.scheduler.radioPublicationGraceDeferrals`. Re-run the
  continuous 5/10 km matrix before interpreting any performance gain.
