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

The environmental wind regression reports both elapsed and process CPU time
for 30,000 deterministic samples. Its 3-second guard applies to CPU time, not
scheduler delays during parallel test runs. For elapsed throughput on a named
machine, run `node tool/benchmarks/benchmark_environment_wind.cjs` in isolation.
The real Cesium bridge chunk smoke test uses mapped pier heights with no native
deck tileset; separate bridge support tests cover native deck sampling.

## Collect device evidence

Use a Flutter profile build on the target Android/Windows/browser device. Record
build/SDK, OS, CPU/GPU, display refresh, graphics profile, cache state, source data
size, network conditions and thermal/power state. Repeat cold and warm runs.

Cover spawn/loading, 1/3/5/10 km continuous RF paths and independently qualified obstruction cases, 100–140 km/h motion,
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
Performance CSV and plain JSON exports are limited to 32 MiB. On native builds, JSON automatically switches to lossless JSON.GZ when larger; explicit JSON.GZ is also available. Compressed files have a 32 MiB transport cap and a 128 MiB decoded cap. Web retains the plain JSON/CSV limit. Exports can contain geographic endpoints, obstacle geometry fingerprints and device details; inspect them before sharing.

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

## Recording and evidence limits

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

### Infrastructure diagnostics

The `infrastructure-v1` matrix standardizes FOV/tilt to 100°/0°, SSE to 24,
Structures cache to 16 MiB and overflow to 4 MiB. Buildings, Structures,
vegetation and RF stay requested. It temporarily overrides tunnels, obstacle
vectors/models and the model-collision preference per case; WMS/hazards stay
off. The models case **adds models to vectors** (including fallback markers
and stems), so compare against vectors-only for the incremental model cost.
Existing layer and Structures matrices and their five comparison profiles remain.
The collision-off case compares the model-collision preference. Route playback
does not run regular fixed-step flight physics, but the exports can show scheduled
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
normal and index byte estimates; legacy models use `Model.statistics`. Do not compare source-buffer estimates directly with GLB statistics.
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

The runner retains at most 1,500 measured snapshots,
exports locally within the 32 MiB limit and restores temporary settings.
Timeouts, terrain changes, backgrounding, cancellation or exhaustion may stop the suite. Recoverable geographic scenario failures are reported per case. Export partial data if needed. Reload the renderer if restoration
cannot be confirmed. Geographic physics scenarios export positions and sanitized failure categories; do not assume exports are anonymous.

## Active physics and RF benchmarks

Except for the adaptive playback comparison, these matrices execute the actual Advanced fixed-step
simulation from the selected Swiss route anchor. The route is not a prescribed
trajectory. All cases retain collision and live RF checks unless a specific
comparison disables model collisions or uses a synthetic RF fixture.

| Matrix ID | Purpose and cases |
|---|---|
| `active-flight-physics-v1` | Four GPS profiling/collision combinations; detailed vs coarse phase timings, model collision on/off |
| `active-acro-physics-v4` | Four Acro profiling/collision combinations; terrain drop, targeted model approach, geographic ridge passage, controlled RF regression |
| `geographic-rf-distances-v4` | Clear/obstructed/recovered live link at 100/500/1000/3000/5000/10000/20000/50000 m |
| `geographic-rf-hold-v4` | Actual Hold activation at the same requested distances |
| `geographic-rf-rescue-v4` | Actual GPS Rescue activation and climb at the same distances, not complete return/landing |
| `geographic-rf-continuous-v2` | Continuous terrain-following 1/3/5/10 km flights with a fixed ground station |
| `adaptive-rendering-v6` | Four playback comparisons, fixed/adaptive with model collisions on/off |
| `thermal-adaptive-continuous-v1` | Five continuous 3 km cases, fixed plus adaptive 30/60/90/120 FPS targets |

GPS runs six repeating four-second control phases. Acro uses a state-driven
climb, rolls, flips, dives, direction changes and recovery; the first four
cases start at least 100 m AGL and climb toward 180 m AGL (or 30 m above a
higher spawn). One repetition uses 60 s per pass; multiple repeats use 50 s.
The model approach qualifies terrain and physical triangles before transit,
standoff descent and final contact. Terrain-drop and target-contact cases stop
at first contact; `collisionEventMetrics` are independent of sustained FPS.
The targeted identity includes canonical object/mesh and a 10 mm translation
verification tolerance, not a change to collision tolerance.
The local geographic ridge case searches eight radial terrain profiles up to
300 m; the controlled fixture exercises the estimator and state machine with
synthetic inputs. Do not confuse the latter with provider terrain evidence.

### Geographic planning and reproduction

The terrain-aware search uses a route anchor, alternate centres and up to
16 bearings. Rank coarse candidates before nested detailed sampling, reuse
coordinates within a plan, and query in batches of at most 64 with a 7 s
batch timeout. Search budgets are 55 s for distance/continuous and 65 s for
Hold/Rescue. Station and aircraft ground elevations are validated separately;
clearance, configured RF thresholds and physically achievable transition
paths must qualify. Stationary cases can use vertical or horizontal transitions;
clear altitude is bounded to 350 m AGL, or 1000 m for long-range cases. Event
runs are capped at 150 s; Hold/Rescue need not budget a full recovery transition.
Planner profiles are approximate and do not constitute accepted RF evidence.

Continuous corridors use terrain samples no more than 25 m apart, a nominal
35 m reserve and forward/backward altitude envelopes bounded to 45% of the
configured climb rate at cruise speed (up to 15 m/s). Guidance looks ahead
and slows horizontal motion if altitude tracking requires it. Runtime cap is
1800 s. Physical collision stays enabled, and a planned corridor does not
certify clearance of unsampled terrain or objects. Continuous and distance
cases disable failsafe actuation to measure continuity; Hold/Rescue test it.

Compatible plans are cached in memory (32 entries), keyed by terrain provider,
geometry and effective configuration. Representative terrain heights must be
revalidated before reuse. Exported `rfPlanning`, `geographicRfPlan`,
`warmupGeographicRfPlan`, `rfPlanReproduced`, `plannedDurationSeconds` and
`portableRfHint` distinguish planning from execution.
**Export RF package / Import RF package** exchanges up to 32 candidate hints
(1 MiB JSON) without raw terrain profiles, tiles or credentials. Matching source
class/configuration and full local terrain qualification are required;
`portableHintMatched` and `portablePlanReproduced` report matching and reproduction.
A source class is not an immutable terrain revision.

### Functional acceptance

A technically completed run can still be unverified. A missing geographic plan
is `skipped-no-rf-corridor`; recoverable individual errors are `failed-scenario`.
Cancellation, renderer/provider replacement and failed cleanup are terminal.
Require live geographically compatible and fresh evidence for distance and
failsafe events. The state machine records the actual accepted observation ID,
quality, age, loss duration and threshold, plus modeled clearance, Fresnel
margin and attenuation. Fresnel-related loss can qualify without geometric
occlusion. Unmatched `rfActivationAttempt` is diagnostic only. See
[RF observation rules](radio_and_rescue.md).

Continuous RF validation requires all of the following:

| Metric | Requirement |
|---|---|
| Target arrival | Reached within benchmark tolerance |
| Contacts and blocked movement | Zero |
| Physics-step accounting | Complete |
| Valid simulated time | At least 99% |
| Longest invalid simulated interval | At most 0.5 s |
| Accepted publication interval | At most 1500 ms, wall time |

`rfContinuity` retains distance checkpoints, 1 km bands, valid/invalid steps,
maximum invalid streak/age, publication counts and limited profiles. Index 0
is [0,1000) m; the final band includes arrival tolerance. Bands are diagnostic;
acceptance applies to the whole flight. Validity is availability of modeled
RF evidence, not signal strength or confirmation of real radio reception.
Raw active-flight snapshots normally arrive every 1.5 s; long matrices may
thin exported rows to the global 1500-row limit (`rawSampleBudget`,
`rawSampleIntervalMs`, `rawSamplesOmitted`) without changing live summary cadence.

### Comparing exports

Use **Compare JSON** for a baseline and up to three candidates, or locally:

```sh
dart run tool/benchmarks/compare_device_exports.dart baseline.json candidate.json
```

Compare effective graphics, drawing buffer, route/geographic plan, duration,
dynamics fingerprint, physics steps, terminal state, acknowledged obstacle
identity/content/geometry hashes, bridge endpoint transforms and device
conditions before interpreting FPS differences. Dynamics schema 2 hashes a
canonical recursively sorted physical configuration including RF/wind/collision,
not visual HUD settings. Pending coverage reports are not missing geometry;
older exports without endpoint evidence cannot establish strict equivalence.
A 10% timing change is a screening threshold, not statistical significance.
Keep collision-event metrics and sustained-flight metrics separate. Raw deltas
can still be useful where equivalence cannot be established.

## Current rendering and infrastructure architecture

### Adaptive rendering and shared scheduling

Opt in under simulation graphics settings. Manual profiles and resolution remain the baseline. Targets are 30/60/90/120 FPS, limited by observed animation cadence and explicit renderer caps. A bounded three-second rolling window is evaluated once per second; three consecutive overloaded evaluations permit degradation, 15 healthy evaluations permit recovery (five/ten-second cooldowns). A loading episode has at most three seconds of grace; only a ten-second quiet gap starts a new episode. Continuous streaming does not block adaptation. Repeated fast rAF intervals establish cadence even with missed slots; Developer recording shares its rAF samples with the controller. This is scheduling evidence, not measured display refresh.

Levels 1–2 pace optional native bridge discovery near existing validated sections and apply distant obstacle visual LOD pressure. Visual chunk preparation is spaced by 80/120 ms under pressure. Original physical meshes, collision indices and near obstacles are retained. Native Structures SSE and framebuffer resolution remain locked while depth-based collision is enabled. SSE overrides respect the user ceiling; dynamic resolution remains experimental and restricted to benchmark playback without model collisions because manual flight uses rendered terrain heights. RF, physics frequency, cache capacity and manual preferences are unchanged. Validated bridge geometry is not invalidated by these adjustments.

Both fixed and adaptive flights share an optional work scheduler. Critical
collision work and authoritative near obstacle publication do not enter the
optional queue. Radio requests reserve priority; urgent publication under load
gets a 40 ms cooperative grace. Optional lane deadlines (100 ms for initial
bridge picks, 250 ms otherwise) avoid indefinite starvation. The controller
allows up to three distinct optional admissions per scene update with measured
headroom; under pressure it falls back to one. Work budgets are admission
heuristics, not preemptive GPU scheduling. Already launched GPU/provider work
may continue. Cached visual swaps use the same admission policy.

### Obstacle admission, visual LOD and physical geometry

During flight, bounded spatial candidates are selected before applying the
visible feature limit. Ranking uses aircraft position, nearest line segment,
view heading, height and retained identities, with deterministic ID tie-breaking.
The near tier prioritizes known obstacles within 1.5 km and power/cable lines within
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
is reused. The terrain path retains prior anchor metadata for unchanged locations.

Protect near objects and cables with a 500 m retention margin. Use actual horizontal velocity for up to eight seconds
of lookahead, capped at 800 m. Retain previously admitted landmarks within their
model range and reserve up to 80/160 landmark slots after near hazards. Outside
protected admissions, exchange at most 24/48 retained features per selection;
require a 35% score and 15% approach-distance improvement for optional swaps.
Source/category/coverage changes and near entrants may exceed this exchange
budget. Hard feature, geometry and candidate limits still apply; report partial
near coverage rather than claim complete coverage if a known near feature is
omitted or the separate near query saturates. This is not a separate unlimited
physical obstacle pool, nor does it introduce cable collision geometry.

The eleven schematic GLBs are the reference meshes. Generate their batch
catalog with `python tool/data/generate_obstacle_batch_meshes.py` (use `--check`
for validation). Source-space templates and exact ENU/AGL transforms are reused;
2.5 km cells, 48 instances and 60,000 source vertices bound chunks. Preserve
surviving membership. Visual full/medium/far meshes use original bounds and
vertex clustering; nearby objects and large projections receive full detail.
Full enters within 300 m or at 36 px; leaves below 26 px beyond 375 m.
Medium/far hysteresis uses 1000/1500 m and 14/9 px. Re-evaluation is bounded
by 2 s, 80 m translation or 15% projection change. Ultra-far is adaptive-only:
enter beyond 3 km at <=3/5 px (pressure 1/2), leave below 2.2 km or above 1.4×
entry size. Ready replacements preserve valid geometry until ready; up to 32
inactive chunks / 24 MiB estimated geometry can be reused for exact membership
and transforms. Standard Entity cables retain all coordinates and attachment
heights; the optional experimental line batching path is not the default.

The original schematic meshes, resolved terrain anchors and AGL transforms
form the physical obstacle population. Source/terrain commits rebuild only
changed physical records; visual LOD and GPU readiness do not modify them.
A 500 m ECEF broad phase and shared original-mesh BVHs use the existing
swept-sphere/triangle kernel for short (up to 15 m) simulator sweeps with the
existing 0.25 m radius. Contact remains a hard stop, not a surveyed obstacle
or rigid-body response. Known schematic models use this physical path instead of native depth picks. Exclude their
visual primitives and associated markers/stems from general scene depth picks;
other scene geometry and line handling retain the existing collision path.
Explicit model visibility/category and model collision preferences retain
previous participation semantics. Unknown terrain does not invent a collider.
The physical data cover the committed obstacle working set, not all real hazards.

The existing RF path uses terrain and Scenery RF geometry/materials; the
schematic obstacle GLBs do not independently contribute material-aware RF
attenuation. Do not claim
new obstacle RF coverage or use the simulator as authoritative safety data.

Terrain anchors retain compatible mesh identity and age across re-admission;
known anchors can skip redundant samples for up to 30 s on the same provider
and mesh. Explicit terrain changes, unresolved anchors, or expiry trigger
refinement. Coalesce tile-settlement events, retaining 250 m translation and
8 s known-anchor streaming cadence. Never infer a height from mesh identity.
Canonical generated obstacle IDs hash exact coordinates, ordered geometry and
attributes; explicit IDs and duplicate ordinals are preserved. Stage migrations
and cache cleanup atomically; old usable snapshots remain readable on failure.
See [storage](architecture.md).

### Startup and collision query reuse

Request near obstacle preparation against the current flight and acknowledged
renderer revision/report ID; retry the frozen spawn viewport and wait up to
four additional seconds for near geometry/visual readiness after shader warmup.
Physical readiness is distinct from visual readiness. Partial/disabled/timeout
fallback is explicit. Compatible Structures, obstacle working sets and shader
programs survive flight transitions when source/configuration still match.
Fixed-step simulation does not discard post-activation physics time.

Terrain traversal is bounded to the actual swept segment; exact height and
collision state can be reused within a synchronous update, not across
asynchronous publication. Native depth observations reuse exact stationary
probes within existing freshness bounds and matching local tile/content and
exclusion signatures. If bounds are unavailable, use conservative global
residency invalidation. Tile replacement matters even when ready counts match.
Nested physics phase timings are inclusive; do not add them as exclusive CPU
cost. Inspect readiness and actual contact outcomes before claiming a gain.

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

The default Structures cache is 16 MiB on every renderer and profile. No device-specific cache override is applied. Explicit benchmark tuning can still select 24/32/48 MiB. Structures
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

Native discovery also scopes retry state and exact positive ray reuse to
relevant tile/content bounds, with conservative fallback when unknown. Validated
tall piers remain eligible in a bounded height-dependent range up to 6 km.
Independent confirmation probes are never replaced by cache reuse.

### Chunk publication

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


## Satellite imagery detail

Fixed Quality flights request one additional SWISSIMAGE imagery zoom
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
frame pacing or thermal pressure. See [thermal control](#device-resources-and-thermal-control) for Android thermal adaptation.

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

## Live RF performance

The canonical cache, sampling and freshness contracts are in
[Radio and Rescue](radio_and_rescue.md). Use `rf.turnaroundEstimateMs`,
`rf.profileComputeMs` (non-terrain wall time), `rf.capturedPoseExpired`,
`rf.profileSampleCount`, `rf.profileMaximumGapMeters`, `rf.profileCoverageLimited`,
`rf.expiredByMovement`, `rf.expiredByAge`, `rf.overtakenProfiles` and publication
age to isolate pose, computation and delivery delays. Inspect cumulative
`terrainRequests.liveRf` tile requests/hits, fallback samples/batches, timeouts,
resident entries/estimated bytes, byte evictions and prefetch counters. Use
counter deltas over matching measurement phases, not cumulative totals.
`infrastructure.scheduler.radioPublicationGraceDeferrals` measures optional
admission deferral, not RF execution time. Limited profiles are not evidence
of a precise clear ray. Re-test long-range continuity and manual fast turns;
never extend freshness merely to suppress unknown results.

## Device resources and thermal control

Android resource snapshots are best-effort, generally sampled every five seconds
in a background worker: thermal status (API 29+), app PSS, available system RAM,
display refresh, accessible CPU/GPU clocks, interactive/display/power-save state,
brightness setting/mode and window brightness. Unsupported values remain null;
app PSS excludes the separate WebView renderer. Brightness setting is not panel
luminance. No root is required.

The benchmark owns `FLAG_KEEP_SCREEN_ON` while active and releases it on
completion, cancellation, pause and destruction. No synthetic input, permanent
brightness change or separate wake lock is required. **Thermally controlled
measurements** wait up to three minutes before each case and before measured
active physics passes for Thermal Status <=1. The cooldown pauses the default
render loop, adaptive cadence polling, optional bridge/obstacle viewport and
live RF work; active bridge/radio work is aborted. Restore in cleanup/finally.
Resident scene/plan caches are retained; existing provider I/O may finish.
Timeout-hot and unsupported states are explicit, not a verified cool start.

Android thermal adaptation is automatic when Adaptive Rendering is enabled
in active simulation. Status 2 imposes pressure level 1 and caps the target at
60 FPS; status >=3 imposes level 2 and caps at 30 FPS, never increasing the
configured target. Severe pressure recovery requires 15 s at status <=1;
missing/stale (>15 s) thermal readings remove the thermal cap. This is separate
from preflight cooldown; fixed graphics are not dynamically thermally adjusted.

Select **Thermal: Adaptive rendering (3 km)** for the five fixed/adaptive
variants above. Cooldown is always enabled. `thermalAdaptiveMetrics` includes
first sampled moderate/severe status, quality levels and imagery activity;
`thermalComparison` records plan/dynamics equality and cool-start verification.
Durations approximate transitions between samples. Compare RF continuity,
thermal state, dropped time and equivalent geometry, not FPS alone. Hot starts
and differing power conditions cannot establish controlled timing regressions.

## Device acceptance and retained evidence

Keep raw dated exports separate from the guide. The latest retained device
series (2026-12-01, application version **0.20.67**, Wassen, one repetition per
case) contains 18 completed collision-free flights, 565,604 physics steps,
and 15/18 observed RF scenarios. All runs reproduced their qualified geographic
plans; the dynamics fingerprints match. This is pre-release evidence for the
0.21.0 feature set, not a test of a separately rebuilt 0.21.0 binary.

### Continuous RF (fixed graphics)

S22 used Balanced/85% with thermal control; S25 Ultra used Quality/100% without
thermal control. All eight flights reached their requested distances with no
contacts. RF continuity passed 7/8 cases.

| Distance | S22 FPS median | S22 valid steps | S22 longest gap / max publication interval | S25 Ultra FPS median | S25 Ultra valid steps | S25 Ultra longest gap / max publication interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 km | 51.49 | 99.858% | 0.108 s / 0.913 s | 81.30 | 99.880% | 0.092 s / 0.877 s |
| 3 km | 46.02 | 99.075% | 0.325 s / 1.305 s | 89.56 | 99.976% | 0.050 s / 0.974 s |
| 5 km | 45.42 | 99.221% | 0.325 s / 1.009 s | 100.09 | 99.985% | 0.025 s / 0.903 s |
| 10 km | 42.35 | 99.331% | 0.325 s / 1.233 s | 104.08 | 99.894% | 0.525 s / 1.390 s |

Gaps are simulated time; publication intervals are wall time. Valid steps
measure availability of a qualified analysis, not signal strength. The S22
passed all four cases, including the first successful 10 km continuity gate.
Its 10 km availability improved from 68.988% on 0.20.60 to 97.928% on 0.20.63
and 99.331% on 0.20.67; the longest gap fell from 205.04 s to 4.33 s to 0.325 s.
The S22 3/5 km availability declined modestly versus 0.20.63 but still passed.
The S25 Ultra 10 km case missed the 0.5 s gap criterion by 25 ms; power saving
was observed during the measured run. Do not relax the acceptance gate.

Both 10 km checkpoints used 255 samples (previously 128), with approximately
40 m maximum gap (previously about 80 m), and neither run recorded a limited
publication (previously 12 each). The sampled maximum estimated RF cache
residency was 43.66 MiB / 48 MiB, with 168 tiles at the final snapshot, no
reported cache timeouts, native fallback batches or byte evictions in the four
exports. S25 Ultra continuous-matrix first-to-last counter deltas include 44
prefetch hits; the S22 recorded none. These are cache-use observations, not
isolated measurements of the performance benefit of prefetching.

### Thermal-adaptive matrix (3 km)

All ten cases completed with no contacts and equivalent qualified plan/dynamics
fingerprints; eight passed RF continuity. All 20 thermal-matrix preflights and
both sets of four S22 continuous preflights reached the cool-start threshold
(28 ready checks in total). One S22 fixed warmup reported a geometry readiness
timeout; its measured startup was ready. Do not interpret that warmup as a
successful readiness check.

| Variant | S22 median FPS | S22 RF availability | S22 longest gap | S25 Ultra median FPS | S25 Ultra RF availability | S25 Ultra longest gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed | 46.24 | 99.206% | 0.242 s | 95.89 | 99.917% | 0.175 s |
| Adaptive 30 | 27.37 | 99.821% | 0.292 s | 95.69 | 99.972% | 0.058 s |
| Adaptive 60 | 42.65 | 94.665% | 9.658 s | 93.63 | 96.384% | 7.533 s |
| Adaptive 90 | 42.21 | 99.226% | 0.183 s | 98.49 | 99.972% | 0.058 s |
| Adaptive 120 | 40.07 | 99.841% | 0.108 s | 98.58 | 99.956% | 0.092 s |

Both adaptive 60 cases had multi-second stale/queued intervals between 2 and
3 km, with maximum publication intervals of 10.272 s (S22) and 8.210 s
(S25 Ultra). Attempts/successes and tile requests stopped advancing across
consecutive sampled snapshots. The last reported terrain wall time was zero;
this does not exclude a pending network or bridge request. The cause is not
established. Reproduce with bounded stage-level RF request/queue/watchdog
tracing; preserve cancellation, stale-result rejection and observation validity.

S22 adaptive 30/60/90 measured runs reached moderate but not severe status;
120 reached severe at approximately 108.7 s and the thermal cap fell to 30 FPS.
The 90 target was capped at 60 FPS under moderate pressure. The S25 Ultra 60
variant reached moderate at approximately 169.3 s; no S25 Ultra measured thermal
case reached severe. S25 Ultra adaptive 30 stayed at level 0 and imagery bias
was active for 97.0% of sampled wall duration, versus 32.4% at 60 and 0% at
90/120. Fixed Quality had 100% sampled bias activity. These are controller
states, not confirmation of visible texture residency or reduced energy use.
The S25 Ultra 30 target still rendered at a median of 95.69 FPS without a thermal
cap: FPS targets are quality-control goals, not universal cadence limits.

Thermal comparisons are observational: graphics profiles differ across devices,
brightness changed between/within some runs, power saving changed during S25
Ultra warmup/continuous testing, and resident caches carry over between cases.
One repetition does not establish a reproducible optimal FPS target. Repeat
with controlled brightness/power state, rotated order, longer sustained phases
and at least three repetitions before claiming thermal or timing superiority.

### Windows validation (v0.21.0, December 1–2, 2026)

Three Windows exports contain 13 completed measured flights, all with zero
contacts, zero reported dropped physics seconds and arrival at the requested
range. Eleven meet the RF continuity gate. The renderer identifies an AMD
Radeon RX 6900 XT via ANGLE/D3D11 (Chromium 158). The two continuous matrices
share the recorded-route hash and geographic altitude envelopes, but Quality
uses 240 Hz physics and a 2560 × 1369 render buffer; Balanced uses 120 Hz
and 2176 × 1163. The effective dynamics fingerprints differ between these
profiles. Do not attribute their differences to one setting alone.

| Range | Quality FPS | Quality RF availability | Quality gap / publication interval | Balanced FPS | Balanced RF availability | Balanced gap / publication interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 km | 54.49 | 99.9618% | 0.029 / 1.076 s | 57.49 | 99.9891% | 0.008 / 1.069 s |
| 3 km | 54.38 | 99.7915% | 0.229 / 1.601 s | 58.44 | 99.9762% | 0.025 / 1.044 s |
| 5 km | 53.82 | 99.9235% | 0.104 / 1.314 s | 57.90 | 99.9345% | 0.225 / 1.196 s |
| 10 km | 54.44 | 99.9963% | 0.025 / 1.151 s | 59.42 | 99.9988% | 0.008 / 1.071 s |

Gaps use simulated time; publication intervals use wall time. Quality passes
three of four cases (3 km exceeds the 1500 ms publication limit); Balanced
passes all four. At 10 km the two runs record six invalid steps out of 162481
and one out of 81242, respectively. No limited RF publications occur in any
of the 13 cases. The sampled RF cache peaks at approximately 44.79 MiB and
172 resident tiles, within the estimated 48 MiB/256-entry budget; no sampled
fallbacks, timeouts or byte evictions are reported. Three prefetch hits are
observed in the adaptive matrix (counter delta); no benefit is isolated.

| 3 km variant | Median FPS | RF availability | Longest gap | Maximum publication interval | Imagery activity |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed Quality | 50.19 | 99.7140% | 0.600 s | 1.063 s | 100% |
| Adaptive 30 | 48.70 | 99.7855% | 0.450 s | 0.852 s | 85.1% |
| Adaptive 60 | 50.60 | 99.7458% | 0.429 s | 1.012 s | 0% |
| Adaptive 90 | 51.38 | 99.7359% | 0.446 s | 1.025 s | 0% |
| Adaptive 120 | 51.22 | 99.9623% | 0.079 s | 1.042 s | 0% |

All five adaptive-matrix runs have equivalent geographic plans and dynamics.
Only fixed Quality fails RF continuity (600 ms gap). The Android adaptive
60 multi-second stall is not reproduced here. All ten thermal preflights
report unavailable; no thermal or cool-start conclusion is possible on
Windows. The adaptive 60/90/120 cases spend roughly 95.5% of sampled duration
at level 2 with no additional imagery bias activity, without a substantial
FPS gain over fixed Quality. Investigate whether adaptation is responding to
a cadence or presentation constraint rather than a controllable scene cost.

Across the continuous matrices, median sampled CPU scene p95 falls from 13.90
to 10.85 ms, GPU render p95 from 14.73 to 10.48 ms, and scene command count
from 677 to 490.5. CPU and GPU intervals may overlap and must not be summed.
The Quality buffer contains about 11.7 times as many pixels as the S25 Ultra
Quality buffer (384 × 783); raw FPS is not a hardware ranking. Display refresh,
presentation timing and desktop CPU identification are unavailable in these
exports. Profile the effective presentation cadence, WebView compositor,
scene submission and GPU work at controlled resolution, physics frequency
and scene settings before attributing the apparent cadence plateau.

Strict obstacle coverage verification remains false in all 13 cases despite
successful infrastructure verification and zero observed hash mismatches.
For example, Quality 10 km has 348/442 complete-near snapshots and 440/442
near-geometry-ready snapshots; Balanced has 424/444 and 444/444 respectively.
Physical/visual readiness, revision-pending coverage and RF continuity are
separate outcomes. Zero contacts do not prove absence of missing geometry.
Keep collision readiness conservative and investigate visual chunk backlog
without reducing protected physical coverage.

These are single-repetition observations; caches carry over and desktop
thermal telemetry is unavailable. Sources: local exports
`fpv-performance-1796163635788.json`, `fpv-performance-1796167823832.json`
and `fpv-performance-1796170257174.json`.

### Remaining validation

Repeat the failing adaptive 60 and S25 Ultra 10 km cases, manual fast turns and
mountain approaches, targeted contacts and Hold/Rescue cases. Exercise 20/50 km
event scenarios where a candidate qualifies; report skips honestly. Repeat
controlled Windows/browser checks, real-telemetry calibration and sustained memory/thermal
tests separately. Store intentionally retained data under
`tool/benchmarks/reference/` only with provenance and applicable rights; private
exports stay local. Report failed and unrun tests as such.

### Building appearance validation

The optional `materials` and `detail` presets extend the existing Swiss building shader. The default `legacy` keeps the previous workload. No new draw calls, tile requests, geometry or textures are introduced. The source preset and Performance/Compatibility profiles bypass procedural modulation. Detail is enabled only in Quality, fades from 45 to 110 m eye distance, and is antialiased using derivatives. Spatial colours use a fixed Swiss metric basis rather than tile-local coordinates; this is a smooth synthetic spatial field, not a stable per-building identifier. LOD geometry changes may still move the surface samples. No semantic or orthophoto inference is claimed. Textured/vertex-coloured surfaces bypass modulation. Tunnel clipping is composed independently.

For device evaluation, repeat the same urban route with the same physics frequency, map layers, render resolution, camera path and cache warmup using Source, Legacy, Materials and Materials & details. Capture median FPS, frame p95, CPU scene and GPU render time, actual appearance preset, and collision/RF validity. Run at least three counterbalanced repetitions for each profile on S22, S25 Ultra and desktop. Compare against the retained v0.20.0 reference where settings and route are comparable; otherwise use a new controlled legacy baseline. Do not claim a mobile budget pass until device results are available. Inspect roof/facade transitions, textures, reloads and near/far fades visually.

### Vertical reference microbenchmark

Run `node tool/benchmarks/benchmark_vertical_reference.cjs` to measure
shared Swiss grid interpolation and processing of 100 synthetic local
instanced-content headers. Record device/Node version separately when
comparing runs. This CPU benchmark is not a live rendering, RF or physics
benchmark and does not qualify additional geographic providers.

### Desktop urban scene stability preview (0.21.18+140)

With the nationwide experimental datum flag, official desktop scene layers
use a bounded per-profile cache policy. Low-memory devices (reported device
memory at most 4 GiB) and mobile retain the previous policy. In balanced mode,
buildings start at 48 MiB, vegetation at 24 MiB, structures at 16 MiB. After
three consecutive one-second observations of memory-adjusted SSE exceeding
requested SSE by 15%, the affected cache grows by 1.5x up to 96/48/32 MiB.
Budgets do not automatically shrink on short recovery; profile/navigation
changes still apply the relevant ceilings. These are per-tileset budgets,
not GPU or total process limits. Map-mode building requests use sibling
preloading and disable movement culling and foveated SSE; flight mode keeps
movement-aware limits.

The default desktop experiment increases artificial header group size from
64 to 512 nodes. A/B comparisons use `FPV_LEGACY_SCENE_RENDERING_TEST=true`
with the same datum flags to restore old settings. An additional diagnostic
`FPV_WIDE_SCENE_HEADERS_TEST=true` admits groups up to 16,384 nodes, **not**
unbounded eager construction of national manifests. The normal production
mode remains unchanged. Observe `FPVManager.sceneStabilityObservation()` to
compare selected/ready tiles, load/unload events, memory-adjusted SSE, cache,
fragment counts and phase. Hold the camera stationary in Zurich (for example
47.3744° N, 8.5404° E), then repeat the same camera movement and graphics
profile in the legacy comparison. The live test must check for visible holes
rather than inferring absence from counters alone.

Reproduce the synthetic header CPU/heap benchmark in independent processes:

```powershell
node --expose-gc tool/benchmarks/benchmark_scene_stability.cjs partition 128
node --expose-gc tool/benchmarks/benchmark_scene_stability.cjs coarse 128
node --expose-gc tool/benchmarks/benchmark_scene_stability.cjs preserve 128
```

The 16,384 generated content headers cover a synthetic Zurich extent. The
partitioned path measures initial construction before deferred fragments load;
the unpartitioned path constructs the entire tree. This benchmark is not a
live city render, device FPS, GPU allocation or maximum memory measurement.
Large eager trees are deliberately not the runtime default.

### Stationary urban churn and mesh fallback (+141)

Build 140's second Zurich idle series settles after about 10 s (no further
load/unload or selection changes for the remaining samples). High occupancy or
normal initial loading alone is not evidence of ongoing tile thrashing. The
existing experimental desktop cache starts at the previous nominal budgets. A
further growth path up to 256 MiB for balanced/quality buildings requires >=8
GiB reported device memory, stationary camera orientation/position, >=90% cache
occupancy and both loading and unloading at >=2 events/s for three checks.
No automatic growth beyond the old cap on mobile, unknown memory, or while
navigating. Normal SSE-triggered nominal growth remains. The additional cache
is experimental; actual GPU/CPU memory headroom and frame times are not proven
by the reported device-memory estimate. Measure with
`await FPVManager.measureSceneStability()` and copy the returned data separately
in DevTools. The b3dm fallback is CPU bounded and cooperatively yielded; real
browser frame-time and RF/collision acceptance remain open.

### Live scenery RF continuation between moving observations (+149)

The first scenery RF calculation still runs on the original captured terrain
observation with the ordinary 6 ms per-band BVH deadline. A resumable traversal
can receive at most eight additional cooperative timer slices (16 ms delay,
160 ms elapsed cap, 2 ms per-band BVH deadline). These deadlines govern BVH
work, not all JS, render, or GPU work. Record actual additional wall time in the
infrastructure scheduler. Keep the exact original ray, observation ID, expiry
and capture-to-publication age; additional slices never sample terrain or move
the endpoints. Only identical rays can reuse traversal state. Do not rebuild
unchanged line/Fresnel geometry on each slice. Cancel when a newer observation,
flight/mode/station/provider or scenery revision supersedes the work, when
freshness expires, or when the latest pose is missing, older than 750 ms or
more than 10 m from the captured target (including height in the same datum).
No pending work is retained across quiescence or disposal. Partial clearance
cannot establish RF recovery; confirmed terrain or modeled loss remains subject
to the existing observation and failsafe rules. The 10 m threshold only bounds
continuation of an existing observation; it is not a ray-equivalence tolerance.

Read `FPVManager.liveRadioObservation()?.sceneryContinuation` for started,
slices, completed, cancelled, budgetExhausted, driftRejected and pending. Compare
counter deltas over a repeated route, along with terrain observation age,
scenery band completion, RF availability and frame p95. The deterministic moving
replay tests, including the bundled FPC with 975,919 triangles, use artificially
limited work counts; they are not wall-time, mobile or actual-flight acceptance.

`FPVManager.nativeModelCollisionObservation()` reports the last bounded native
depth probe, its age, and whether selected-content identity is known. A cached
contact must revalidate both source and target selection identity before use.
Unknown selection allows a fresh positive probe at its exact horizontal point
only; no sideways transfer. Quarantine padding accounts for latitude. These
changes do not construct a CPU BVH for native b3dm, certify missing surfaces as
clear, or change the approximate top-surface collision into a wall/triangle
collision. Native triangle extraction, residency ownership, material semantics
and combined RF/physical admission remain separate release requirements.


### Renderer RF evidence and vertical residency attribution (+150)

The legacy `FPVManager.liveRadioObservation().enabled` field describes the optional
HUD diagnostics stream, not whether live RF monitoring is enabled. Use
`monitorEnabled`, `diagnosticsEnabled`, `monitorPoseKnown`, `flightActive`, and
`flightPaused` to distinguish these states. A terrain sampling success alone is
not a valid final renderer RF observation. Inspect `observationQuality`,
`observationId`, `observationErrorCategory`, `observationReason`, and `scenery`.
A null scenery report means no report is currently retained; it does not prove
that no scenery work ever happened. The `sceneryEvaluations`,
`sceneryIncompleteEvaluations`, and `sceneryContinuation` counters are cumulative
for the renderer lifetime, including additional continuation slices.

Performance recordings now contain two independent RF views: `rf` remains the
Dart controller/terrain-profile metrics; `radioRenderer` is the renderer-owned
snapshot of final RF quality, monitor state, training override, cumulative work,
and bounded per-band diagnostics. Active physics benchmarks retain
`radioRendererStart` and `radioRendererEnd` as endpoint snapshots, so cumulative
counters can be compared within a run. Never subtract counters across a renderer
reload. Full console observations retain the original detailed reports; the
performance export does not copy their arbitrary strings or coordinates. Export
metadata and raw rows include `applicationBuildNumber` as well as semantic version.

`layerStats.<layer>.verticalQualification` contains bounded header and mesh
counters, including requested work, successful correction, ever-ready tiles and
current residency; `layerFailed` distinguishes an observed tile failure from a
partial layer. A null value means no experimental counter set exists. The
separate `structureQualificationStart` and `structureQualificationEnd` fields in
active physics runs retain those endpoint counters. These metrics do not establish
local coverage for the entire flight and do not override existing verification.

The derived reference `tool/benchmarks/reference/desktop_live_rf_acro_2026-12-15_summary.json`
records the three supplied Windows RTX 2070 matrices (51 runs, 1255 raw rows),
including SHA-256 of each original export. The original exports report 0.21.18
without a build number. All runs technically completed, but every measured
structures sample is partial. Of 27 continuous RF runs, 11 pass the recorded
continuity gate; none of the three 10 km runs do. Longitudinal terrain sampling
and reproducible obstructed checkpoints are not complete scenery RF or live
failsafe evidence. The thermal data are unavailable on this desktop. These
measurements are a diagnostic baseline, not a production or mobile approval.


### Build 150 desktop observations and build 151 admission backpressure

The derived `tool/benchmarks/reference/desktop_build150_2026-12-15_summary.json`
binds two original Windows RTX 2070 recordings to source hashes. The Acro
matrix completed 24 runs / 654 snapshots; a separate 363-row recording has
331 active, unpaused samples. All are build 150. Active Acro snapshots are
653/654 valid RF, but all 654 have zero active imported collision triangles;
no scenery RF BVH nodes or triangles were observed. The active free recording
contains 300/331 valid renderer RF snapshots (18 stale, 8 pending, 5 error).
These are snapshots, not duration-weighted continuity or 10 km acceptance.
The model-approach cases now record a targeted obstacle model contact in all
three repetitions; this does not establish native b3dm triangle collision.

At the Acro endpoint, meshFailed and meshQueueRejected are both 139; in the
free recording both end at 204. The old loader throws on a full correction
queue, Cesium marks the tile failed, and the experiment permanently rejects
that URI. Build 151 defers marked tile admission before download instead;
ordinary Cesium traversal can request the tile again when capacity is free.
No CPU qualification, cache capacity, geometry or RF decision was changed.

`sceneTileLoading` exports the following bounded counters and
`FPVManager.sceneStabilityObservation().tileLoading` exposes the same snapshot:
`meshRequestLimit` (4), `meshRequestsActive`, `meshRequestsPeak`,
`meshRequestsAdmitted`, `meshRequestsDeferred` (one per tile until its next
admission attempt), and `meshRequestsSchedulerDeferred` (native scheduler
returned no promise). The counters are registry-lifetime diagnostics, not
unique national URI counts. Deferred admission is not a permanent tile error.
In a fresh session the existing `meshQueueRejected` counter should remain zero
under ordinary operation. A genuine failure or unexpected guard breach still
fails closed. A locally unrequested or nonresident tile is not qualified for
collision by this change; native GPU acceptance and mobile budgets remain open.


### Build 151 live backpressure and native CPU geometry pilot (build 152)

`tool/benchmarks/reference/desktop_build151_2026-12-15_summary.json` records
two consecutive Windows build 151 recordings (150 + 94 snapshots). Both
report zero mesh queue rejections and zero mesh failures. The shared admission
counters reach a peak of four active requests, 71 admissions, 290 own-budget
deferrals and 1710 scheduler deferrals; do not sum cumulative counters across
recordings or equate them to unique tiles. Four requests remain active at the
end of the second recording; a bounded recording cannot establish complete
queue drainage or nationwide coverage. The largest observed mesh has 152792
vertices and a computed chord bound of 0.06817 m.

Active renderer samples are 108/117 valid in the first recording and 35/38
in the second (143/155 combined, not a duration-weighted continuity metric).
The second recording has 10032 active imported collision triangles for all 38
active samples; all 35 published valid per-band scenery observations are
complete, with no pending continuations. This exercises the live BVH queries,
not the budget-exhaustion continuation case. Terrain latency and publication
spikes remain visible. Idle FPS must not be compared with active-flight FPS.

The build 152 offline pilot measures eight captured native b3dm meshes in
`tool/benchmarks/reference/native_structure_cpu_pilot_build152.json`. It
validates identical render bytes, preserved geometry and BVH query agreement,
not GPU or mobile throughput. FPC1 creation is offline only; it is not called
by the streaming factory, has no impact on the live collision configuration,
and does not yet replace GPU picks. Feature-level identity, local residency
and bounded worker-based build/admission are prerequisites for runtime use.


### Native structure CPU shadow performance (build 153)

For the experimental nationwide structures path, inspect
`FPVManager.sceneStabilityObservation().layers.structures.nativeCpu` or the
`layerStats.structures.nativeCpu.*` fields in an ordinary performance recording.
The worker creates a validated BVH from the corrected render bytes, including
cache hits, after factory acceptance; CPU residency requires native tileLoad.
One worker per owner; 48 MiB desktop / 24 MiB mobile accounted payload caps,
4 / 2 pending jobs. `peakBytes` is reservation accounting including inputs and
maximum output, not peak JS heap or GPU memory. `retainedBytes` counts the
currently stored FPC bytes. `copyTotalMs`/`copyMaxMs` measure main-thread source copies;
`workerTotalMs`/`workerMaxMs` measure successful worker wall time including startup
and transfer (not CPU time). `budgetDeferred` is expected under pressure and
is not a native mesh failure. Workers are terminated on completion/cancellation.
The shadow path does not yet replace depth picks or change RF results; expect
some extra copy/worker cost, not a measured FPS improvement. Compare actual
resident counts, failure reasons and frame timing on the same route before
connecting these records to active collision queries.


### Native CPU contact comparison (build 154)

The source-hashed `tool/benchmarks/reference/desktop_build153_2026-12-15_summary.json`
records 201 Windows snapshots (200 s), with 28 successfully published CPU jobs,
2 cancelled jobs, no failures or budget deferrals, peak 10 resident meshes and
11.22 MiB accounted payload. One successful job took 4.20 s wall time; this
is not an isolated CPU benchmark. `workerComputeSamples`, `workerComputeTotalMs`,
`workerComputeMaxMs`, `workerExtractMaxMs`, `workerBvhMaxMs`, `workerValidateMaxMs`
and `workerOverheadMaxMs` separate worker-local elapsed phases from round-trip
wall time. `slowestWorker` records all phases and sizes for the same slowest
job, without its URI. The residual includes startup, transfer and scheduling; none of
these counters measure exclusive CPU time.

During performance recording only, the native rendered-depth collision path
also observes a short swept sphere against selected, ready, transform-matching
native structure CPU meshes. It samples at most once per 100 ms for ordinary
contacts and also on an existing positive depth contact. The cooperative
work limit is 2 ms, 1024 nodes, 256 triangles and 512 selected tiles; a single
triangle operation or main-thread scheduling delay can exceed the wall target.
No extra GPU readbacks or collision decisions are introduced. Inspect
`FPVManager.nativeModelCollisionObservation().diagnostics?.nativeCpuShadow` or
`infrastructure.modelCollision.nativeCpuShadow.*` in recording exports.
`sampled` means all broad-phase candidates in that bounded selected scope were
tested; `partial`, `unavailable`, `budget` explicitly do not establish coverage.
The counts compare two observations for the same physics sweep, not necessarily
the same feature or surface. A budget-stopped positive fraction is a confirmed partial hit, not necessarily
the earliest hit. The GPU path is an approximate cached top surface
and may report another layer. No feature mapping, clipping/exclusion equivalence,
complete local coverage, RF change or performance approval is asserted.

### Build 154 desktop evidence and header CPU shadow (build 155)

The two consecutive Windows / RTX 2070 Balanced, 120 Hz recordings are
summarized in `tool/benchmarks/reference/desktop_build154_2026-12-15_summary.json`
with their source SHA-256 values. The second recording carries cumulative native
CPU and streaming counters from the first; compare deltas, not the sum of final
counters. Of 262 active, unpaused renderer snapshots, 250 were valid RF
observations (95.42%, not a duration-weighted link reliability measure).
Median active FPS was 64.46 and 78.58 on the two different flights.

The shadow produced 2,233 observations (1,990 unavailable, 241 partial,
2 budget-limited), 12 existing depth contacts, **zero CPU triangle tests** and
zero fully sampled comparisons. The 241 tested misses are BVH broad-phase
misses, not a demonstration of triangle-level agreement. Peak managed CPU
payload was 17.15 MiB of 48 MiB. The slowest successful worker took 1,132.6 ms,
of which 158.3 ms was timed inside the extraction/build/validation phases and
974.3 ms remained unallocated. This is wall time, not measured exclusive CPU
execution or proof that startup alone caused the delay.

Build 155 opportunistically stages header-corrected b3dm content from the pinned
Swiss structures revision. A separate local nested Draco worker is initialized
only for compressed header content. CPU geometry is extracted from the original
bytes and final native matrix, not a second vertical transformation. It does
not wait in the native render path, except for the bounded source byte copy and
synchronous admission checks already used by the CPU registry.

The existing 48/24 MiB desktop/mobile managed-payload budget, single active
CPU job and four/two total pending-job cap remain. Header admission is limited
to one pending header job, leaves a pending slot for vertex work and requires
that the resulting total accounted payload fits half the configured budget.
Vertex jobs take priority in the waiting queue (an active header job is not
preempted). Before parsing counts, a header job reserves the maximum FPC payload
for 200,000 vertices and 200,000 triangles, plus its source bytes. This is not
an upper bound on the decoder or worker heap. Deferred content may remain
unavailable until it is imported again.

New recording fields under `layerStats.structures.nativeCpu`:
`headerStaged`, `headerStarted`, `headerBuilt`, `headerPublished`,
`headerFailed`, `headerCancelled`, `headerDeferred`, `headerResident`,
`headerWorkerTotalMs`, `headerDecodeSamples`, `headerDecodeTotalMs` and
`headerDecodeMaxMs`. Header decode time is a subset of extraction wall time,
including local decoder initialization and nested worker scheduling. Under
`infrastructure.modelCollision.nativeCpuShadow`, `headerTested` counts fully
traversed header tile candidates (not samples), `headerTriangles` counts
triangle tests and `headerCpuHits` counts observations with a positive header
contact, even when other candidates remain incomplete. No collision decision,
RF policy or GPU query is changed. Device acceptance remains required.

### Build 155 missing collision evidence and targeted recovery (build 156)

The source-hashed `tool/benchmarks/reference/desktop_build155_2026-12-15_summary.json`
records 88 Windows / RTX 2070 Balanced, 120 Hz snapshots over 87.27 seconds.
All 68 active, unpaused snapshots had model collision enabled and supported,
but none exposed a cached native top-height result. There were 520 scheduled
height reads, 501 residency invalidations, 14 exclusion invalidations and no
reported native GPU contact. These counters do not identify a particular
missed building or bridge. The independent physical obstacle path reported
910 positive collision queries (not 910 distinct crashes). The CPU structure
shadow produced 524 observations, including 170 tested header candidates,
321 BVH nodes and zero triangle tests or CPU hits; no CPU authority is justified.
Header publication advanced from 27 to 68 during this recording; the counters
already contained work before recording started.

Build 156 supplements rather than replaces the native top-height probe with
one deferred directional ray per adaptive ray interval (350–2500 ms).
Only positive hits within a 3–15 m acceptance distance are retained, and only
for a visible native building or structure feature. A later physics segment
must pass within the aircraft radius plus 5 cm of that exact point, while
approaching in the sampled direction. Source content, selection, visibility,
transform, replacement revision and a 500 ms maximum age are revalidated.
This does not extrapolate a wall or fill the space below a bridge deck. It is
still an approximate GPU pick, not continuous triangle collision: a fast turn,
missing tile, unsupported feature, grazing contact or GPU stall can cause a miss.
An accepted or slow (>12 ms) directional pick skips the additional top-height
read; a cheap miss can use the existing height path. Native CPU shadow and RF
policies remain unchanged. Monitor `infrastructure.modelCollision.rayAttempts`,
`rayHits`, `rayBuildingHits`, `rayStructureHits`, `rayContacts`,
`rayBuildingContacts`, `rayStructureContacts`, `rayInvalidations`, `rayMs`,
`rayMisses` and `rayFailures`. `pickMs` continues to mean top-height reads only.

Published procedural bridge supports now provide their own bounded CPU
collision sweep in the same ENU reference as their 12-sided rendered prisms.
The radius-expanded half-space intersection is conservative around corners and
caps, not an exact swept sphere or surveyed pier. Pending or hidden supports
cannot collide. Compare `bridgeSupports.physicalQueries` and
`bridgeSupports.physicalContacts` against deliberate pier/clear-gap flights.
Verify roof, facade, deck top, deck underside, open space under decks and the
working obstacle models separately; repeat with recording disabled. Do not
promote the native CPU shadow to authority on the basis of these counters.


### Build 157: sustained directional native contacts

Build 156's Windows run (`desktop_build156_2026-12-15_summary.json`) recorded
141 directional picks, 11 accepted hits and eight contact queries (two
buildings, six structures). The 581 top-height reads still produced 524
residency invalidations. The user confirmed stopping against facades, piers,
masts and cranes, but reported gradual penetration through roofs and deck tops
and undersides under sustained input. The original directional contact was
consumed on its first hard stop; subsequent fixed steps could move again
before a new GPU read. The existing top-height fallback remains observationally
weak and is not promoted to a persistent geometry claim.

Build 157 retains a consumed, positive directional contact separately from
unconsumed ray observations. Each subsequent inward sweep must still approach
and pass within the aircraft radius plus 5 cm of the original picked point.
The held point is released on retreat beyond its local retention distance
(at least radius + 35 cm, or the pre-contact distance + 15 cm), passage behind
the point, source unload/hide/replacement, changed transform, replacement
revision, disabling collision or flight reset. Republishing the same enabled
preference does not discard the held contact. Reverse and tangential escape
are permitted; no infinite roof plane or filled bridge volume is inferred.
The held point can outlive the 500 ms fresh-ray window and camera selection
changes, but only while the identical feature/content/tile is ready and its
source remains visible. This is a conservative local approximation: a retained
LOD may not match the currently selected surface exactly. Unconsumed rays still
require current selection and the 500 ms age check. The uncertain height fallback
is suppressed while escaping the held contact, and retains its previous
single-contact semantics elsewhere.

Repeated inward contacts require no new GPU query. `rayLatches` counts newly
held contact points; `rayHeldContacts` counts subsequent blocked sweep queries;
`rayHoldReleases` and `rayHoldInvalidations` describe release events and source
invalidation respectively; `rayHeld` and `rayHeldSource` expose held state.
`rayContacts` and source-specific contact counters now include repeated queries,
not separate impacts. Rate-limit repeated-contact CPU shadow observations to the
existing 100 ms cadence. Retain the native CPU shadow and all precision gates.
Tests cover six seconds of sustained real Advanced simulator steps at
60/120/240 Hz, both directions, plus deferred acquisition and ten seconds of
local contact hold. This does not guarantee initial hit acquisition or exact
collision coverage; repeat the roof, deck, gap and obstacle live checks with
recording enabled and disabled.

### Native building CPU contact pilot (build 158)

The manual build 157 evidence (`desktop_build157_2026-12-15_summary.json`)
separates initial acquisition (58 accepted directional hits, 25 consumed
latches, 26 invalidated unconsumed rays) from persistent contact (5,433 held
sweep queries, no source-invalidated held contacts). These counts are not
labelled impacts. The prior CPU shadow covers structures only; its zero
triangle tests cannot establish reliable building collision. The separate
geographic RF matrix is not a building-contact acceptance test.

With the existing nationwide and building/terrain datum experiment flags,
corrected official building content under the pinned `20261116` release
carries a small capture marker. Both native b3dm and standalone GLB factories
can stage the original static geometry and its actual corrected matrix in a
separate CPU registry. No second height conversion or modification of render
bytes is performed. Decode and FPC1 BVH construction run in a worker; reuse
one successful worker/local Draco decoder rather than launching one per tile.
Payload accounting is capped at 48 MiB desktop / 24 MiB mobile, with at most
8 / 4 pending building jobs and one active job. This is additional to the
unchanged structures registry, and does not include renderer memory, worker
heap or temporary WASM decode allocations. Nearer content can evict distant
queued/resident entries; active work is not preempted. Budget-deferred,
unsupported or evicted content is not automatically re-fetched/re-admitted
until the native loader imports it again.

Only published, ready content with matching content identity and matrix can
supply a positive CPU collision. Selected content and nearby resident leaves
not represented by a currently selected ancestor contribute to a frame-local
candidate shortlist. Sweeps use the existing FPC1 geometry in local ENU, with
1 ms / 1,024 nodes / 256 triangle-candidate work limits per query and no GPU
readback. The deadline is cooperative, not a hard wall-clock guarantee. A
positive triangle contact hard-stops the movement; negative, missing or
budget-limited results are not coverage claims. Initial overlap permits
movement with a nonnegative separating derivative against the intersecting
nondegenerate triangle, but not further penetration. Building collision is
bypassed for replacement rules, clipping, active tunnel aperture shaders and
unqualified foreign shaders/styles because the CPU source cannot prove feature
visibility equivalence. The native directional and approximate height fallback
remain available. Native structures CPU geometry is still shadow-only; RF is
unchanged. This is a scoped simulation pilot, not production provider approval.

Inspect `layerStats.buildings.nativeCpu.*` for worker publication, failures,
`workerReuses`, `evictedForNear`, accounted/resident bytes and geometry counts.
`infrastructure.modelCollision.buildingCpuQueries`, `buildingCpuHits`,
`buildingCpuTriangles`, `buildingCpuNodes`, `buildingCpuMs`,
`buildingCpuUnavailable`, `buildingCpuPartial`, `buildingCpuBudget` and
`buildingCpuErrors` distinguish exact positive sweeps from the GPU fallback.
New directional acquisition counters separate expired, selection-invalidated,
source-invalidated, superseded, positionless, out-of-reach and rejected-source
probes. No extra build flag is required. Synthetic static GLB/b3dm native import
and actual worker tests cover wall/roof contacts, open space, sustained input,
escape and content identity; real Swiss building tiles and Windows/mobile
acceptance still require measurement. Unsupported glTF layouts, streaming gaps
and approximate fallback acquisition can still cause missed contacts.


### Local native collision authority and structure contact pilot (build 159)

`desktop_build158_2026-12-15_summary.json` records the build 158 manual
flight: 168 building CPU publications, 135 maximum resident meshes and
9,156 unavailable building CPU queries with zero triangle tests. All 76
active/unpaused samples contained six tunnel apertures. The global
`portalApertures.length` guard in build 158 could bypass every CPU sweep even
when all apertures were distant. The recording did not include per-query gate
reasons or labeled railway/road bridge contacts.

The native building and structure paths now reject only sweeps intersecting a
conservative oriented box for a possible portal shader discard. The box is
computed in ECEF from the same floor, across/along axes, width, approach/exit
length and both grades as the shader; the entire segment is tested with the
aircraft radius plus 0.15 m padding. The entire box is excluded even for round
or vaulted openings, deliberately more conservative than the actual discard.
Malformed bounds and a stale/foreign shader, style or external clipping retain
fallback. Existing building replacement and regional terrain gates remain.
This is not a triangle-level shader-clipping equivalence implementation.

Under the existing national Swiss datum experiment, already validated native
structure CPU meshes can now provide positive two-sided swept-sphere contacts
just like building meshes. No guessed bridge deck height, extruded bridge
solid or road-only classification is required. Only identity/transform-matched
published resident tiles can contribute. A nearby off-camera leaf is admitted
only when it is not represented by a currently selected ancestor. The nearest
shortlist is evaluated in a 1 ms / 1,024-node / 256-triangle cooperative budget
per layer, returning on the first confirmed positive. The physical caller uses
hard stop, not an estimated fraction or normal; `fraction:null` is intentional
for positive-only mode. The original shadow sweep still computes a first-hit
fraction when explicitly requested. Shadow comparisons do not run on a
structure CPU hard stop, because that preempts GPU contact acquisition.

Successful structure workers now reuse their local Draco decoder; the original
structure registry budget, single active worker and vertex-priority/header
admission restrictions remain. The two layer budgets are separate, not a 1 ms
combined guarantee. Missing, evicted or deferred content is still subject to
GPU directional/height fallback; no coverage claim follows from a miss.
No RF changes, no geometry for missing provider tiles is fabricated and
`productionApproved` remains false.

Inspect `infrastructure.modelCollision.buildingCpu*` and `structureCpu*`.
`UnavailablePortal`, `UnavailableVisual`, `UnavailableLayer`,
`UnavailableMesh`, `UnavailableNoCandidate`, `UnavailableOther` and `Skipped`
separate local aperture suppression, visual incompatibility, missing layer,
missing resident mesh, no near candidate, other unavailability and policy
bypass. `Hits` counts positive sweeps, not unique crashes. A no-candidate result
is not an error and does not imply complete geographic coverage. Test repeated
high-speed wall and roof approaches, both directions across a railway deck and
road deck, gaps and open underside, plus tunnel and pier/obstacle regression.
The supplied log cannot identify which bridge was tested or determine its
source geometry coverage; live acceptance still requires those checks.


## Native speed and contact Acro matrix (build 162)

Select **Acro: 180 km/h / native collisions / RF** in the developer benchmark
menu. Use a valid saved Swiss route as the spawn and initial heading (not as a
teleported trajectory). Keep the existing national datum and layer experiment
flags. Native buildings and structures must be visible and loaded. Matrix
`acro-speed-native-v2` has nine cases per repetition, each with a separate
warmup and measured pass (27 measured passes at three repetitions):

| Scenario | Command | Evidence |
| --- | --- | --- |
| `speed-course` | 50 m/s straight, curved turn, reverse, brake | actual speed, course changes, RF coverage |
| `speed-terrain-course` | same maneuvers, terrain-following envelope | speed, turns, measured AGL, RF |
| `native-slow-contact` / `native-fast-contact` | building wall, 3 / 50 m/s | actual source triangle and impact speed |
| `native-structure-slow-contact` / `native-structure-fast-contact` | structure wall, 3 / 50 m/s | actual source triangle and impact speed |
| `native-roof-contact` / `native-deck-contact` | horizontal building / structure face, downward 3 m/s | actual source triangle and impact speed |
| `bridge-pier-contact` | generated bridge support, 3 m/s | actual support identity and impact speed |

Each run is limited to 150 simulated seconds. Guided Advanced physics uses the
configured propulsion and battery; the test temporarily overrides speed and
acceleration guidance limits, not the saved aircraft. It is not raw-stick
freestyle. The high-speed criterion is at least 49 m/s measured (176.4 km/h),
slow impact 1–4 m/s. Courses require measured course changes of at least 60°
and 120°. The terrain course evaluates six heading candidates and sampled
terrain envelopes, with nominal 55 m clearance and measured course limits of
30–180 m AGL. Difficult terrain may make a course unexercisable. Horizontal
building/structure faces are geometric candidates, not verified roof/bridge
semantics. Generated pier contacts exercise generated support geometry, not
native surveyed pier geometry.

Search uses up to 48 diverse targets within 420 m, from a bounded subset of
resident native BVHs (including eligible off-camera leaves). It checks both
sides, oblique approaches, sampled terrain and known positive collision
geometry. Fast runway candidates are estimated from available propulsion and
guidance acceleration, not guaranteed flight distances. Search stops after at
most 96 attempts or a checked wall-time deadline between asynchronous calls.
Prioritize available native geometry along the planned corridor without forcing
new downloads. Warmup and measurement prefer and revalidate the exact prior
plan. Actual production CPU contact must match tile, triangle, vertex signature
and world center; generated supports must match support identity/signature.
Directional ray or depth contacts are separately recorded, not substituted for
exact native triangle evidence. Same resident inputs are deterministic, not
identical results for changing streamed LODs, terrain or aircraft. Missing
geometry, unsafe approach, unrelated contact and insufficient speed/RF evidence
are explicitly not exercised. This is a simulator test, not real-flight planning.

The native RF shadow scans a bounded selected subset, at most 0.5 ms of traversal
budget per layer; it reports positive line crossings only. A negative or budget
result never means clear RF geometry. Terrain RF remains authoritative, and
rescue is disabled during these intentional contact tests. Per-stage RF valid/
invalid steps, accepted publications (including endpoint-only paths), ages,
vertical motion/range and native shadow counters are exported. The build 161
reference `desktop_build161_2026-12-16_summary.json` records zero accepted climb
publications under the old three-sample evidence filter; it cannot establish
that no RF updates occurred. Motion-driven telemetry uses a 120 ms floor;
vertical drift is included in query urgency, and complete profiles can be
recomputed for an identical horizontal path with updated receiver altitude.
Freshness limits are not relaxed. Keep the existing 1/3/5/10 km RF matrix for
continuity qualification.

Monitor `deferredRetained`, `deferredReadmitted`, `deferredParked`,
`deferredRestored`, `deferredDropped`, `deferredBytes`, `workerFailureReasons`,
`buildingCpuTriangles`, `structureCpuTriangles`, `*CpuHits`, `targetContactEvidence`
and RF shadow counters. Registry managed active/deferred partitions are 40/8 MiB
per layer on desktop and 20/4 MiB on mobile; this does not bound all browser/
decoder/GPU memory. Compare the same route, source geometry plan and device
configuration. Native CPU/RF remains experimental. Node tests use synthetic
terrain/RF observations and real/fixture BVHs; browser, mobile and geographic
acceptance require device tests.

### Acro matrix recovery, split evidence and urban cache (build 163)

The pilot clarified that the automated alpine runs were in Wassen, the manual
build 160 contacts/passages in Göschenen, and the third build 162 recording in
Bern Altstadt. The derived reference
[`desktop_build162_2026-12-16_summary.json`](../../tool/benchmarks/reference/desktop_build162_2026-12-16_summary.json)
records all three source hashes and observed origins. All three stopped at the
terrain-following course measurement; no subsequent contact case ran. The
original exception is not available. The final profiler reply previously
combined detailed flight events, RF publications, terrain probes, obstacle
identity and infrastructure counters into a single 128 Ki-character frame.
This is a plausible transport failure mode, not a confirmed diagnosis.

Matrix `acro-speed-native-v3` sends profiler, flight and coverage evidence in
three separate requests at the paused start and completed endpoint. Oversize
command replies return a correlated `Globe response exceeds frame limit`
error instead of silently exceeding the receiver limit. The limit itself is
unchanged. Terrain course reports encode ordered exact probe elevations,
origin, heading and probe schema rather than repeated coordinate objects. The
session retains up to 16 terrain-course plans and resamples the current
provider before reuse; if the selected course changes, plan reproduction
remains unverified. No provider data is persisted by the runtime plan cache.
Each Acro case is isolated after successful cleanup; failed cases retain their
last sampled endpoint, physics step, RF observation, failure stage and a
sanitized failure category. Cancellation, renderer or terrain changes and
failed cleanup still stop the session. Use the existing full matrix option or
one of the nine single-case Acro options, initially with one repetition.

The Bern build 162 samples show a 32 MiB building cache throughout, peak
memory-adjusted building SSE 137.10 versus the requested 24, and 42 of 60
samples with an increased SSE. The old structure benchmark tuning disabled the
independent adaptive building budget. In addition, navigation used its own
building budget rather than preserving the selected flight graphics profile.
The new desktop policy is independent of structure tuning, uses the selected
profile during navigation and in the map, and is enabled for the official
Swiss building tileset unless the existing legacy scene-rendering override is
set. Mobile and reported desktop memory below 8 GiB retain previous policies.

| Profile | Initial MiB | Max MiB (reported >=8 GiB) | Max MiB (unknown memory) | Overflow MiB |
| --- | ---: | ---: | ---: | ---: |
| Quality | 384 | 768 | 576 | 128 |
| Balanced | 192 | 384 | 288 | 64 |
| Performance | 48 | 96 | 72 | 16 |
| Compatibility | 16 | 24 | 20 | 4 |

Three consecutive one-second checks of memory-adjusted SSE >105% of requested
SSE, or >=85% occupancy with >=2 loads and >=2 unloads per second, grow the
cache by 1.5x within its profile ceiling, including while moving. No automatic
shrink on transient recovery. The renderer disables foveated/dynamic SSE and
movement request culling for this official desktop building layer, without
forcing sibling preloading. Cesium still owns selected-tile residency and may
relax SSE at its memory limit. There is no fixed promised number of buildings,
no arbitrary pinning of all tiles, and no claim that these estimated budgets
are total GPU allocations. CPU collision mesh budgets, other layer budgets,
source transforms, portal gates and collision authority are unchanged.

New layer metrics include tile load/unload counts and rates, cache occupancy,
growths, cap, pressure, tile failure count and partial reason. Bern recorded
10 partial structure snapshots with no tile-failure flag; the global vertical
quarantine counter was nonzero. This explains the reported layer state but
does not identify local bridge coverage. Do not mark unqualified geometry clear.

RF telemetry uses measured terrain turnaround to coalesce intermediate poses
under pressure. Flutter preserves a single latest-pose slot and uses a bounded
latency-dependent interval only while the previous observation is still fresh.
The existing urgent retry and 5 s/spatial validity criteria remain unchanged;
no obsolete pose is promoted to valid reception. Native RF remains shadow-only.
Measure the same Wassen flight to establish whether the regression is resolved;
use Bern with both balanced and quality profiles to check selected/ready tiles,
SSE, churn, FPS, memory and visible gaps. No real-device memory or RF
qualification follows from synthetic regression tests alone.

### Build 164: corridor-aware residency and full benchmark matrices

The single-case Acro UI entries introduced in build 163 have been removed.
Run the full nine-case `acro-speed-native-v4` matrix in Wassen and Bern. The
separate `urban-streaming-profiles-v1` matrix runs the same elevated speed
course across all four graphics profiles (warmup and measured flight per
case, with normal repetition controls). Cache state is not cold-network
controlled. Acro v4 uses the normal profile structure cache rather than the
v3 fixed 16 MiB override; compare rendering and RF metrics with this change in
mind. Other explicit structure tuning matrices remain available.

| Desktop profile | Building visual initial/max/overflow MiB | Structure visual initial/max/overflow MiB | CPU managed cap per layer MiB |
| --- | --- | --- | --- |
| Quality | 384/1024/128 | 64/128/24 | 256 |
| Balanced | 192/576/64 | 48/96/16 | 128 |
| Performance | 48/96/16 | 24/48/8 | 64 |
| Compatibility | 16/24/4 | 16/16/2 | 48 |

Visual cache growth uses the existing sustained pressure checks; unknown
reported memory uses midpoint visual caps. Quality building sibling loading
reduces nearby gaps at extra streaming cost. Cesium still controls visual
residency; there is no permanent pin or guaranteed tile count. CPU limits
include active and deferred managed bytes separately for each native layer;
active cap is floor(5/6 of total), deferred the remainder. These are not
whole-process memory bounds. Mobile remains 20+4 MiB per CPU layer. Native
CPU corridor priority covers the current position, a bounded 120 m forward
projection and the planned benchmark approach segments. Unprotected tiles
cannot displace protected ones; protected geometry can still be evicted due
to source unloading, profile changes or competing protected geometry.

Eligible header-corrected structures on desktop Balanced/Quality allow up to
400k vertices and triangles. Large meshes partition construction scratch into
spatial subtrees of at most 50k triangles, share a vertex pool, and publish
one fully validated FPC1, not incomplete independently loaded mesh chunks.
The 16 MiB source limit and geometry/precision gates remain. Worker scratch
memory is not covered by the managed retained/reserved budget.

Approach planning/revalidation tests known resident geometry only. Missing
coverage is not a proof of clear space. Record terminal contact counters and
GPU ray proximity separately from exact native CPU target evidence. Generated
support identity is not a surveyed bridge-pier qualification. The terrain
course measures heading change across curve and following east phase at
unchanged 60-degree threshold; the reversal criterion stays unchanged.

RF uses earlier urgent wakes and limits load-dependent coalescing when the
predicted motion would exceed existing spatial bounds. A foreground request
can share an already admitted speculative exact provider/tile/level request;
there is at most one speculative batch, and provider/generation changes
invalidate it. This avoids duplicate requests but does not guarantee timely
cold tile availability during fast turns. Do not treat stale terrain as valid
or infer material attenuation from the native shadow trace. Compare RF
publication gaps and overtaken profiles in Wassen before claiming recovery.

Build 163 source hashes, per-run results and layer counters are archived in
`tool/benchmarks/reference/desktop_build163_2026-12-16_summary.json`.


### Build 165: benchmark recovery and comparison

Use the entire `acro-speed-native-v5` matrix (nine cases) and
`urban-streaming-profiles-v2` (four profiles), with three repetitions each.
The profile caps and actual physics acceptance thresholds are unchanged;
contact identity and streaming policy have changed, so report the matrix and
configuration when comparing earlier builds. The developer menu can export
plain JSON, automatically selected or explicit JSON.GZ, and CSV. On native
platforms the latest completed-case snapshot is compressed into the private
application support `benchmark-checkpoint` directory after each case; the
previous complete file is not replaced until the new file is flushed and
renamed. Final status is saved on graceful termination. After a crash, use
**Export last checkpoint** in the developer benchmark dialog. This file may
include geographic endpoints and device information, persists across app
restarts until replaced or deleted, and is never uploaded by the app. Use
**Delete checkpoint** to remove it. A checkpoint may describe an incomplete
matrix; it is not evidence that missing runs completed. Checkpoint failures are
counted and do not falsify measured results. Browser builds do not persist a
native checkpoint or support gzip import/export.

The comparison dialog and `tool/benchmarks/compare_device_exports.dart` accept
both JSON and JSON.GZ. A matching tileset residency generation is required for
`streamingDelta` counts; these include final evidence collection but exclude
warmup. Rates use simulated seconds rather than wall time. Do not compare
rates across different routes or unverified generations without qualification.

Native collision target evidence distinguishes exact-index and equivalent
geometry (canonical sorted quantized vertices, same source tile and centroid
within 2 cm). The latter is not a GPU approximation. Native RF shadow results
remain asynchronous, partial observations, never a clear-path authority.
CPU reload reuse retains exact bytes only for protected desktop tiles up to
256 KiB, under the existing resident/deferred budgets, and only republishes
on new commit and load. Changed bytes or source transform require rebuilding.
Quality-mode speculative building siblings are suppressed during motion or
memory pressure; selected-tile SSE remains unchanged. Procedural facade masks
are skipped beyond their existing 110 m fade, keeping derivatives outside the
fragment branch. Real-device improvement
must be verified, not inferred from synthetic tests.


### Build 166 — RF deadlines and hierarchical collision broad phase

The reference `tool/benchmarks/reference/desktop_build165_2026-12-16_summary.json` records all 66 measured runs, source hashes and per-run evidence. Build 165 showed a 10.12 s invalid RF interval on the Wassen high course, 100% median structure grid overflow at both sites and large structure tile churn. The Bern performance profile fell from about 46 to 39 FPS; this is a descriptive regression, not proof of a particular bottleneck.

- **RF:** moving calculations have a 4 s total controller deadline; motion-priority terrain batches use a 3.5 s renderer deadline. After 2.5 s a materially obsolete moving ray may be superseded if its previous observation is no longer fresh. Same-generation request IDs prevent late publication. Record bounded renderer request history and motion deadlines. Shared native tile requests remain independent of individual consumers; cancel direct Cesium requests when possible. Bulk provider calls may still complete after cancellation, but obsolete results cannot publish. No relaxed freshness, RF coverage or signal-loss thresholds; native RF remains shadow-only.
- **Native broad phase:** four ECEF cell sizes (64/256/1024/4096 m), transformed validated mesh AABBs, conservative unknown/oversize fallback and partition-level BVH bounds rejection. This is not a separate global index for each segment. Report broad-phase candidates, rejects, partition rejects and occupancy by level. No negative CPU result certifies geographic coverage.
- **Contacts:** use the resident matching GPU tile as a CPU query priority, reducing the GPU padding only after a complete test or proven disjoint bound for that tile. Keep fallback when unavailable. Adjacent CPU triangles must share an exact quantized edge, be coplanar within 5 mm with near-parallel normals and both satisfy actual sweep evidence; this is one-edge adjacency, not an arbitrary connected-surface equivalence. GPU witnesses are not CPU hits.
- **Planning:** broaden structure search radius to 800 m, sample up to 3072 faces per tile, diversify by 32 m cells and screen target terrain and up to 192 coarse corridors before at most 96 full five-metre corridor checks. The 45 s detailed-search cutoff includes coarse screening, but not initial target discovery. Keep physical contact and speed thresholds.
- **Size:** bounded GLB/b3dm declaration preflight, up to 600,000 vertices/triangles for protected header-corrected desktop structure tiles in eligible profiles only; still enforce source, worker, output and reservation bounds. No guarantee that all large real tiles fit.
- **Streaming:** movement culling is enabled only with sustained motion/churn/occupancy and uses hysteresis; no requested SSE reduction or larger cache ceiling. Measure the actual quality and performance effect in the same full matrices, Acro v6 and urban v3, three repetitions each. The new policy may defer some tile loading; observe visible geometry, readiness and collision availability as well as FPS.

Neither synthetic tests nor the archived reference establish FPS gains, native collision completeness or continuous real-world RF. Run the complete Wassen/Bern matrices and verify the Dart bridge cancellation test on a native build. Preserve JSON.GZ export/checkpoints.


### Build 168 — first reachable surfaces and streaming/phase diagnostics

Build 167 source-hashed reference: `tool/benchmarks/reference/desktop_build167_2026-12-17_summary.json` (66 measured runs, 1431 recorded samples). The three Bern roof failures are repeatable CPU contacts on a parallel face about 0.20 m above the selected target, not a missing collision. The first-resident-surface sweep considers buildings and structures within the bounded final vertical approach. It rejects budget-stopped results; partial residency can only identify a first *known* surface, never complete geographic clearance. A different same-tile horizontal face may be selected before the benchmark, after verifying the new centroid and replanning terrain/corridor checks. Revalidate that target before descent; no post-contact relabelling or extra tolerance. Lateral approaches retain existing corridor checks.

The large-mesh depth-four partition index is local to the validated BVH (at most 16 roots); disjoint bounds are excluded before traversal without changing DFS hit order. It is not a second global ECEF grid. Extended desktop header declarations are preflighted and eligible unprotected meshes wait in the existing bounded deferred cache; no new geometry size or CPU budget allowance. Worker validation still governs actual geometry.

Build 167 balanced Wassen structures reached roughly 96 MiB of visual cache while buildings used roughly 32 MiB of their 192 MiB allocation. In quality/balanced desktop profiles with official layers, sustained pressure can now grow structures by up to 64 MiB beyond the nominal cap using unallocated building growth allowance. Building occupancy above 70% or exhausted allowance triggers reclaim. The combined base-cache ceiling and existing overflow settings remain unchanged; actual allocation can be larger at quiet mountain sites. No mobile changes. The bounded 4096-identity history per tileset counts reloads after unload, rapid reloads within 10 seconds, unidentified loads and history evictions; this is not a network cache hit metric. Matching-generation normalized counters exclude warmup. No guarantee of retaining every visible tile.

The optional enhanced procedural material tint fades between 350 and 650 m and is omitted beyond that distance; source textured/material geometry and near facade masks remain. CPU tileset update times cover actual update callbacks only (120-call rolling windows), not exclusive layer rendering. Update-to-preRender gaps and command-pass counts are observations, not GPU attribution or draw-call counts. The command scan is capped at 8192 entries. No private command-list rewriting or per-layer nested GPU queries.

RF timings split capture-to-Dart age (wall-clock estimate), Dart queue, terrain wall time, remaining profile processing/wait and acknowledged publication. Export up to 64 completed requests after the measurement start ID, with end ID and capacity. These are elapsed times, not independent CPU timings. Preserve 4 s moving deadlines, spatial/age validity and native shadow-only authority. In the 15 build-167 infrastructure-unverified runs, each had zero complete obstacle-model snapshots despite observed models; near physical coverage was often complete. This is separate from target collision proof. All recorded incomplete layer sets concern structures; partial reason was not exported in old flattened samples. Build 168 exports the reason, model-ready deficit and pending/failed counts; strict verification is unchanged.

Run full Acro `acro-speed-native-v7` in Wassen and Bern and `urban-streaming-profiles-v4` in Bern, three repetitions each, retaining the GZIP export/checkpoint workflow. Compare actual contact evidence, scene quality, phase timings and tile reloads alongside FPS and RF gaps. Real device, browser shader and Flutter qualification remain necessary; no performance gain is asserted from synthetic tests.


### Build 169: high-speed runway qualification and motion RF recovery

The build 168 reference exports completed 66/66 runs, with 51/54 Acro scenarios observed and all 12 urban profiles observed. Bern roofs now verify 3/3; its fast building approach instead reached an unrelated GPU tile about 237.5 m from the target at 6.29–6.58 m/s, shortly after beginning the final stage. The previous benchmark corridor used the runtime 1 ms positive-only sweep. The new benchmark-only sweep uses an 8 ms per-layer/per-segment budget, 8192 nodes and 4096 triangles, and records missing geometry, partial checks and budget stops. A budget stop disqualifies that corridor. A partial non-contact is still not proof of empty space. Fast launches screen three parallel paths over the initial 12 m and require position/height/velocity/yaw settling before acceleration (8 s maximum alignment wait). Production collision authority and target acceptance remain unchanged.

Wassen's longest speed-course RF gap rose to 5.58 simulated seconds despite no renderer terrain timeouts. Its first repetition recorded multiple consecutive overtaken profiles and no publications in the west phase. The limited request history tail contains stale completions and slow terrain waits, not a complete causal trace. Fast telemetry uses the existing 120 ms lower bound; a clearly obsolete near-field terrain calculation may be cancelled from 750 ms onward at 30 m/s or above if actual drift exceeds the existing threshold, no prior result is fresh, a recent pose exists, and the 1.5 s early-cancellation cooldown permits it. The original 2.5 s supersession and 4 s hard deadline remain. Speculative warming can retry in quiet coalesced frames; it is still scheduler-gated and limited to two decoded tile requests, with no extrapolated RF result. Outcome deltas count completions between measurement snapshots, independently of the bounded history tail (which may omit early requests).

Build 168 structures loaded 10,212 tiles during 867.575 simulated seconds in Wassen (11.77/s), 11,811 during 772.325 s in Bern (15.29/s); 10,187 and 11,799 respectively were reload events. Wassen borrowed all 64 MiB of available structure headroom. Bern retained its ordinary structure budget. Quality remains around 24 FPS and the median recorded CPU tileset-update P95 for buildings is 14.05 ms, versus overall CPU render P95 63.3 ms and GPU P95 42.37 ms. These are different/overlapping timing scopes. Do not infer network downloads or exclusive GPU layer cost. Keep current cache and SSE ceilings rather than increase memory in this revision. Further visual streaming, per-layer command submission and GPU optimizations require profiling on the actual device.

Run full Acro `acro-speed-native-v8` at Wassen and Bern and `urban-streaming-profiles-v5` at Bern, three repetitions each. Use the gzip export and checkpoint workflow. Compare the new runway evidence, RF outcomes and timing histories alongside identical profile/route settings; `desktop_build168_2026-12-17_summary.json` archives the preceding 66 runs. Native RF remains shadow-only. Geographic, Flutter and browser regression qualification is still required.


### Build 170: corridor budget recovery and request hysteresis

Build 169 completed all 66 measured flights, with 26/27 observed scenarios in Wassen, 27/27 in Bern, and 12/12 urban scenarios. The Wassen fast-building second repetition ended `final-geometry-blocked` with one corridor budget stop, one partial check and no missing meshes, not a proven physical hit. The exact same plan succeeded in repetitions one and three. Build 170 separates explicit contacts from budget stops and retries only the latter while holding stand-off (eight attempts, 250 ms simulated validation cadence, existing alignment and target-residency gates). Each retry obtains a new synchronous native geometry snapshot. Straight corridor subsegments share a conservative sphere-filtered snapshot of selected geometry and compatible resident leaves, with geographic-arc padding. No coverage qualification is inferred from this subset; runtime physics collision policy is unchanged.

The native structure request-culling switch changed up to 167 times in the Wassen Acro capture and 300 in Bern (cumulative renderer counters including warmup; not measured-flight deltas). A quiet moving window can be the result of successful culling and should not immediately release it. Keep culling active under continued motion unless occupancy remains below 65% for five windows; release after three windows below 6 m/s. Activation still requires two windows of moving churn at >=12 m/s and >=85% occupancy. This changes scheduling only, not SSE, cache limits, mobile policy or mesh accuracy. It may delay some tile requests; compare actual visibility and contact evidence before qualification.

RF build-169 controller outcome deltas are 2254 valid, 82 stale, 8 superseded in Wassen; 2310 valid and 38 stale in Bern Acro; 2187 valid and 78 stale in urban profiles. The bounded histories cannot identify every gap. At >=30 m/s renderer telemetry now uses a 120 ms cadence even when exact displacement is below 6 m; at >=8 m/s vertical speed the ordinary cadence is 200 ms (existing earlier motion-triggered publications remain possible). Coalescing includes actual already-consumed horizontal/vertical drift. No prediction is published, nor is the validity envelope enlarged. This may increase bridge traffic; compare RF gap, request outcomes and frame times. Native RF remains shadow-only.

Full matrices remain Acro v9 and urban v6, three repetitions each; reference `desktop_build169_2026-12-17_summary.json`. Quality median FPS 24.75 remains far below the 40 FPS goal. Structure reloads (10450 loads/10389 reloads Wassen; 13178/13159 Bern Acro) and CPU/GPU render costs still require real-device profiling; this patch does not rewrite Cesium draw commands, implement exclusive per-layer GPU timing or claim target FPS. No new dependencies or flags.

### Build 171: bounded geometry reuse, terrain worker and qualification

Build 170 completed 66/66 runs with 54/54 observed Acro scenarios and 12/12 observed urban scenarios; 43 fully completed, 16 infrastructure-unverified and seven layer-unverified. Source hashes and per-run evidence: `tool/benchmarks/reference/desktop_build170_2026-12-18_summary.json`. Keep build-170 target acceptance, runway validation, runtime sweep, RF validity and authority unchanged. Quality/balanced/performance/compatibility urban median FPS were 21.26/36.91/41.37/60.64. This is a geographic regression reference, not nationwide qualification.

- **Terrain/RF:** in-flight highest-available tile work is separate from LRU residency and shared within a provider generation. At most eight foreground jobs are logically admitted (four workers per profile); cancellation and timeouts can leave underlying provider I/O running. No speculative warming when foreground jobs are pending. Tag direct live-terrain requests for provider timing. On eligible desktops, a single local worker requantizes Swiss LN02 tile vertices with 8,192–250,000 vertices, a 500 ms job deadline and 10 s idle lifetime. Original buffers are never transferred. Busy/unavailable/failed workers use identical synchronous math. Same raw tile conversion shares the pending result. Cesium bounds, horizon and interpolation remain on the main thread; no complete RF worker or changed signal validity. Worker counters are in `terrainRequests.swissRegridWorker`.
- **Native collision data:** protected desktop structure tiles can retain up to 1 MiB of exact source proof within existing budgets, versus 256 KiB previously. Across recreated tile objects, require URL, full bytes, source/frame metadata and fresh commit/load/transform before publication. No unloaded CPU geometry is authoritative. A bounded secondary ECEF grid indexes complete depth-four cuts of validated large meshes (>=50,000 triangles, up to 16 roots per mesh and 2,048 entries per registry); use only to prune resident off-camera candidates. Unknown/nonadmitted geometry falls back to original mesh broad phase; selected tiles and collision tolerances remain unchanged. Observe proof admissions/reuses, segment counts and exclusions; visual GPU residency remains separate.
- **Rendering:** avoid far procedural tint when close facade detail is inactive, and reject impossible portal matches earlier. Source textures, close-detail masks, portal predicates, SSE and cache ceilings are unchanged. Sort each diagnostic timing series once, avoid temporary per-command filter arrays, scan at most 8,192 commands, measure snapshot collection/resource/command-scan wall time via `diagnosticCollection`. These times exclude bridge serialization and Dart processing. No private Cesium command list modification or exclusive per-layer GPU timing.
- **Infrastructure:** on eligible desktops allow two pending obstacle-model chunks with at most one new admission per frame through the existing scheduler. Pending chunks remain unpublished; mobile/low-memory and line batching retain one pending chunk. Add eligible failed/batch/legacy waiting counts; verification is not relaxed. More pending geometry may temporarily increase work. Compare actual coverage, readiness and render times.
- **Qualification:** `--dart-define=FPV_SWISS_QUALIFICATION=true` is an explicit opt-in equivalent to nationwide Swiss datum plus native structure LN02 experiments (terrain/building/vegetation/structures). Existing separate flags remain supported; legacy/wide-header flags are independent. This is not a production default or approval. Native RF remains shadow-only.

Run full Acro `acro-speed-native-v10` in Wassen and Bern and `urban-streaming-profiles-v7` in Bern, three repetitions each; retain gzip and checkpoints. Check new timing/reuse/index/worker diagnostics, actual visible detail and exact contacts, rather than assuming improvement. Browser worker/shader execution, Flutter integration, device performance and geographic qualification require local runs. No measured build-171 FPS or RF improvement is claimed.

### Desktop reference qualification (build 173)

Run the complete Acro matrix in Wassen and Bern Altstadt (balanced, 120 Hz,
no adaptive rendering), and the complete urban profile matrix in Bern, each
with three repetitions. Use `FPV_SWISS_QUALIFICATION=true` for a qualification
run and do not enable legacy rendering or wide scene headers. Existing single
flags remain supported. The matrix identifiers are unchanged because the
flight protocol is unchanged.

```sh
python tool/quality/check_benchmark_qualification.py --build 173 --output qualification.json WASSEN.json.gz BERN.json.gz URBAN.json.gz
```

The report deliberately fails on missing/duplicate repetitions, non-reproduced
plans, unverified contacts or layers, incomplete configuration evidence,
course RF gaps of one second or more, structure loads of eight or more per
simulated second, or urban median FPS below 40/50/60/60. Status and source hashes
are retained. The check is for this desktop reference suite only, not a
nationwide or multi-platform release approval. A global structure quarantine
remains a blocker, even when a local contact was verified. The actual build-172
reference has 58 rather than 66 runs because the urban export has one repetition.

`sceneCommands.executedSample` counts sampled CPU Context.draw submissions and
changes of observed program/vertex-array identity; it is not GPU completion or
an exclusive layer time measurement. One in 60 rendered frames is sampled.
Bridge reply serialization counters exclude Dart decoding and transport.

The RF interpolation worker is pinned to Cesium 1.145.0's unmeshed quantized
terrain algorithm. Only eligible desktop requests use the separate sample-only
Swiss record; rendering, native fallback and quarantine behavior are retained.
A worker failure or unsupported mesh falls back to the original interpolation.
Provider scheduling, small mesh sampling and result publication still depend
on the main thread. Native RF geometry remains in shadow mode.

### Build 174: repair the worker latency regression

The complete Build 173 qualification captures (all with the required Swiss flags)
contain 66 technical completions, 66 reproduced/observed scenarios, 42/42
verified target contacts, and 55 completely verified runs. Six runs were
infrastructure-unverified and five had layer/global structure quarantine.
Source hashes, per-run contact/plan/streaming and RF evidence and all failed
gate conditions are in `tool/benchmarks/reference/desktop_build173_2026-12-18_summary.json`.
Qualification remains **failed** (38 failed checks, not 38 failed flights).
The affected infrastructure runs observed vectors/models/tunnels but had no
fully complete model snapshot; e.g. 304 eligible batched models were still
waiting at the end of Wassen slow contact repetition one, with no chunk failure.
Do not replace full-population readiness with near-coverage alone. Lower RF
roundtrip pressure may help scheduler admission but is not proof of readiness.

| Reference | B172 valid RF steps | B173 valid RF steps | B172 max invalid gap | B173 max invalid gap |
|---|---:|---:|---:|---:|
| Wassen speed | 92.89% | 81.73% | 3.04 s | 5.79 s |
| Wassen terrain speed | 86.41% | 62.05% | 1.93 s | 2.37 s |
| Bern speed | 92.37% | 68.80% | 2.63 s | 6.78 s |
| Bern terrain speed | 98.64% | 92.30% | 0.30 s | 1.61 s |

RF timeout outcome deltas are zero, but stale outcomes are not: 162/86/253
(Wassen Acro/Bern Acro/Bern urban). Within each export, the difference between
the first and last sample's cumulative RF worker counters is:

| Reference | Worker jobs completed | Copied bytes | Mean worker wall | Mean worker compute |
|---|---:|---:|---:|---:|
| Wassen Acro | 24,376 | 3,073,346,978 | 30.48 ms | 0.31 ms |
| Bern Acro | 20,169 | 1,013,224,654 | 33.89 ms | 0.13 ms |
| Bern urban | 29,403 | 1,753,455,286 | 32.36 ms | 0.15 ms |

These are counter differences, including intervening warmup/cleanup, not
exclusively measured-flight deltas or memory residency. Worker wall includes
dispatch, scheduling and delivery, not merely CPU compute; overlapping jobs
make the cumulative wall sum different from elapsed time. The discrepancy
and the RF regression identify worker granularity/transport as a high-priority
candidate; they do not prove every RF gap comes from the worker.

Build 174 keeps the exact native synchronous interpolation for less than
2,000,000 index-point operations (upper-bound work estimate) and exact
synchronous Swiss requantization below 32,768 vertices. These initial
thresholds are engineering choices from B173 timing, not device-tuned
optimal cutoffs. Large jobs still use the existing bounded workers.
Sample-only records own their index buffer; the RF worker keeps up to
32 private snapshots or 8 MiB in a separate transient budget. Cache hits
transfer coordinates only, and LRU eviction is ordered with the work messages.
Native/non-sample-only records are not retained across worker jobs.
The original generation, coverage, highest-detail, cancellation, RF freshness,
native fallback and quarantine rules remain. Observe `workerCheapFallbacks`,
`workerMeshHits`, `workerMeshUploads`, `workerMeshEvictions`, `workerMeshBytes`,
`workerMeshPeakBytes`, `workerCopiedBytes`, and worker wall/compute timing.
Synchronous work can increase CPU render contention; this is a latency recovery
experiment, **not complete renderer-independent RF**. Native RF remains shadow-only.

Structural loads/s fell from 12.23 to 11.82 in Wassen and 18.48 to 16.57 in
Bern Acro, still above the <8 gate; Bern urban measured 5.88. The Wassen
160 MiB resident structure allowance was essentially saturated while building
occupancy was ~17%. B174 permits an up-to-192 MiB loan of unused building
allowance (128 MiB if device memory is unknown), versus 64 MiB previously.
The combined cache ceiling is unchanged. Bern's saturated building layer
does not qualify for a loan; do not infer Bern churn will be solved by this.

| Urban profile | B172 FPS (one rep) | B173 FPS (three reps) | Goal |
|---|---:|---:|---:|
| Quality | 19.24 | 21.85 | 40 |
| Balanced | 37.03 | 35.36 | 50 |
| Performance | 42.73 | 39.63 | 60 |
| Compatibility | 63.63 | 60.96 | 60 |

B173 quality reports median sampled P95 65.7 ms CPU render and 43.13 ms
GPU; overlapping scopes are not additive. B174 tests reducing desktop
quality MSAA from 4x to 2x at unchanged full render scale, geometry SSE
and source textures. Edges may be less smooth. Mobile quality stays at 4x.
The capture exports `graphicsRaster.msaaSamples` and
`graphicsRaster.resolutionScale`; profile name alone is not sufficient.
The executed-draw sample now carries frame/time and age so a repeated stale
snapshot is not mistaken for an independent GPU measurement. No Cesium
draw-command reordering, culling of collision geometry or GPU timing claims.

Run the same complete Acro v10 and urban v7 matrices at Wassen/Bern with
three repetitions, balanced/120 Hz, adaptive rendering disabled,
`FPV_SWISS_QUALIFICATION=true`, no legacy/wide-header flags. Quality
rendering is intentionally not identical in its AA setting. Use the gzip
exports and verify:

```sh
python tool/quality/check_benchmark_qualification.py --build 174 --output qualification.json WASSEN.json.gz BERN.json.gz URBAN.json.gz
```

All existing targets remain, and B174 adds >=95% RF-valid physics steps per course/profile run to prevent frequent short gaps from passing. Require 42/42 verified contacts, no unverified
infrastructure/layers, <1 s RF gaps, <8 structure loads per simulated second,
and urban FPS 40/50/60/60. Inspect actual image clarity, RF validity and
new counter deltas. Nationwide datum qualification, complete RF decoupling,
native RF authority, and supported-platform integration remain open.

### Build 175 — RF scheduling and reproducible course preparation

The Build 174 reference report is in
`tool/benchmarks/reference/desktop_build174_2026-12-19_summary.json`.
Of 66 recorded runs, 64 reproduced the scenario and 42/42 targeted contacts
were verified. The export status was completed for 55 runs. One of those
55 changed pier between warmup and measurement. The first Wassen elevated
course ended after one step without a sample. Its warmup used 193 terrain
points. Infrastructure was unverified in six runs including that failed
start. Five Bern urban runs reported global structure quarantine.

| Course | Valid steps (%) | Longest gap (s) | Measured runs |
|---|---:|---:|---:|
| Wassen elevated | 91.58 | 1.99 | 2 |
| Wassen terrain | 85.63 | 2.43 | 3 |
| Bern elevated | 87.22 | 2.08 | 3 |
| Bern terrain | 96.07 | 0.61 | 3 |
| Bern urban Quality | 85.26 | 1.70 | 3 |
| Bern urban Balanced | 94.96 | 0.93 | 3 |
| Bern urban Performance | 97.15 | 0.77 | 3 |
| Bern urban Compatibility | 95.44 | 0.89 | 3 |

Urban FPS medians were 25.64, 40.16, 46.18 and 62.36 respectively.
All improved versus Build 173. Only Compatibility met the FPS goal.
Quality GPU P95 median remained 42.02 ms at configured 2x MSAA.
The captures changed several factors together and cannot isolate the MSAA effect.
The interpolation worker counters showed zero dispatches between the first
and last samples of each export. The large-job cache was therefore untested
in these device captures. The terrain regrid worker is separate.

Build 175 retains all graphics settings and qualification thresholds.
Fast flight at 40 m/s or more reserves 80 ms for pose delivery in the
near-field motion scheduler, preserving the 120 ms request floor. Exact
poses may be sent every 80 ms after 3 m of displacement when terrain latency
is below 100 ms and no tile query is busy. Compare radioRenderer.fastPoseUpdates,
pose wait, stale outcomes, and RF gaps. More bridge traffic is possible.
No predicted terrain, altered RF validity, or native RF authority is introduced.

A failed course profile gets one ordered retry in batches of at most 48
points. Cancellation or provider changes prevent reuse. A complete profile
is still mandatory. Inspect speedTest.courseProfileFailure, courseRetryBatches
and courseProfileRecovered. Pier selection now waits for identical support
signatures across three polls after at least 900 ms, subject to the existing
six-poll cap. Exact warmup comparison remains required.

Structure loads per simulated second were 8.32 in Wassen Acro, 19.32 in
Bern Acro and 6.77 in Bern urban. Wassen's missing course limits comparison.
Bern Acro had 14,062 reloads among 14,073 loads, including 5,244 rapid reloads.
On desktops reporting at least 8 GiB, Balanced may add 64 MiB after three
consecutive pressure windows with at least two rapid reloads per second,
a full nominal structure budget, structure occupancy >=95%, building
occupancy >=90% and no spare loan. Growth persists until profile change or
layer release. The building allowance stays intact. The extra 64 MiB counts
against any later loan. Compare rapidReserveMiB, tileRapidReloads and memory.

Repeat the three full matrices (three repetitions each) with Build 174's
settings and use --build 175 in the qualification command. No desktop or
nationwide approval is implied.

## Build 176 desktop retest

The Build 175 qualification summary in
`tool/benchmarks/reference/desktop_build175_2026-12-19_summary.json`
covers all 66 flights and all 42 expected contacts. Only 53 flights had
completed status. Five infrastructure snapshots still had 3–37 queued
chunks and eight layer snapshots reported global vertical quarantine.
Across Wassen Acro, Bern Acro and Bern urban, structure loads per
simulated second were 8.11, 15.82 and 6.47. The target remains below 8.
Urban Quality, Balanced, Performance and Compatibility sample medians
were 28.39, 42.54, 45.52 and 67.13 FPS respectively. Wassen speed had
a 2.94 s RF gap. Urban Quality had 84.91% valid RF steps in aggregate.
Check each run independently for >=95% validity and gaps below 1 s.

Repeat all three matrices unchanged with three repetitions each and
use --build 176 in the qualification command. Compare these fields.

- Compare radioRendererEnd.terrainSampling counter differences within
  one renderer lifetime. workerIndexedJobs counts successful indexed
  replies. The worker keeps up to 4 MiB of additional index data across
  immutable meshes. It scans in original triangle order when indexing is
  unsuitable. A zero count gives no evidence of an in-flight index benefit.
- Compare pendingChunkLimit, queuedChunks, readyEligible and eligible.
  Non-mobile desktops reporting at least 8 GiB and eight logical processors
  may prepare three chunks concurrently. Only one starts per frame.
- Inspect structureQualificationEnd.meshPending and meshStageFailures.
  Pending includes national candidates outside the current view. It is
  neither evidence of a local hole nor proof of local completeness.
  Quarantine, native RF authority and release thresholds remain unchanged.
- Check nearby roofs, facades, tunnel edges and roads on real hardware.
  Compare GPU and CPU timings at identical resolution and MSAA settings.

## Build 177 desktop and Android retest

The Build 176 summaries are in `tool/benchmarks/reference/` under
`desktop_build176_2026-12-20_summary.json` and
`android_build176_2026-12-20_summary.json`. Device names were supplied
by the pilot. Keep the Windows gate separate from Android observations.

### Windows

Only 51 of 66 scenarios were observed. Contact evidence verified 32 of 42
targets. Five Wassen flights hit terrain within five steps. The reference
ground was 967.43 m and four early contacts ended at approximately 1182.99 m.
Seven Bern building runs hit other surfaces or lacked a target witness.
Five of those seven stopped during descent. Two Bern Urban courses failed
during provider sampling. These two runs had no measured samples. Urban
Quality and Balanced FPS therefore represent two repetitions each.

| Urban profile | Build 175 median FPS | Build 176 median FPS | Build 176 measured repetitions |
| --- | ---: | ---: | ---: |
| Quality | 28.39 | 31.05 | 2 |
| Balanced | 42.54 | 41.82 | 2 |
| Performance | 45.52 | 46.25 | 3 |
| Compatibility | 67.13 | 67.80 | 3 |

Repeat Wassen Acro, Bern Acro and Bern Urban with three repetitions each.
Use --build 177 for desktop qualification. Inspect spawnGroundStable,
spawnInitialGroundDeltaM, spawnGroundDeltaM, providerRetries, planningRays
and rendered-obstruction rejections. Three observations within 8 m of
provider ground terminate the spawn wait early. The wait is limited to 31
intervals of 80 ms. Normal terrain collision remains active after timeout.
A preliminary ray can reject an approach but cannot verify a target.
Build 176 structure loads per simulated second were 9.50, 10.99 and 5.93
respectively. Short or failed flights limit comparisons with earlier runs.

The RF worker counters reported zero jobs in all three desktop exports.
The existing worker threshold avoids overhead for small queries. Build 177
can index repeated small queries in the resident terrain cache. Check
localIndexBuilds, localIndexedGroups, localIndexedPoints and localIndexRejected
in radioRenderer.terrainSampling. Index storage counts toward the existing
byte limit. The worker remains available for large groups.

### Android

Both Wassen free flights on the S25 Ultra used 120 Hz physics. Only active,
unpaused observations are counted. Quality had 70.80 median FPS and 151/155
valid RF observations. Balanced had 86.78 median FPS and 105/108 valid RF
observations. The second recording also includes idle Quality samples.
These are different manual flights. Sample counts cannot establish RF step
coverage or maximum continuous outage.

All 12 Bern Urban scenarios on the S22 were observed at a fixed 0.85 scale.
Eleven recorded severe or higher thermal status. Eight lacked tunnel admission
despite 24 loaded routes. All 12 reported global structure quarantine.
Build 176 does not establish why the tunnel models were absent.

| S22 Urban profile | Median FPS | Valid RF steps | Longest RF gap (s) |
| --- | ---: | ---: | ---: |
| Quality | 18.46 | 80.32% | 1.70 |
| Balanced | 36.03 | 92.30% | 1.36 |
| Performance | 48.87 | 95.65% | 0.49 |
| Compatibility | 50.80 | 93.53% | 1.36 |

Run the S22 Urban matrix with thermal control enabled. Check urbanThermal,
thermalClassification, originalRenderScale, graphicsRaster.resolutionScale
and schematicTunnels candidate, sampling and retry fields. Automatic retries
require a matching scan after 2.5 seconds and a prior empty terrain failure.
Confirmed elevation conflicts continue to reject the geometry. Profile scales
are now 1.00, 0.85, 0.75 and 0.65 respectively. Only Balanced matches the
earlier raster scale. Keep thermal conditions and MSAA in the comparison.
No production approval follows from these observations.

## Build 178 retest and Build 177 device comparison

The nine distinct Build 177 exports cover 3,923 samples and 168 runs.
The per-device reference is in
`tool/benchmarks/reference/devices_build177_2026-12-20_summary.json`.
The matching RTX 2070 desktop set is in
`tool/benchmarks/reference/desktop_build177_2026-12-20_summary.json`.
GPU identifiers and CSS canvas sizes come from the exports. The Galaxy
labels follow the test device history, GPU and memory. Each row below
uses the median of measured FPS samples for that run set and profile.
The two Wassen Android exports are separate three-repetition sets.

| Bern Urban | CSS canvas | Appearance | Quality | Balanced | Performance | Compatibility | RF passes |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| RTX 2070 | 2560 × 1377 | detail | 20.72 | 36.58 | 41.22 | 62.25 | 1/12 |
| RTX 2070 | 1264 × 681 | detail | 43.28 | 58.87 | 73.20 | 109.74 | 12/12 |
| Intel UHD | 1264 × 681 | legacy | 8.34 | 11.09 | 19.38 | 28.52 | 2/12 |
| Xclipse 920 (S22) | 360 × 738 | legacy | 18.48 | 38.10 | 48.29 | 55.13 | 1/12 |
| Adreno 830 (S25 Ultra) | 384 × 783 | materials | 45.07 | 80.31 | 102.66 | 111.92 | 11/12 |

The larger RTX viewport has 4.10 times as many CSS pixels. Quality median
GPU P95 was 43.50 ms there and 17.96 ms in the smaller window. The runs
were taken at different times. The numbers show sensitivity to viewport
size, without isolating it from all other sources of load. Mobile profiles
use different raster and geometry budgets. Build 176 had only two usable
repetitions for desktop Quality and Balanced. Its S22 raster was fixed at
0.85 and eleven of twelve runs reported severe thermal pressure. In Build
177 the S22 Urban test used thermal control, with six light or lower and
six moderate classifications. Keep these differences in comparisons.

### Evidence and remaining work

- All 168 spawns were stable. The recorder observed 162 scenarios and
  verified 78 of 84 target contacts. All 63 Wassen contacts were verified.
  In Bern three slow approaches hit other geometry during descent. Two
  fast runs exhausted the search budget and one hit another surface.
  Recheck coarseApproachCandidates, descentOffsetMeters,
  descentHorizontalMs, verified target identity and warmup plan equality.
- RF passes require at least 95% valid physics steps and a gap below one
  second in the same run. Only 30 of 84 course and Urban runs passed both.
  The two S22 Wassen terrain courses had 69.59% and 72.62% valid steps
  and maximum gaps of 8.23 s and 1.73 s. Both exports reported zero
  prefetch requests despite active local indexing. Inspect differences in
  motionPrefetchRequests, prefetchHits, prefetchPromotions and tileRequests
  within each renderer lifetime. No predicted pose or height is published.
- 47 runs explicitly recorded global structure quarantine. Two failed
  approaches had no measured samples. 22 runs lacked infrastructure
  verification. These categories overlap. Mobile Urban had 15 runs with
  no observed tunnel admission. Inspect emptyWindowQueries and
  rejectionCounts before attributing failures to terrain. The recovery
  query uses the bundled index only. An invalid tunnel remains excluded.
- Run the three desktop reference exports on the same renderer at a
  consistent canvas size, building appearance and simulation configuration.
  Use --build 178. The release checker also checks within-run canvas
  consistency. Keep additional window sizes and Intel runs separate.
  Repeat Bern contacts and S22 Wassen before drawing release conclusions.

### Optional HD target

In simulation settings choose the HD target under Render resolution.
At profile application the renderer chooses the smaller of the profile
scale and the scale corresponding to 1280 × 720 pixels at the current
aspect ratio. The minimum scale remains 40%. A 2560 × 1377 canvas at
pixel ratio 1 uses roughly 51.1% scale. On very large displays the
minimum may exceed the target. An explicit fixed percentage takes
precedence. Flight integration does not adjust this baseline frame by
frame. The setting is off by default and excluded from reference tests.
For a direct comparison, fly the same route at the same window size and
compare recorded canvas.bufferWidth, canvas.bufferHeight, GPU timing,
frame pacing, legibility and collision behavior with and without the option.

## Build 179 retest and Build 178 observations

The six Build 178 matrices contain 2,299 samples across 94 runs. All 94
spawn checks were stable. The requested scenario was observed in 90 runs.
Wassen verified 21 of 21 target contacts and Bern verified 17 of 21.
Three slow Bern transfers struck an obstacle mesh at step 1538, around
20 m/s before final approach. A fast structure contact had a GPU witness
but failed identity verification. Build 179 uses 90 m above the sampled
maximum terrain on slow facade transfers at least 120 m long. All corridor
checks, physical collisions and identity requirements still apply.

| Bern Urban, median FPS | Quality | Balanced | Performance | Compatibility |
| --- | ---: | ---: | ---: | ---: |
| RTX 2070, 2560 × 1377 CSS, 3 repeats | 22.44 | 36.03 | 40.55 | 59.29 |
| Xclipse 920, 360 × 738 CSS, first 3 repeats | 15.69 | 32.15 | 48.99 | 49.05 |
| Xclipse 920, second 3 repeats | 16.74 | 37.98 | 42.52 | 47.22 |
| Xclipse 920, video, 1 repeat | 19.60 | 30.71 | 39.18 | 44.08 |

The first Android matrix recorded severe or higher thermal pressure in
10 of 12 runs. The video matrix recorded three light-or-none runs and
one moderate. The phone used legacy building appearance and the desktop
used detail. Keep device, thermal conditions and viewport separate.

### Video and RF continuity

At 03:44, 03:45 and 03:46 the Balanced HUD switches from a sampled LOS
to unknown and back. The counter shows 43, 44 and 44 measurements. In
the matching export, samples at 222.881 and 224.581 seconds show pending
RF, with last renderer terrain times of 510.9 and 481.7 ms. The next
sample at 226.164 seconds is valid. These are nearby observations from
different clocks. The recording cannot establish an exact frame boundary.
The portrait layout now raises both sticks and their captions to account
for credits and the secondary readout.

Only 7 of 52 Urban and speed-course runs met both RF criteria of at
least 95% valid physics steps and a longest invalid streak below one
second. The worst gap was 6.35 s on Bern's desktop speed course. The
video run had 89.31%, 86.95%, 94.80% and 94.53% valid steps in profile
order. Unknown observations must remain unknown until a valid result.

The RF cache previously discarded entries beyond its protected quota of
32 even with unused global capacity. At 224.581 seconds, 32 of 57 resident
tiles were protected against a total capacity of 256. The eight-direction
synthetic sweep in live_terrain_tile_cache.test.cjs retrieves 96 tiles
twice. The old code made 192 requests and Build 179 makes 96 before expiry.
The new code keeps original timestamps, terrain levels and byte limits.
Compare within-recording changes in stationDemotions, stationReuseHits,
prefetchPromotionTimeouts and prefetchStoredAfterPressure. A foreground
query waits up to 120 ms for a matching speculative job before requesting
normally. The normal request can take longer. These changes do not
establish device-level gains.

### Tunnel and vertical evidence

19 of 28 mobile runs had zero tunnel admissions at the measured checkpoint.
In the video matrix, Quality, Performance and Compatibility rejected all
32, 34 and 34 candidates respectively under the former geometry category.
Balanced admitted two. The old telemetry cannot distinguish the cause.
Inspect geometryFailures, terrainBatches, terrainRoutes and refinedCenterline
in Build 179. Up to three small routes share an elevation request, bridge
picks stay separate and meshes still yield between builds during flight.
A different window after an empty grade, cover or approach failure uses
detailed centreline samples. Invalid geometry remains excluded.

35 of 94 runs recorded global vertical quarantine for structures and 26
lacked infrastructure verification. These groups overlap. The three
desktop matrices failed the release checker. Native RF remains shadow-only.
Repeat the three reference matrices on one desktop with identical settings,
then rerun Android Bern under comparable thermal conditions. Keep the
single-repeat video matrix separate from three-repeat reference runs.

### Rüdersdorf manual comparison

One Windows recording contains both providers, with 56 inactive or
transition samples excluded. Both active segments use Balanced, 120 Hz
physics, 2176 × 1170 render buffers, 975,945 displayed model triangles
and 975,919 active collision triangles. The model remained resident.
The free flights differed in length and path. These figures describe the
recording and cannot isolate a causal provider penalty.

| Build 178 | BKG DGM5 | Standard provider |
| --- | ---: | ---: |
| Active samples | 96 | 71 |
| First to last active sample | 95.0 s | 70.0 s |
| Median FPS | 64.10 | 129.14 |
| Median rolling frame p95 | 39.1 ms | 14.8 ms |
| Median rolling CPU render p95 | 12.45 ms | 5.20 ms |
| Median rolling GPU render p95 | 8.37 ms | 7.20 ms |
| Long tasks added | 78 | 1 |
| Long task time added | 7,662 ms | 55 ms |
| Valid RF snapshots | 94/96 | 71/71 |
| Dropped physics seconds | 0 | 0 |

BKG recorded 1,403 completed render requests and 21,962 scheduler
deferrals during the active interval. Deferrals can repeat for a tile.
The standard provider's render counter did not advance, so these counts
cannot support a direct comparison. The first ten seconds of the BKG
segment accounted for 4,415 ms of the additional long task time. Both
segments recorded zero additional incomplete scenery RF evaluations.
RF snapshots cannot establish step-level coverage or maximum gaps.

Build 179 limits the Cesium load queue time slice to at most 1.5 ms
during active regional loading where supported. This is a scheduling
target. A single upload can take longer. On desktop devices reporting
at least 8 GiB via navigator.deviceMemory, the flight tile target rises
from 512 to 768 for DGM5. Existing larger targets remain intact. Watch
memory and time to full detail during repeated low passes. The transport
retains its runtime-only no-store policy. The scenery, collision mesh,
vertical reference rules and RF controls remain unchanged.

For the next comparison fly the same line twice in each order with the
same warmup and viewport. Record terrainRequests.flightBudget and
terrainRequests.render.repeatedAdmissions. The latter counts repeat
admissions among the last 2,048 distinct render tile keys per provider
during recording. It includes retries. Compare long task time per active
second, rolling frame p95 and visual loading at the hall entrance.
From the repository root, run the following command on JSON or JSON.GZ
with the live radio monitor enabled.

```sh
python -m tool.benchmarks.free_flight_segments recording.json --output segments.json
```

The desktop, device and manual summaries are stored under
tool/benchmarks/reference with the build178_2026-12-21 suffix.

## Build 180 retest and Build 179 observations

Five matrices contain 1,951 measured samples in 105 runs. The four Swiss
reference/device matrices account for 1,861 samples and 78 runs. Wassen
verified all 21 contact targets and Bern now verifies all 21 as well.
There were 26 observed scenarios in Wassen and 27 in Bern; all 24 Urban
runs were observed. One Wassen scenario remains unverified even though
its contact evidence was present. A verified contact does not waive
scenario, plan or layer checks.

| Bern Urban median render FPS | Quality | Balanced | Performance | Compatibility |
| --- | ---: | ---: | ---: | ---: |
| RTX 2070, Build 178 | 22.44 | 36.03 | 40.55 | 59.29 |
| RTX 2070, Build 179 | 22.81 | 35.43 | 41.66 | 65.36 |
| Xclipse 920, Build 178, first 3 repetitions | 15.69 | 32.15 | 48.99 | 49.05 |
| Xclipse 920, Build 179, 3 repetitions | 17.91 | 46.24 | 57.01 | 65.06 |

The S22's twelve Build 179 runs were classified none-or-light thermal
pressure, unlike the earlier thermally constrained observations. These
are observed medians, not an isolated measurement of a renderer change.
The RTX 2070 reference used the detail building appearance; the S22
used legacy. The desktop gate still rejects all three exports, with 15,
10 and 19 failed checks for Wassen Acro, Bern Acro and Bern Urban.
The FPS target, layer/evidence and RF requirements are unchanged.

### RF continuity

The four Swiss matrices have 36 observed non-contact courses. Thirteen
meet both RF requirements (at least 95% valid physics steps and maximum
invalid streak below 1s). Wassen 0/6, Bern Acro 4/6, desktop Urban 5/12,
S22 Urban 4/12. The Rüdersdorf custom matrix recorded only three observed
speed courses; all missed both RF thresholds. The reported effective
provider was swisstopo, not BKG DGM5. The 24 remaining scenarios were
not exercised, and no contact or stable spawn was verified. Its 81,186
additional fallback samples and 2,897 native fallback batches are
first-to-last deltas. Outside the Swiss qualification region do not
substitute lower-detail or unqualified heights for missing data.

The cache previously skipped all resident keys during optional warming,
including keys older than the existing TTL. This meant an expired
highest-detail tile could only be replaced on foreground access.
Build 180 admits its replacement through the existing speculative
budget and reports prefetchExpiredRefreshes. Memory and age limits,
the availability recheck, and foreground concurrency stay unchanged.
This fixes a specific unnecessary foreground wait, not all RF gaps.

### S25 Ultra video and free-flight

The matching-sized free-flight recording contains 153 active,
unpaused snapshots and 16 excluded snapshots. The Balanced median
render rate is 95.92 FPS and the median of frame-pacing P95 values is
22.40 ms. The controller's RF quality snapshots contain 149 valid,
two stale and two error states; renderer observation quality is valid
in 151 of those snapshots. These are different signals, not measured
continuous RF duty cycle. The video shows sampled LOS, obstruction
and GPS Rescue climb states, and visually prominent red overhead
lines, especially close to infrastructure. The sparse visual samples
do not establish exact RF transition timing or continuous frame rate.
FPV-only schematic cable widths are reduced from 3 to 1.5 pixels.
Map presentation and obstacle source data are unchanged.

### Experimental BKG AGL mode

The previous benchmark prepare and layer paths refused regional terrain
even when all saved waypoints were AGL. With BKG DGM5 active and ready,
Build 180 permits virtual terrain-relative replay and local course
benchmarks. Planned AGL and the existing default AGL fallback are
resolved directly against one active provider-native terrain snapshot.
The benchmark's provider is pinned and a transition or replacement
invalidates subsequent passes. An ordinary saved route also refuses
recorded or absolute heights when regional terrain is unverified.
Swiss portable RF hints and geographic RF qualification matrices
remain Swiss-only. Actual live RF measurements on BKG still require
the existing verified local height grid and use its geographic conversion.
Native BKG LoD2 remains visual-only; native Swiss collision target
requirements are not relaxed when testing abroad. An unavailable target
remains unexercised. A custom terrain matrix is diagnostic evidence only.
Starting with Build 180 the desktop qualification script additionally
requires benchmarkTerrainMode=swiss-reference and swisstopo in every
measured sample. Experimental and missing provider evidence fail closed.

Retest with the same saved AGL route in the BKG region, once with the
test service active and once without. Record the exported terrain mode
and confirm that the provider never changes inside a run. Prefer route
playback and the Urban or individual speed-course diagnostic, rather
than Swiss-native target or portable geographic RF qualification.
Also repeat the existing Wassen and Bern reference matrices on the PC
and the S22 Urban and S25 Ultra free flights, retaining the same graphics
profiles, viewport and thermal observations.

## Build 182: raster budget and Build 181 evidence

Seven exports (2,137 samples) are summarized in
[`devices_build181_2026-12-21_summary.json`](../../tool/benchmarks/reference/devices_build181_2026-12-21_summary.json).
The three complete Windows reference matrices were evaluated without changing
any qualification thresholds; see
[`desktop_build181_2026-12-21_summary.json`](../../tool/benchmarks/reference/desktop_build181_2026-12-21_summary.json).
Desktop qualification is still blocked, notably by Urban raster/render cost,
RF continuity and incomplete infrastructure or contact evidence. Wassen and
Bern report 21 target-contact evidence flags each; one Wassen repetition nonetheless has a not-exercised scenario classification and does not qualify.
The experimental BKG matrix and cancelled non-BKG matrix are not reference
qualification. Unexercised contact cases are not successful collisions.

The 2560×1377 desktop Urban recording reports median sample FPS of 18.89,
32.62, 37.86 and 56.59 across Quality, Balanced, Performance and Compatibility.
The S22 medians are 21.76, 40.75, 56.09 and 55.12. The desktop Quality GPU p95
median is 42.92 ms. These are multi-factor device observations, not proof
of a single bottleneck. Build 182 caps MSAA to 1x for desktop flight rasters
at or above 2.5 million pixels and to 2x in mobile Quality. The start/profile
selection applies the cap once, with the selected render scale and scene
geometry unchanged; exit restores map graphics. The tradeoff is reduced
edge antialiasing. Compare the new `graphicsRaster.msaaSamples` alongside the
same resolution, profile and terrain settings rather than treating the
change as an equal-antialiasing comparison or claiming a measured FPS gain.

Only immutable, provider-owned sample-only decoded terrain tiles can remain
resident for five minutes instead of two. Normal tile expiry, provider reset,
byte and entry limits, interpolation at current requested coordinates and the
five-second observation freshness limit remain unchanged. Admission clocks
start at completed tile admission. Compare expiry and request counter deltas;
these are cumulative renderer counters, not per-export totals. The new
bounded observation error category is diagnostic only.

The manual imported scenery flight has one resident visual model, 21,103
visual triangles, 32,467 active collision triangles and a reported zero
local ground residual. Collision is user-confirmed; Build 181 does not export
scenery contact counts. Build 182 adds resettable `scenery.collisionQueries`
and `scenery.collisionHits`, counting sweeps and positive sweep results, not
unique crash events. Repeat the same manual scenery test before drawing a
numerical collision reliability conclusion. No proof of survey accuracy or
regional vertical datum approval is implied by these numbers.

Repeat the three reference matrices on Windows with build 182, the S22 Urban
matrix, and the same manual scenery test. Keep experimental-provider evidence
separate. No production, nationwide or geographic RF authority is granted.

## Build 183 — selectable flight MSAA and Build 182 evidence

The five exports from Build 182 contain 1,683 samples. See the desktop
qualification and device summaries for 2026-12-22 under
`tool/benchmarks/reference/`. FPS values below are medians of exported samples.
The Windows RTX 2070 matrices at 2560 × 1377 all failed the effective raster
check after the Build 182 cap. Comparing the resulting FPS with an earlier
build mixes rendering work and antialiasing changes.

| Bern Urban profile | Windows (3 runs) | S22 (1 run) | Windows target |
| --- | ---: | ---: | ---: |
| Quality | 21.03 | 17.75 | 40 |
| Balanced | 37.91 | 43.63 | 50 |
| Performance | 37.76 | 48.43 | 60 |
| Compatibility | 59.63 | 52.10 | 60 |

All 42 Windows native target cases reported verified contact. Of the 24
non-contact courses, 12 met both RF conditions (at least 95% valid steps
and a longest gap under one second). Wassen passed 2/6, Bern Acro 4/6
and Bern Urban 6/12. The 29 failed checks comprise 16 RF checks, five
incomplete layer checks, three raster checks, four FPS misses and one
structure load rate above the limit (Bern Acro, 10.4/s). Multiple checks can
fail in a single run. Keep vertical quarantine and qualification limits intact.

The manual BKG DGM5 flight around the imported scenery had a median 60.39 FPS
in 43 active samples, a reported ground residual of zero and 963 positive
sweeps in 5,149 queries across the recording. Repeated sweeps can describe
the same contact. All active samples reported TERRAIN_UNAVAILABLE for RF.
The terrain cache changes below do not establish BKG coverage or RF authority.

### Build 183 changes and verification

- Choose Graphics profile for Windows reference runs. Quality and Balanced
  request two samples, Performance and Compatibility one. Mobile Quality
  requests four. Existing settings with no MSAA selection follow the profile.
  Manual settings apply to benchmark startup as well. Test these separately
  with fixed resolution and profile. During benchmarks the live selector is
  disabled. Inspect `graphicsRaster.msaaMode`, `requestedMsaaSamples` and
  `msaaSamples` together. The last field records Cesium's scene property.
  Off and 1× both request one sample. Unsupported contexts fall back to one.
- Compare the building detail shader on walls and roofs. It reuses the linear
  wall footprint while retaining separate derivatives for staggered bricks.
  In Balanced on eligible desktops reporting at least 8 GiB, the second
  64 MiB reserve requires three further saturated windows at eight or more
  rapid structure reloads per second with no spare building budget. Track
  `rapidReserveMiB`, cache occupancy, rapid reloads and total loads per
  simulated second. The loan allowance shrinks with each reserve.
- On pilot changes, unpin fresh decoded geometry into the existing bounded
  cache with its original age. The 120 ms RF promotion budget now includes
  elapsed prefetch time. Check station reuse, promotion timeouts, valid steps
  and maximum RF gaps. The observation freshness limit is unchanged.
- Repeat Windows Acro in Wassen and Bern, then Bern Urban with three
  repetitions. Repeat S22 Urban and the manual scenery flight separately.
  Capture `radioRenderer.observationErrorCategory` and `rf.error` if RF
  remains unavailable. Device, geographic and production approval are open.

## Build 184 — Bern's first right turn and subsequent frame gaps

### Build 183 evidence

The 2026-12-22 device summary covers six recordings and 2,026 samples.
Only the three Windows reference matrices enter the desktop qualification.
The RTX 2070 viewport was 2560 × 1377. Windows and S22 profile runs each
had three repetitions. The separate Windows 4× pass had one per profile.

| Bern Urban | PC profile FPS | PC 4× FPS | S22 profile FPS | PC target |
| --- | ---: | ---: | ---: | ---: |
| Quality | 24.58 | 24.76 | 16.54 | 40 |
| Balanced | 36.69 | 32.59 | 38.31 | 50 |
| Performance | 36.27 | 36.64 | 39.60 | 60 |
| Compatibility | 62.13 | 55.03 | 44.76 | 60 |

Values are medians of exported samples. The single 4× trial cannot isolate
MSAA cost. Wassen passed all desktop checks. Bern Acro failed four, Urban
eleven. These 15 failures include seven incomplete infrastructure checks,
five RF checks and three FPS checks. All 42 native target cases reported
verified contact. The two Acro matrices passed both RF criteria on 12/12
non-contact runs, Urban on 8/12. The reference structure load rates were
6.54, 7.56 and 6.44 per simulated second (Wassen, Bern Acro, Bern Urban).

For each Windows Urban profile run, take the largest rolling frame gap
reported in samples with stage `speed-curve`. These twelve maxima range from
470.1 to 2399.1 ms. The windows span up to 240 frames and include earlier
work. Seven runs recorded an opening count change from zero to positive at
14.225–14.633 simulated seconds, with rolling CPU render maxima of
892.7–2355.7 ms in those samples. The other five runs also show long gaps.
A single cause and a periodic one-second cadence cannot be inferred.

In these 12 runs the depth probe counters increased by 2,462 attempts and
19.4 seconds of readback work in total (last minus first sample per run).
Terrain load progress previously reset the GPU cooldown. The measurement
does not identify the cost of each revision or attribute every stall to it.

### What changes in Build 184

- With automatic tunnels enabled and the terrain material slot free, the
  flight prepares zero-width slots for the current preset before shader
  warmup. The same layout covers subsequent active and empty selections.
  Uniforms are filled only for real portals. The terrain and model masks
  share their selection with collision and RF. Distant fragments skip
  portal geometry tests outside a conservative 80 m radius. Foreign
  materials and clipping owners retain priority. The preparation can add
  startup cost. Check startup time alongside the motion measurements.
- Terrain loading during a pending pan of at least 0.20 rad/s gets a 2 ms
  slice for 400 ms after the last qualifying update. The fast-turn detail
  threshold stays unchanged. A terrain progress event still expires depth
  samples. It no longer cancels GPU probe pacing unless a previous contact
  or a nearby surface calls for immediate refresh. Exclusion changes
  still force a fresh probe. CPU mesh sweeps run as before.
- The structure experiment can grow its corrected CPU output cache from
  16 MiB / 8 entries to 32 MiB / 24 entries on desktops reporting at least
  8 GiB after an accepted mesh misses the cache on verified reload. The
  source hash, transform and axis checks still apply. The reserve costs at
  most 16 MiB of additional cached buffers. A cache entry has no bearing
  on Cesium residency or geographic approval.
- The seven incomplete checks all reported global structure quarantine.
  The last Windows Urban sample had 487 pending candidates of 570 with 83
  accepted. The new verticalQualification camera flags sample the existing
  coverage test at the camera location. They provide no clearance claim
  for the course. Global checks are unchanged.

### Retest

Repeat Bern Urban and Bern Acro with Graphics profile, three repetitions
at the same viewport. Recheck Wassen and S22 Urban. Keep 4× as a separate
experiment. Inspect the first right turn, east leg and return, including
`infrastructure.schematicTunnels` material installs, releases, capacity and
opening count. For stable profiles the opening count should change without
another material install. Check the rendered tunnel entrances and repeated
contact with the imported scenery.

The profiler records continuous foreground intervals of at least 33.34 ms
and 1.8 times the smoothed cadence. Within each profiling session deduplicate
`frameHitches.recent` by sequence. The last eight events and the worst event
are retained. The count reveals overwritten events. Start times are relative
to profiling start, in wall-clock milliseconds. Render time belongs to the
preceding frame. Step and aperture revision are sampled at the end of the
gap. Check the spacing of distinct events and whether draw sampling coincides
with them. The original qualification timing remains independent.

The BKG DGM5 manual run recorded 743 positive sweeps in 3,958 queries and
57.92 median FPS across 38 active samples. RF was unavailable in all 38.
Inspect `radioRenderer.regionalHeight` for grid preparation, pose coverage and
provider verification on the next flight. Keep RF unknown outside verified
coverage. These recordings do not establish release readiness.

## Build 185 – scoped native geometry and remaining frame stalls

### Build 184 evidence (2026-12-22)

Six supplied exports were evaluated. The Windows reference still fails 23
checks (Wassen Acro 1, Bern Acro 10, Bern Urban 12). The additional Bern
Urban single repetition is separate from the three-repeat gate. See the
two Build 184 summaries in `tool/benchmarks/reference`.

| Bern Windows Urban profile | Build 183 median FPS | Build 184 | Target |
| --- | ---: | ---: | ---: |
| Quality | 24.58 | 19.03 | 40 |
| Balanced | 36.69 | 34.65 | 50 |
| Performance | 36.27 | 41.92 | 60 |
| Compatibility | 62.13 | 63.92 | 60 |

The PC video shows the first bank at about 1:22 and 3:18, with a briefly
stationary banked view in the Performance leg around 5:07. The extra
single-repeat export measures a 623.4 ms gap in the first Performance
turn. The video clock is not synchronized to the profiler. Native
aperture material installations and releases did not change during the
measured courses. Large gaps persist with the stable material, so
reinstallation alone cannot account for them. The 12 reference Bern
Urban runs still made 80–104 native ray attempts each, with no accepted
ray hits. Both native depth and ray queries can force offscreen drawing
and GPU readback. A gap can contain other renderer, worker or driver work.
The frame diagnostic now records the calls and their measured wall time
within the gap rather than assigning the entire stall to a guessed cause.

Reference Bern Acro structure loads reached 9.02/s (target below 8/s).
The repeated reloads remain substantial despite the previous cache
reserve. The first Bern pier run stopped at the stand-off because the
target identity changed or was temporarily absent. The support audit
reported changing heights and published support count. Subsequent
repetitions passed, with 41 of 42 native contact runs verified across
both locations. Revalidation now keeps the same stationary side only
when it still exists in the actual ready support and the aim point
remains inside the shared vertical extent. Final approach geometry is
checked again. Final collision still requires the exact current support
identity. A displaced, hidden, replaced or unavailable pier fails.

The S22 Urban export had medians of 20.11, 33.02, 40.45 and 44.65 FPS.
Its RF failed in three of twelve courses, while the reference Windows
Urban RF passed ten of twelve. Wassen and Bern Windows Acro passed all
twelve speed-course RF checks. The extra PC Urban passed all four RF
checks. The BKG manual recording had 28 active samples with median
50.98 FPS and 989 additional positive scenery collision sweeps across
2,749 queries. The grid was prepared but the pose was outside the
verified coverage throughout those samples. It cannot safely provide
ellipsoidal RF heights there.

### Changes and limitations

Optional native CPU collision geometry decoding now considers a local
100 m envelope and the existing 120 m motion lead, the planned approach,
and the actual radio station to current and predicted aircraft corridor
with a full worst-frequency Fresnel radius and endpoint margin. A known
frame-matched station is required for RF scoping. With a missing station,
unsupported bounds, or an active planning phase, retain ordinary
admission. The existing bounded deferred buffer retains exact source
bytes until eligibility changes. If retention cannot fit, use the
ordinary budgeted admission path. Rendering and required datum
corrections remain independent. Native CPU positive collision sweeps and
native RF shadow semantics remain unchanged. The optional native ray is
skipped only when the complete bounded resident/selected sphere scan
finds no relevant candidate, with unknown bounds falling back to the
ordinary probe. Independent height probes remain available. Native RF
still has no authority to infer a clear path from the resident subset.

Cache loans on known >=8 GiB desktops stay allocated within the existing
combined building and structure ceiling until building cache growth
consumes the capacity. For smaller desktop profiles, three consecutive
saturated severe reload windows at the original hard ceiling can add
32 MiB to Performance or 16 MiB to Compatibility. Mobile and low-memory
policies are unchanged. Neither SSE defaults nor MSAA overrides change.
The empty-slot clipping branch avoids evaluating fragment derivatives
when the uniform mask has no active opening. Shader compilation and
driver timing still require real-device validation.

Global vertical qualification remains separate from the local footprint.
The 14 infrastructure failures include global pending/quarantined
structure content; camera samples did not report a local quarantine.
The country-wide geometry/height authority is still unqualified, and
a camera observation cannot establish an entire route. No qualification
threshold or failure state has been removed. The uncovered BKG manual
flight needs independent grid/provider coverage for a genuine RF fix.

### Next qualification

Use Graphics profile MSAA, the same viewport and the same benchmark
settings as Build 184. Repeat Bern Urban and Bern Acro three times,
then Wassen Acro and S22 Urban. Keep the extra one-repeat/video
observation separate from reference qualification.

- Compare distinct `frameHitches` by sequence, especially first turn and
  return. `gpuProbes` reports call count, ray/depth split, total and
  maximum synchronous wall time within the interval.
- Compare native CPU `focusDeferred`, `focusReadmitted`,
  `focusFallback`, `deferredDropped`, pending and worker timing.
  `rayScopeSkipped` reports rejected optional ray work, not clear
  collision coverage. Verify actual positive collision evidence at all
  native targets and in imported scenery.
- Compare structure loads/s, rapid reloads, borrowed/reserve MiB,
  `cacheReclaims`, GPU/CPU render P95, and RF valid steps/gaps.
  Compatibility must still pass 60 FPS and all other reference thresholds.
- Confirm the bridge pier uses the exact current support at impact,
  including any `bridgeTargetRevalidations`. Missing targets must still
  fail. Check portals and terrain alignment visually.
- On the BKG manual flight, check the explicitly reported grid coverage
  reason. Do not equate imported scenery collision success with verified
  regional RF datum coverage.

## Build 186 – isolate stalls during fast flight

### What the four Build 185 exports show

The reference folder contains the desktop gate report and a separate
four-export summary for 2026-12-22. The three desktop exports and the
Android Xclipse 920 export cover 60 observed passes. All 28 planned
Acro contacts were verified, including all three Bern pier contacts.
Wassen has only one round. The desktop gate still reports incomplete
layers or infrastructure, RF gaps and missed FPS thresholds.

| Bern Urban, three rounds | Quality | Balanced | Performance | Compatibility |
| --- | ---: | ---: | ---: | ---: |
| RTX 2070, Build 184 | 19.03 | 34.65 | 41.92 | 63.92 |
| RTX 2070, Build 185 | 22.62 | 36.77 | 40.99 | 61.14 |
| Xclipse 920, Build 184 | 20.11 | 33.02 | 40.45 | 44.65 |
| Xclipse 920, Build 185 | 15.21 | 41.06 | 41.37 | 43.87 |

These are median exported FPS samples. The Build 184 single-round video
session is excluded. On the RTX 2070, 40 distinct captured Urban gaps
exceeded 200 ms. Of those, 16 contained a GPU model probe and six spent
over half the gap in those calls. One 856.3 ms interval near the first
turn contained 762.5 ms of synchronous ray work. Another 766.8 ms gap
had 646.2 ms of render callback time and zero probes. A pending queue
alone cannot identify a mountain tile as the cause. The asynchronous GPU
may also be finishing earlier commands during a synchronous call.

Across the twelve Urban runs per device, first-to-last sampled counter
deltas give 1,134 ray attempts in 16.83 s on the PC and 1,107 in 33.97 s
on Android. Both recorded zero positive ray hits. These elevated courses
do not establish that the same probes are redundant near a facade.
The Build 185 event counts are lower bounds from the peak and eight
recent entries, deduplicated by sequence within each run. Its first-turn
estimate uses end steps 1451 to 2449. Build 186 records the actual stage.

### Optional controls

The three settings are independent. Standard keeps the previous policy.
They can be changed before or during a flight. The renderer restores map
settings when leaving flight. Existing qualification matrices use the
standard policy. Manual MSAA remains independent.

- Horizon uses Cesium's altitude-independent horizontal fog density for
  Reduced (0.00028) and Near (0.00075). This changes terrain selection
  and haze. It does not impose a hard far clipping plane. Looking vertically
  reduces the fog effect. The provider and RF height sampling stay enabled.
- Paced limits the terrain queue time slice to 1.5 ms, or 1 ms during fast
  motion and turns. Sprint uses 0.75 ms at speed, limits terrain descendants
  to four, suspends sibling prefetch and culls moving 3D requests. Sprint
  enters at 30 m/s and releases below 22 m/s once 1.2 s have elapsed since
  the last 30 m/s sample. The extra terrain error allowance of 5 requires
  at least 100 m AGL and descent no faster than 5 m/s. Detail and native
  geometry can arrive later. The private queue hook is capability-checked.
  The slice cannot preempt a single expensive tile or a synchronous GPU wait.
- Limited GPU probes apply at 30 m/s or more, at least 80 m above the
  rendered ground, with descent no faster than 5 m/s. A fast ray miss and
  the depth query use separate frames. An expensive miss or a sampled top
  more than 30 m below the aircraft can defer further reads for 1.4 s.
  Standard cooldowns for expensive calls still apply. A fast aircraft can
  travel 70 m during 1.4 s at 180 km/h. Model contacts relying on GPU
  fallback can be missed. Use Standard for contact qualification. CPU
  sweeps and validated contacts are retained. The diagnostic GPU-off
  control cannot be selected as a saved flight preference.

### Stalls & streaming · 72 / 180 km/h

Select the saved Bern Altstadt benchmark route, keep the same viewport,
hardware and MSAA setting, then start with one repetition. Export JSON.GZ
for the run evidence. Each variant has a warmup and a measured flight.
The matrix fixes Balanced with profile resolution, adaptive rendering off,
the same physics configuration and live RF. The slow course uses the same
start, altitude planning, heading and timed turns. It covers less ground.
The speed comparison includes the change in exposed geography.

| Case suffix | Variation from reference |
| --- | --- |
| reference-180 | Standard baseline |
| reference-72 | 20 m/s instead of 50 m/s |
| near-180 | Near horizon only |
| paced-180 | Paced terrain only |
| sprint-180 | Sprint terrain and 3D streaming |
| limited-180 | Limited GPU probes only |
| combined-180 | Near, Sprint and Limited |
| combined-72 | Same combined settings at 20 m/s, below sprint and probe activation |
| no-probes-180 | Diagnostic control excluding both native ray and model height reads, CPU sweeps retained |
| no-layers-180 | Diagnostic control hiding buildings, structures and vegetation, including their dependent collision work |
| repeat-180 | Identical baseline for cache and thermal drift |

The second repetition runs in reverse and the third rotates the list.
The controls do not establish collision completeness. The entire matrix
is diagnostic only. Verify the selected changes with the regular Urban
and Acro matrices before release.

Use the whole-pass counters in each run's `frameStalls.total`,
`frameStalls.firstTurn` and `frameStalls.reverse`. They count continuous
foreground intervals once and reset between passes. `over100Ms` counts
gaps longer than 100 ms. `excessOver100Ms` sums each gap's excess over
that threshold. `probeDominant` and `renderDominant` require more than
half the gap. Queue activity, speed and snapshot overlap are context,
not causal proof. Check the effective raster, speed plan, probe counters,
thermal status, layer verification, RF validity and measured flight
budget. The study caps raw rows at 990 across repetitions to leave room
for the full run evidence. The counters cover all measured frames.

Compare the two 180 km/h baselines first. Differences of the same size
as their drift need repeats. Compare the Near and Paced cases for terrain
sensitivity, Sprint for additional fast-motion relief, and Limited against
the GPU-off control for remaining readback cost. The three-layer control
also changes model availability. A fast result there needs a follow-up
with the ordinary layer benchmark. Do not rank incomplete flights.

## Build 187 – fixed offline cross-platform renderer reference

The Bern Build 186 Windows and Android recordings are useful real-world observations, not the same workload: stored route identities, actual renderer resolution/configuration, streamed/resident native meshes and thermal evidence differ. Build 187 adds a separate **Cross-platform · offline 720p** matrix, accessible from Developer options → Automated benchmarks. No stored route, live terrain, network assets, user graphics profile, or adaptive resolution enters the reference scene.

- Fixed 1280 × 720 drawing buffer, WebGL2, one MSAA sample, same Cesium version, procedural ground mesh, 16 urban batches, bridge, 2,413 boxes and 341 trees. Camera course is indexed by frame (no delta-time movement), fixed camera field of view and lighting time. Main viewer render loop, live radio and bridge support cadence are quiesced during each repetition.
- New scene per repetition: 60 fixed warmup poses followed by every one of 180 measurement poses. The reference reports render + WebGL finish elapsed time, not display FPS or isolated GPU timestamp; throughput = 180,000 / sum(frame milliseconds). Wall-clock throughput including scheduling yields is a separate metric. No physics, layer loading or RF measurements are inferred.
- JSON/GZIP comparison verifies fixture, Cesium version, raster, command-count range, samples and full measured frame durations. Different hardware/OS is intentional. Cross-device differences are not marked as application regressions. Real-world matrices retain their existing stricter coverage and renderer checks.
- For comparable physical conditions: use the same build, foreground window, external power connected consistently (or battery consistently), power-saving disabled, idle background apps and similarly cool devices. Three repeats are recommended. Thermal/power data are best effort on Android, unknown where unavailable. Pending work from the surrounding app, driver scheduling, DVFS, and thermal conditions cannot be made identical in software. A lost WebGL context, missing WebGL2 or mismatched actual raster stops the run instead of reducing quality.
- Standard high-speed terrain pacing now caps the load slice at 2 ms for a brief interval following genuine slow frames plus pending terrain. This is separate from the optional more aggressive paced/sprint variants; no extra LOD or collision compromise. Mesh correction now yields cooperatively after ~2.5 ms (checked every 64 operations) or at most 1,024 operations. This is a soft CPU budget, not a hard bound on expensive individual operations. Identical pinned source header jobs share qualification only for exact region, matrix and up-axis equality. New queue occupancy and peak counters distinguish scheduling backlog from unrequested mesh inventory.
- Re-run the existing 72 / 180 km/h streaming matrix at Bern on both devices after the fixed reference. Compare reference versus reference, especially the first turn and >100 ms gaps. Do not select combined diagnostic mode as production purely on FPS.

Verification environment: targeted JS regressions and pinned Cesium geometry construction run locally; Flutter/Dart SDK and a working Chromium executable are not available in the patch workspace. Full WebGL smoke, platform execution, and performance improvement must be confirmed on-device.

## Build 188 – bounded native probe scope and diagnostic stall partition

Five Build 187 exports are archived in derived form in
`tool/benchmarks/reference/devices_build187_2026-12-22_summary.json`.
Three are the same fixed offline 720p fixture (180 measured poses; 18
commands; 43,112 fixture triangles; 1 MSAA sample). The render-plus-finish
throughput / P95 / wall throughput including yields is 4422.60 / 0.4 ms /
194.62 on RTX 2070, 1892.74 / 0.9 ms / 214.21 on Adreno 830, and
600.80 / 3.5 ms / 159.46 on Xclipse 920. These are synthetic rendering
measurements, not application/display FPS or isolated GPU execution times.

The two other exports are one repeat per Urban profile (Bern). They use
different route hashes and raster sizes and must not be combined into
a cross-device application regression result.

| Device | Profile | Median FPS | Gaps >100 ms | Max gap | First turn max | RF valid steps |
|---|---|---:|---:|---:|---:|---:|
| RTX 2070 | Quality | 27.14 | 57 | 657.8 ms | 182.0 ms | 97.18% |
| RTX 2070 | Balanced | 35.61 | 13 | 308.2 ms | 308.2 ms | 99.79% |
| RTX 2070 | Performance | 38.99 | 9 | 468.3 ms | 468.3 ms | 95.98% |
| RTX 2070 | Compatibility | 62.74 | 5 | 479.5 ms | 75.8 ms | 98.68% |
| Xclipse 920 | Quality | 23.55 | 36 | 305.5 ms | 305.5 ms | 98.61% |
| Xclipse 920 | Balanced | 32.30 | 15 | 152.6 ms | 124.0 ms | 99.74% |
| Xclipse 920 | Performance | 39.24 | 17 | 147.7 ms | 97.7 ms | 89.92% |
| Xclipse 920 | Compatibility | 45.51 | 13 | 243.5 ms | 141.8 ms | 99.46% |

Evidence and changes:

- The last raw sample of each flight contains 79–109 directional GPU
  attempts on Xclipse (91–99 RTX), no directional hits and no scope
  rejections. Some long gaps include a single synchronous GPU probe.
  However only 5 of 81 Xclipse gaps and 7 of 84 RTX gaps above 100 ms
  were probe-dominant. RTX render-dominant gaps remain substantial.
  Tighten the optional native ray gate using the pinned tile's
  conservative content sphere and, where available, padded oriented
  bounding box. Include selected and off-camera resident tiles; unknown,
  invalid or capped coverage retains the ray. CPU surface and RF queries
  are unchanged. This gate does not assert unloaded geometry is clear.
- On Xclipse, only 1–3 top depth probes ran in each flight. A costly
  directional miss can repeatedly exclude the independent depth sample.
  The next eligible probe is now a fresh depth read after the adaptive
  cooldown in Standard mode too. This avoids escalating readback demand
  and prevents depth starvation. It changes fallback sampling cadence;
  actual face/roof and high-speed physical contact tests are required
  to confirm no regression when CPU coverage is incomplete.
- Standard flight at 162 km/h or higher with known AGL >=100 m, vertical
  speed >=-5 m/s and actual pending terrain starts the existing 2 ms
  load slice immediately. At lower/unknown clearance, descent or lower
  speed the reactive policy still applies. No extra SSE degradation,
  change in MSAA, collision removal or RF removal. This is a soft
  traversal budget; a synchronous task already running cannot be
  preempted by JavaScript.
- New long-gap fields describe the previous render, latest next-scene
  preparation, latest update subset, and remaining wall time. Missing
  phase events produce null rather than fabricated values. Physics and
  snapshot deltas are independent inclusive metrics; never add them to
  the disjoint render/preparation partition. Remaining wall time may
  include queueing, skipped updates, probes, callbacks, driver waits or
  GC; it does not prove a specific cause. Whole-pass counters retain
  first-turn and reverse summaries.
- Global structure correction remained incomplete: RTX finally accepted
  38/570 deferred mesh candidates and Xclipse 2/570. Neither recorded
  a mesh correction failure. Point-local camera qualification was not
  quarantined at the recorded endpoints. A new conservative 150 m
  horizontal bounding square reports local/global not-requested,
  pending, failed, accepted/not-resident and resident candidate counts.
  Manifest extent and coverage are not a proof of collision/RF geometry.
  Nationwide release qualification is deliberately unchanged.

Next verification: on the PC and S22 run the existing 11-case 72/180
km/h streaming isolation matrix (the new exports only contain the four
Urban profiles and the fixed reference). Three repeats if practical,
same route, settings and device conditions; compare control vs control,
then individual variants. Record absolute first-turn and full-flight
>100 ms gaps, not just median FPS. Compare new scope skips, deferred
depth reads, timing partition, RF step ratio and local mesh scope.
Run the normal Urban profiles again and confirm normal CPU/native model
roof, wall and bridge contacts plus imported scenery contact. Do not
approve release from diagnostic modes or synthetic throughput alone.

## Build 189 – direct native renderer pacing and additive layer isolation

The three Windows Build 188 exports include 33 isolation flights (three
repeats of eleven cases), 12 Urban flights (three repeats of four profiles)
and a 104-row manual recording. Derived evidence:
`tool/benchmarks/reference/desktop_build188_2026-12-23_summary.json`.
Both scripted matrices used the Bern route hash; the isolation matrix
uses the Balanced profile raster, unlike the independent Urban matrix.
The slower course covers less ground during the same fixed-step duration.

| 180 km/h isolation case | Median of run median FPS | Gaps >100 ms (3 runs) | Worst gap |
|---|---:|---:|---:|
| Reference | 37.92 | 25 | 256.8 ms |
| Near horizon | 42.36 | 16 | 185.9 ms |
| Paced | 38.83 | 24 | 254.9 ms |
| Sprint | 42.57 | 22 | 283.5 ms |
| Limited GPU probes | 38.78 | 22 | 234.9 ms |
| Combined | 45.60 | 13 | 204.5 ms |
| No GPU model probes | 40.71 | 22 | 310.0 ms |
| No native buildings/structures/vegetation | 123.51 | 0 | 78.5 ms |
| Repeated reference | 38.67 | 22 | 275.5 ms |

The 72 km/h reference reaches 28.37 median FPS with 15 gaps above
100 ms across three repetitions; Combined reaches 32.04 FPS with eight.
The slower course sees a different scene footprint and more selected
native commands. Do not infer a general speed/FPS law from these passes.

The no-native-layers control retains infrastructure preferences and RF,
but cannot qualify collision or RF geometry for disabled content.
Compared with the baseline, disabling GPU model probes removes the
probe-dominant gaps but leaves 19 render-dominant gaps. In Urban Quality
there were 153 gaps above 100 ms across three runs, of which 96 were
render-dominant (worst gap 744.2 ms). The manual recording's continuous
61.5 s contained three gaps above 100 ms, including one 475.3 ms gap
dominated by the prior measured render (463.4 ms). These findings
prioritize native visual rendering and resource preparation; they do
not establish which individual native layer or GPU job caused each gap.

Urban medians (Quality/Balanced/Performance/Compatibility):
22.23 / 40.06 / 43.10 / 64.55 FPS. Three Quality repetitions recorded
RF valid-step ratios as low as 80.89%, Performance as low as 91.70%.
Do not declare production RF qualified from these observations.

Implementation:

- The pinned 1.145 renderer creates a JobScheduler with 30 ms buffer,
  10 ms texture and 10 ms program budgets (50 ms aggregate). During
  flight use the same Cesium scheduler with aggregate 12 ms (7/3/2),
  8 ms (5/2/1), or 6 ms (3/2/1) in Standard/Paced/Sprint respectively.
  The scene and frame-state references must match; otherwise leave them
  untouched. Pause/exit restore the original object. Report native
  accepted/deferred work and the budget actually installed. This
  preserves Cesium's starvation handling, not a hard synchronous
  execution limit. Some uploads/shader work is outside its control.
- Limit ordinary native tile process calls per owner/frame to 4/3/2 ms
  (buildings/structures/vegetation), or 2/1.5/1 ms during Sprint.
  Allow the first priority item per owner even if it is expensive.
  Only official scene-owned sources in active unpaused flight use
  pacing; the pinned processing queue and native readiness accounting
  stay intact. Subsequent frames continue unfinished work. This can
  increase time-to-detail; verify loaded geometry and RF before release.
- Opt-in Near + Sprint at known >=100 m AGL and >=-5 m/s vertical speed
  enables native dynamic SSE relaxation with a modest distance fog
  density (0.0008) and factor 24. Exit the mode on descent, unknown
  clearance, <90 m AGL, pause or loss of the options. Base SSE, MSAA,
  CPU collision/RF and selected graphics profile are unchanged.
  Cesium's distance- and view/height-dependent term limits distant
  detail. No guarantee that all near geometry is loaded.
- Prior ray scope never rejected a ray in these measurements. Dense
  native caches approached or exceeded the old 2,048-entry limit, and
  Cesium's tileLoad events can also include external hierarchy content.
  Bound actual renderable residency to 8,192 per layer. Explicitly
  non-renderable hierarchy nodes with no expired content cannot yield
  a native positive ray. Unknown, expired, selected and off-camera
  geometry remain conservative; cap overflow fails open. Expose actual
  resident set/overflow and scope counts, and distinguish renderable,
  hierarchy and unknown load/unload counts without redefining prior
  total tileLoad metrics.
- Report native prePassesUpdate timing, separate from normal tileset
  update, and per-layer processing admissions, deferrals and elapsed time.
  This captures native processing that may not be included in the old
  update measurement. No caching policy changes are inferred from the
  render-only timings.

Next: Developer options → Automated benchmarks → **3D layers · stall
isolation (180 km/h)**. Eight cases: all layers, buildings alone,
structures alone, vegetation alone, no native layers, GPU timer off
(all layers), Near+Sprint with standard model probes, repeated reference.
Same Balanced profile, route and course; retain RF and available
collision work. This is diagnostic only and does not replace existing
Urban or 72/180 km/h matrices. Start with one repetition, then confirm
the best ordinary settings with at least three repeats and manual
roof/wall/bridge/imported-scene contacts. Run the existing Urban profiles
for the performance gate. Monitor first-turn tails, aggregate gaps,
native pacing, local mesh coverage and RF valid steps. No nationwide
production approval is implied.

## Build 190 – post-reversal cadence and infrastructure isolation

The five Build 189 recordings comprise 8 Native isolation and 12 Urban
flights on each of the Windows RTX 2070 and Android Xclipse 920 devices,
plus a 72-row Windows manual export. The derived evidence (including
uniquely identified no-native-layer hitches, obstacle update traces and
source hashes) is in
`tool/benchmarks/reference/devices_build189_2026-12-23_summary.json`.
Both scripted sets use Bern Altstadt; route hashes and raster dimensions
differ between devices. The Android reference begins at moderate thermal
pressure; all other Android cases are classified severe-or-higher.
Compare matched cases on the same device, preferably after cooling.

| Native-layer control (180 km/h) | PC median FPS | PC gaps >100 ms | S22 median FPS | S22 gaps >100 ms |
|---|---:|---:|---:|---:|
| Reference | 38.9 | 9 | 30.8 | 26 |
| Buildings only | 50.8 | 2 | 49.3 | 9 |
| Structures only | 71.4 | 1 | 67.6 | 8 |
| Vegetation only | 103.8 | 0 | 81.6 | 6 |
| No native layers | 122.7 | 0 | 89.4 | 11 |
| GPU timing off | 39.1 | 6 | 25.5 | 49 |
| Near + Sprint | 51.7 | 1 | 27.2 | 44 |
| Repeated reference | 36.8 | 8 | 25.4 | 47 |

The Android no-native-layer control has observed gaps at 27.017,
29.008, 31.019, 33.015 and 35.034 s (72.7, 108.6, 90.0, 103.9 and
86.6 ms). All five report zero GPU model probe calls and zero pending
terrain tiles. Of the 11 gaps above 100 ms in this run, all are dominated
by wall time outside the observed scene callbacks and nine have no GPU
probe. During the same interval local obstacle viewport refreshes recur
at about two-second intervals, with cumulative payload preparation
increasing by approximately 40–49 ms per refresh and no new broad
database query. This is a credible periodic CPU-work suspect, not a
per-hitch causal attribution. The PC no-layer control has no gaps above
100 ms but has an 86.6 ms maximum; its two observed over-50 ms reversal
gaps are dominated by measured render time with terrain still pending.
The previous hitch filter cannot establish the cadence of smaller gaps.

Urban Quality remains a release blocker: median of three run median FPS
is 26.6 (214 gaps >100 ms) on PC and 13.9 (361 gaps) on S22. Balanced,
Performance and Compatibility achieve 37.4/39.7/62.1 FPS on PC and
26.2/34.1/41.3 on S22, respectively. All four S22 profiles were thermally
severe-or-higher. The PC manual recording contains 14 gaps >100 ms
during 43.8 s of counted continuous intervals (maximum 560.1 ms).
These are diagnostic results, not release approval.

### Changes to the isolation matrix and measurements

The `native-layer-isolation-v2` matrix retains the original eight cases
and adds seven matched controls: schematic tunnels off, obstacle
vectors/models off and both off, each with all native layers enabled
and disabled; the final residual control additionally disables model
probes. "No infrastructure" in these case IDs specifically means
schematic tunnels plus obstacle vectors/models, not every possible
scenery or bridge source. Global collision preference and RF remain
enabled. Disabling geometry or probes cannot qualify production
collision/RF. Exports distinguish `infrastructureRequested`,
effective map settings and `infrastructureVerified`.

Cumulative frame events count >20 and >33.34 ms independently of the
older >50/100/200 ms thresholds. The five-second `speed-west` return
leg has its own `frameStalls.afterReverse` bucket. Relative anomalies
(at least 20 ms and 1.8 times recent cadence) are counted independently
of the older hitch-event ring; consecutive anomalous intervals near
one or two seconds have separate counters. The counters are not timer
identification or display-refresh measurements.

The obstacle controller yields to the event loop after approximately
4 ms of candidate scoring, payload conversion/serialization or near
coverage scanning during flight. Ranking, exact serialized signatures,
heights, retained near priorities, and full-population publication are
preserved; stale operations cancel at the yield boundary. A single
expensive feature, final sort, bridge serialization or other work can
still exceed this soft budget. Disabled hazard areas no longer build
and serialize a second payload. Compare `admissionYields`,
`admissionWallMs`, `admissionCpuMs`, `admissionMaxSliceMs`,
`payloadBuildYields`, `payloadBuildCpuMs` and
`payloadBuildMaxSliceMs`; `payloadBuildMs` is wall time and now
includes cooperative yielding, so it is not directly comparable as
CPU time to older builds.

Next device verification: run Native layer isolation once per cool
device before running Urban profiles. Compare matched no-native-layer
cases with tunnels/obstacles individually disabled, then the combined
and no-probes residual controls. Compare reversal and westbound return
counts as well as overall gaps, obstacle work, thermal classification,
terrain streaming, RF and preparation coverage. Repeat matched
references before interpreting small differences. Build 190 is not a
production qualification or evidence that the periodic stalls are fixed.

## Build 191 – reusable obstacle preparation and reversal-stable Sprint

The three Build 190 Native isolation v2 recordings contain 45 flights in
Bern Altstadt (15 per device). Derived run totals, stage-specific observations,
source hashes and final obstacle counters are in
`tool/benchmarks/reference/devices_build190_2026-12-23_summary.json`.
The RTX 2070 used a 2176×1170 canvas, the S22/Xclipse 920 306×627,
and the S25 Ultra/Adreno 830 326×665. Thermal conditions also differ;
the initial S22 runs are cooler than in Build 189. Do not equate FPS
across devices or attribute all changes to software.

| Case | RTX 2070 FPS / >100 ms | S22 FPS / >100 ms | S25 Ultra FPS / >100 ms |
|---|---:|---:|---:|
| All native layers | 41.1 / 11 | 46.5 / 4 | 87.6 / 0 |
| Buildings only | 52.0 / 4 | 39.2 / 7 | 104.8 / 0 |
| No native layers | 117.4 / 0 | 83.4 / 1 | 118.2 / 0 |
| No native layers or obstacles | 136.3 / 0 | 96.7 / 0 | 120.2 / 0 |
| No native layers, tunnels or obstacles | 141.6 / 0 | 111.7 / 0 | 120.2 / 0 |
| Near + Sprint | 51.9 / 0 | 46.4 / 11 | 76.0 / 0 |
| Repeat reference | 38.0 / 5 | 38.1 / 14 | 78.4 / 0 |

The No Layers S22 run falls from 11 gaps above 100 ms in Build 189 to
one in Build 190, subject to different thermal conditions. The PC No Layers
run remains at zero, although its FPS decreases slightly. The S25 Ultra
has no gaps over 100 ms in the recorded 15 runs; this is not proof of
uniform frame cadence. On the five-second westbound leg, comparing
No Layers with No Layers/No Obstacles, counts above 20 ms decrease
from 16 to 2 on PC, 37 to 3 on S22, and 4 to 0 on S25 Ultra. This
supports obstacle overhead as one contributor, not the only cause.
On the PC the reference still shows 11 long gaps, eight dominated by
the measured render callback. Westbound sampled command medians are
1,746 overall and 1,309 buildings in the reference, versus 1,053 and
856 in Near + Sprint. The latter has zero gaps over 100 ms on PC but
does not show the same benefit on either phone. These are sample-window
medians, not exact per-frame command counts.

The residual PC no-native/no-infrastructure/no-probes control contains
one 319.2 ms gap dominated by unpartitioned outside-scene time. Do not
attribute that to a disabled subsystem. The S22 still has RF-invalid
snapshots in some runs; disabled geometry cannot establish RF/collision
accuracy. The S22/S25 runs with tunnels enabled but no admitted tunnels
also cannot establish actual tunnel geometry behavior. Layer quarantine
remains visible even in diagnostic controls where the relevant layer
was disabled.

### Build 191 changes

- Complete supplementary near-window queries can be reused with a
  bounded spatial margin (0.015° longitude, 0.01° latitude); cached
  features are filtered to the original near window before admission.
  A result reaching the 12,000-feature cap is not cached as complete.
  Fall back to the exact original query; avoid repeating an unsuccessful
  padded query while its rejected scope covers the request.
- Prepared obstacle payloads retain only the last admitted population.
  Exact feature content, attachment role, dataset and height grid are
  compared before reuse. Source geometry and prepared payloads are
  immutable; superseded cache transactions cannot publish stale state.
  Avoid population-sized JSON concatenation: compare per-ID encoded
  entries exactly, preserving geometry and height semantics.
- Conservative local-metric bounding-box rejection precedes point/line
  distance scans. It cannot exclude a line crossing the protected area.
  Attachment grid cells use integer pairs rather than repeated formatting.
- In the optional Sprint mode, carry fast streaming through a turn for
  at most 3.5 s after a real high-speed pose (when high clearance is
  known and not descending). The ordinary fast hysteresis remains;
  turn carry ends on pause, low/unknown clearance or descent.
  The existing distance-dependent native relaxation is independent of
  the terrain horizon in Sprint; base native SSE and MSAA remain unchanged.
  This changes optional distant visual refinement, so collision and
  RF geometry must still be device-verified.

The `native-layer-isolation-v3` matrix retains the 15 v2 cases and adds
Sprint-only and Near-only with otherwise identical settings. It exports
`turnCarryFrames`, `nearQueryBatches`, `nearQueryCacheHits`,
`nearQuerySaturated`, `payloadCacheHits` and `payloadCacheMisses`.
Compare those counters and CPU/slice cost against v2 on the same
route, raster and thermal state. `layerSettingsVerified`,
`requestedIncompleteLayers`, `tunnelPreferenceVerified`,
`probeDisabledVerified` and `probeControlExercised` distinguish observed
settings from actual geometry/probe evidence. Strict production
qualification remains unchanged.

Run one Native isolation repetition per device before a separate Urban
performance qualification. Confirm the westbound recurrence remains
absent with obstacles enabled, compare Standard/Sprint/Near controls,
and validate that loading, collision and RF remain reliable. Build 191
is not itself a release qualification.


### Build 191 device evidence (2026-12-23)

The 34 measured Native isolation v3 cases (17 each on RTX 2070 and
Samsung Xclipse 920/S22) are archived in
`tool/benchmarks/reference/devices_build191_2026-12-23_summary.json`.
Compared with Build 190 at the same per-device route fingerprint and
raster, reference obstacle payload preparation CPU time fell from
756.0 to 269.1 ms on PC (-64.4%) and 934.5 to 437.2 ms on S22 (-53.2%).
PC reference had 45,233 payload cache hits and 63 misses (99.86%),
S22 35,541 hits and 105 misses (99.71%). All reference near queries
were reused (24/19 hits; no new query batches). These counters describe
preparation CPU work, not total frame time.

| Variant (180 km/h) | PC median FPS | PC gaps >100 ms | S22 median FPS | S22 gaps >100 ms |
| --- | ---: | ---: | ---: | ---: |
| Reference | 38.4 | 11 | 32.2 | 11 |
| Buildings only | 49.0 | 1 | 40.1 | 9 |
| Structures only | 72.3 | 2 | 56.5 | 6 |
| No native layers | 120.5 | 0 | 57.3 | 6 |
| Sprint | 48.0 | 5 | 23.0 | 44 |
| Near horizon | 41.3 | 2 | 26.4 | 54 |
| Near + Sprint | 49.5 | 2 | 29.0 | 28 |
| No layers, no obstacles | 139.3 | 0 | 77.7 | 3 |
| No layers, no infrastructure | 140.3 | 1 | 80.5 | 0 |
| No layers, no infrastructure, no probes | 141.2 | 0 | 112.7 | 0 |
| Repeat | 39.3 | 10 | 23.5 | 68 |

The PC reference had nine render-dominant long gaps and 1,305
median native building commands (1,796 total) in the scripted
speed-west window (three samples, not a compass heading).
The S22 no-native-layer run still had 105 depth probes costing 3.34 s
cumulatively and five of six long gaps were probe-dominant. Both
no-infrastructure controls already had zero recorded model probes;
their FPS difference cannot establish the effect of disabling probes.
The S22 began at moderate thermal status and later runs reached
severe-or-higher; comparing rates across the sequence is confounded.
Reference rendering is still unqualified, including incomplete global
vertical structure coverage. Do not treat diagnostic layer controls
as production or collision/RF qualification.

### Build 192 changes

- Optional Sprint now has a tile-local visual-only SSE relaxation on
  the pinned Cesium 1.145 render pass. It adds a continuous factor
  from 1 at 450 m to 3 at 1,800 m distance-to-tile. It applies only
  outside the protected current/predicted 300 m flight volume and the
  existing RF and benchmark geometry admission scope; unknown station,
  invalid bounds, unsupported engine, pause or descent keep the
  original calculation. No change to source geometry, CPU collision
  indexing, MSAA, configured base SSE or pick/most-detailed passes.
  Selection/residency may change, so device evidence is mandatory
  before trusting the optional policy for collision or RF coverage.
- When native layers are hidden, fully CPU-indexed generated obstacle
  meshes no longer trigger a rendered-depth fallback that would exclude
  those same meshes anyway. Exact entity coverage is cached only on
  successful model synchronization; adding or removing entries invalidates
  it. Unknown or partially indexed populations retain normal fallback.
- Native layer isolation v4 (20 cases) adds full and no-native
  limited-model-probe cases with identical infrastructure settings and
  a no-native-layer scripted no-probe case **with** infrastructure.
  Probe disablement remains diagnostic only. New fields
  `visualSseRelaxedCalls` (generation-verified delta),
  `nativeLayerWork.*.visualSse` (owner-lifetime counters) and
  `obstacleRenderedProbeCoverage` identify whether a policy was
  exercised. `requiresRenderedFallback` false does not imply
  native or global collision completeness.

For Build 192, start with a cooled device and one Native isolation
repetition. Compare standard/no-native/no-native-no-probe with the
same infrastructure; if fallback suppression was exercised, depth
reads should drop to zero only when no native models request probes.
Compare Sprint and Near+Sprint command counts, gaps >50/100 ms,
RF validity, collision and cache churn against the matching 191
cases. Verify the effect of limited probes separately. Repeat on a
cooled mobile device if thermal status rises; keep all layers and
production collision enabled in a separate release-qualification run.


### Build 192 device evidence (2026-12-23)

The 40 Native isolation v4 runs (20 each on S22 and RTX 2070 PC)
are archived in
`tool/benchmarks/reference/devices_build192_2026-12-23_summary.json`.
Both match their previous per-device route and raster. The PC was
actively streaming its desktop via RustDesk (user report); the exact
additional CPU/GPU/encoder load is not measured. FPS comparisons
are indicative, not a controlled renderer-only speedup. The S22
mostly ran at none/light or moderate temperature instead of the
severe thermal pressure in most Build 191 cases.

| Metric / case | Build 191 PC | Build 192 PC | Build 191 S22 | Build 192 S22 |
| --- | ---: | ---: | ---: | ---: |
| Reference FPS | 38.4 | 39.1 | 32.2 | 50.2 |
| Sprint FPS | 48.0 | 58.6 | 23.0 | 43.3 |
| Near + Sprint FPS | 49.5 | 68.5 | 29.0 | 43.2 |
| No native layers FPS | 120.5 | 123.5 | 57.3 | 93.2 |
| No native layers depth queries | 137 | 5 | 105 | 3 |
| No native layers depth query ms | 1102 | 35 | 3344 | 72 |
| No native layers gaps >100 ms | 0 | 0 | 6 | 0 |

Build 192's PC Sprint scripted speed-west median building command
count fell from 1,313 to 445; total scene commands from 1,607 to 690.
Near+Sprint fell from 819 to 445 building commands (1,034 to 646
total). These are three-sample owner/scene observations, not GPU
timing attribution. The PC Sprint post-reversal gaps above 50 ms
fell from 6 to 0; Near+Sprint had 2. SSE relaxation counters explicitly
confirm use of the optional policy. Reference remains render-heavy:
7 of 9 long gaps render-dominant, 1,353 median speed-west building
commands. The S22 reference still recorded 113 depth reads (3.09 s
cumulative) and 3 of 5 long gaps probe-dominant. Limited alone
reduced S22 attempts to 91, but cumulative cost was still 3.01 s;
this does not solve the readback bottleneck.

Both no-layer reference controls observed complete CPU obstacle
model coverage at the end and almost eliminated depth reads,
with the remaining 3/5 reads consistent with transient fallback.
The exact time-varying coverage requires per-sample evidence.
Full-scene model probe suppression was not measured in v4.
The diagnostic controls do not establish safe global collision
coverage. Requested structure coverage remains incomplete in
reference passes; RF validity is not uniformly 100% across S22
cases. No production release approval follows from these runs.

### Build 193 model-depth scope

- Existing opt-in Limited (Sparsam) mode retains its fast-flight
  pacing and adds a separate high-clearance spatial admission
  check at known AGL >=80 m and vertical speed >=-5 m/s.
  It may remain active during a slower high-clearance reversal.
  It does not activate in Standard, when paused, on descent,
  or with unknown clearance.
- At a deferred depth probe, check the current point against all
  renderable resident and selected bounds of visible official
  native buildings, structures and vegetation. Use a broad
  sphere and conservative padded oriented bounds where supported,
  with a 40 m margin (60 m vegetation because substituted tree
  visuals differ from original geometry). Missing/invalid bounds,
  custom sources, empty/overflowed residency, or the bounded
  CPU budget (8,192 candidates, periodic deadline 2.5 ms mobile /
  4 ms desktop) return unknown. Imported scenery, regional terrain
  and obstacles without committed CPU collision coverage retain
  original fallback. Terrain and other dedicated collision paths
  continue to run. No new negative collision or RF evidence is cached.
- A clear envelope skips only one rendered-depth request, not the
  directional native ray, authoritative CPU collision or RF. Retry
  after 100 ms, and release the scope cooldown immediately when the
  high-clearance policy ceases. Actual callback cadence depends on
  render scheduling. Scope describes currently known renderable
  content, not future/unloaded geometry. This is an optional,
  approximate optimization, not a qualification of collision accuracy.
- Native layer isolation v5 includes two more matched cases:
  full scene with GPU probes disabled (diagnostic-only; retains
  CPU collision, infrastructure and RF), and Near+Sprint+Limited.
  Export `depthScopeChecks`, `depthScopeSkipped`,
  `depthScopeOverlap`, `depthScopeUnknown`, `depthScopeMs` and
  `depthScopeReleases` to distinguish actual benefits from fallback.

For the next round, use comparable RustDesk state for PC reference
and repeat; ideally run without streaming once if practical.
Use cooled mobile devices. Compare full scene reference / Limited /
full no probes, and Near+Sprint / Near+Sprint+Limited. Verify if the
CPU scope costs less than the avoided GPU work; if most bounds are
unknown/overlapping the performance benefit is not established.
Re-run production collision and RF qualification independently
and include actual native contact, descent and low-altitude flights.

### Build 193 device evidence (S22 and Windows, 2026-12-24)

The new v5 S22 capture has 22 cases, identical Bern route hash and
306 x 627 buffer. The other upload is byte-identical to the already
archived Build 192 Windows recording (RustDesk active); it is not
new Build 193 evidence. The corrected Windows export arrived later,
and has been included below. No new S25 measurement is available.

| Case | Median FPS | Gaps >100 ms | Post-reversal gaps >50 ms | Depth attempts | Cumulative depth ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reference | 52.0 | 3 | 3 | 114 | 3095.5 |
| Limited | 40.6 | 6 | 28 | 55 | 1771 |
| Full, probes off | 38.8 | 11 | 16 | 0 | 0 |
| Near + Sprint | 47.5 | 8 | 13 | 110 | 3031 |
| Near + Sprint + Limited | 42.3 | 8 | 16 | 52 | 1605 |
| No native layers | 91.4 | 0 | 1 | 2 | 60 |
| No native layers or infrastructure visuals | 113.8 | 0 | 0 | 0 | 0 |
| Reference repeat | 41.0 | 12 | 18 | 107 | 3180 |

Limited defers 149 of 204 scope checks (47 overlaps, 8 unknown),
with 34.7 ms total scope CPU work. This saves 51.8% of depth reads
and 42.8% of cumulative synchronous depth time relative to the
reference, but does not demonstrate a median-FPS or hitch improvement.
Reference/repeat drift and changing thermal state preclude interpreting
the FPS difference as a controlled regression. Near+Sprint+Limited
also reduces depth calls (110 to 52).

Full-scene probes off still records 11 gaps >100 ms, all outside-scene
dominant and without a GPU model probe. Main-thread long-task time
is 1,869 ms / 21 tasks versus 726 ms / 11 tasks in the reference.
Building processing deferrals increase from 66 to 397, with
141 renderable tile loads vs 131. This supports investigating bursty
native streaming and asynchronous work; neither long-task time nor
request pressure alone proves decode/upload caused the freezes.
Incomplete structure-layer qualification remains a release blocker.

The corrected PC capture includes 22 v5 cases with the same PC
route and 2176 x 1170 raster as Build 192, not the mobile route hash.
RustDesk activity is confirmed for the earlier PC recording only;
its state in this corrected capture was not independently confirmed.

| PC case | Median FPS | Gaps >100 ms | Post-reversal gaps >50 ms | Depth attempts | Cumulative depth ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reference | 38.6 | 10 | 56 | 121 | 1092 |
| Limited | 40.8 | 4 | 49 | 59 | 508 |
| Full, probes off | 39.3 | 7 | 52 | 0 | 0 |
| Sprint | 57.2 | 3 | 0 | 129 | 1043 |
| Near + Sprint | 68.0 | 1 | 0 | 127 | 925 |
| Near + Sprint + Limited | 69.5 | 0 | 0 | 67 | 456 |
| No native layers | 124.7 | 0 | 0 | 3 | 19 |
| Reference repeat | 37.3 | 4 | 64 | 120 | 1054 |

The PC combined control has **zero gaps >100 ms over the measured
pass and zero gaps >50 ms after reversal**, with a post-reversal
maximum of 36.4 ms. This is promising for desktop Sprint, not proof
of qualification: standard/full-no-probes still stutter, and the
requested structures are incomplete. In the full-no-probes run,
all seven gaps >100 ms are render-dominant, unlike S22's
outside-scene-dominant residual. The PC Limited case reduces depth
attempts by 51.2% and cumulative depth time by 53.5% vs reference,
with 204.9 ms scope work. In the combined control, adding Limited
reduces attempts from 127 to 67 and depth time from 925 to 456 ms,
with 218.4 ms scope work. The next benchmark should verify that the
new request pacing does not regress the already promising PC
combined control; the mobile asynchronous-streaming hypothesis
remains separate from the desktop render bottleneck.

### Build 194 optional distant native request admission

- Reuse the qualified Sprint visual SSE scope: high clearance
  (>=100 m to engage, 90 m hysteresis), no steep descent, active
  flight, known official native building/structure bounds, distance
  >450 m, outside the padded current/predicted flight and RF geometry
  envelopes. No other flight mode or source is intentionally changed.
- For recognized single binary content in Cesium 1.145's render
  pass, cap concurrent admitted distant-content requests per layer:
  buildings 2 mobile / 4 desktop, structures 1 mobile / 2 desktop.
  Unknown scope, near/RF geometry, headers, other render passes,
  multiple content, and unowned sources bypass the new limiter.
  Native scheduler backpressure and corrected mesh admission still
  apply independently. Slots are released on promise settlement,
  scheduler decline or synchronous failure; pending requests are
  not cancelled on mode transitions. This limits fetch/factory
  concurrency, not the whole later Cesium processing or GPU queue.
- Observe `distantRequests` (active/peak and lifetime admitted,
  deferred wait episodes, settled, schedulerDeferred). Per-run
  same-generation deltas report only monotonic counters; never
  subtract peak occupancy or compare a replaced tileset instance.
  A nonzero deferred count establishes that pacing was applied;
  it does not establish improved performance or complete residency.
- Retain the latest 16 browser Long Task intervals in
  `mainThreadLongTasks.recent`: sequence, relative start and
  duration, using the same recording time origin as frame hitches.
  The bounded events aid temporal correlation; they do not
  identify task function, native decoder or GPU workload.
- v6 adds `native-sprint-no-probes-180`: compare reference,
  Sprint, full probes off, Sprint probes off and reference repeat
  with the same route, RF and infrastructure. GPU-off remains
  diagnostic only. Check building and structure admission counters,
  post-reversal hitch counts, layer readiness and RF validity.
  On mobile, compare cooled devices and repeat in reverse order.
  Run dedicated standard collision and RF qualification before
  releasing; do not make optional Sprint the default on these data.

### Build 194 device evidence (Windows + S22, 2026-12-24)

Both v6 recordings contain 23 cases. Each route hash and raster
match its own Build 193 capture. The user reports that disconnecting
RustDesk currently aborts the Windows benchmark via focus loss; retain
that streaming test condition until a genuinely visible disconnected
run is possible. There is no controlled RustDesk-off baseline.

| Case | PC median FPS | PC gaps >100 ms | S22 median FPS | S22 gaps >100 ms |
| --- | ---: | ---: | ---: | ---: |
| Reference | 38.6 | 7 | 50.4 | 3 |
| Limited | 39.5 | 6 | 38.1 | 3 |
| Full, GPU probes off | 37.9 | 3 | 55.4 | 4 |
| Sprint | 57.7 | 1 | 42.7 | 15 |
| Sprint, GPU probes off | 59.0 | 2 | 47.0 | 8 |
| Near + Sprint | 67.4 | 1 | 42.3 | 3 |
| Near + Sprint + Limited | 68.4 | 0 | 47.9 | 8 |
| No native layers | 123.9 | 1 | 94.9 | 0 |
| Reference repeat | 37.1 | 10 | 29.5 | 24 |

PC Near+Sprint+Limited again has zero >50 ms post-reversal gaps.
The optional distant request limiter actually deferred work (PC
combined: buildings 8 admitted / 9 deferred; structures 113 / 18;
S22 combined: buildings 82 / 15). These are wait episodes, not
missing tiles. PC throughput remained close to Build 193. S22
Sprint still did not solve the residual; thermal and case-order drift
are substantial (reference 50.4 vs repeat 29.5 FPS). The new
Sprint probe-off case has eight >100 ms gaps on S22, all
outside-scene-dominant. In the full probe-off case all four
observed >100 ms gaps overlap browser Long Tasks by approximately
77–109 ms. Temporal overlap does not identify a function or prove
that a particular worker caused a main-thread stall.

Native building CPU collision workers also consume substantial
compute time on the S22 while competing for mobile resources.
First-to-last sampled (not whole-pass) same-generation worker
compute deltas are 42 jobs / 6.23 s in reference, 48 / 7.87 s in
full probe-off, 46 / 7.83 s in Sprint probe-off and 48 / 8.52 s in
the combined control. Worker compute is not the measured main-thread
long-task time. Reducing total collision-worker CPU work is a
separate testable intervention without changing collision coverage.

### Build 195 benchmark continuity and BVH acceleration

Native Windows permits Flutter's inactive state while the WebView
remains visible. The view tracks focus-only cycles independently of
real hidden/paused/detached transitions; a ready owned benchmark does
not receive the destructive renderer hello on focus-only regain.
A real suspension or lost renderer keeps normal recovery. Mobile,
web and normal interactive navigation policies remain unchanged.

A profiler visibility listener records sticky hidden transitions
including a hide/show between sampled snapshots. An actual hidden
renderer (or missing evidence while Windows is inactive) invalidates
the current measurement and cancels. Offline fixed renderer workload
also verifies visibility across its complete run. The exported
`lifecycle` includes policy, initial/last state, inactive transition
count, a bounded 32-event timeline, visibility observations and
cancellation reason; run start/end times use the same timeline.
A visible unfocused window is not a guarantee of render throughput:
RustDesk disconnect, lock or occlusion may still hide or throttle
WebView2, in which case do not compare a suspended pass with a
visible one. Windows integration must be tested on-device.

Native CPU BVH builder now selects an exact median using deterministic
partitioning, original triangle-ID tie-breaks and a bounded-work
fallback to sort. Small nodes use full sort so leaf triangle ordering
and FPC1 bytes remain identical to the recursive full-sort version.
There is no geometry decimation, distance-based collision removal,
or change to RF/classification thresholds. Nine synthetic byte-hash
fixtures cover ties, threshold edges, sorted input and a segmented
210,001-triangle tree. All eight real native fixture collision hashes
also match Build 194. A local Node microbenchmark (five alternating
timed runs after warmup, medians, synthetic geometry, same host)
measured 345.0 -> 172.4 ms for 42,028 random triangles, 119.1 ->
60.3 ms for the tied distribution, and 507.6 -> 238.1 ms for
100,000 ordered triangles. These measure builder work only, not
mobile FPS, RF latency or whole worker speed.

Export monotonic same-generation `streamingDelta.*.nativeCpuWork`
worker sample counts and total extract/BVH/validation time, including
the existing total compute and decode counters. The v6 matrix remains
at 23 cases for matched comparisons. First test on Windows while
RustDesk is still connected, then disconnect with FPVManager visible
and the desktop unlocked. Reconnect and verify that the same run
continues; if the export shows hidden cancellation, retain a
RustDesk-active comparison rather than forcing misleading results.
On S22/S25, start cool; compare worker BVH time per completed job,
long tasks, post-reversal gaps and readiness. Production collision,
layer and RF qualification remains open.

### Build 196 – exact mobile CPU reload reuse

The Build 195 Windows export completed all 23 v6 runs after one
inactive/resumed transition; the user confirmed no active RustDesk
connection. This verifies the practical focus fix, not an isolated
RustDesk performance comparison. The Windows Near+Sprint+Limited
case had 68.5 median FPS, zero gaps over 100 ms and zero gaps over
50 ms after reversal. S22 full/no-probe cases still showed long
tasks; the same-generation native building CPU worker spent roughly
5–6.7 seconds per full measured building-heavy run. These are worker
totals, not equivalent main-thread stall durations.

The mobile building registry can retain an owner-local, LRU-bounded
validated CPU mesh with exact compressed source proof (max 256 KiB)
after unloading. Reuse requires the exact URL, serialized CPU source
metadata, input byte equality and valid new transform. Fresh commit
and native tile load remain mandatory, and active geometry is charged
to its original admission budget. No active work is cancelled for cache
admission; no simplified mesh, missing collision clearance or RF
result is invented. Cache is discarded when the owner is disposed.
Profile allowances depend on reported memory: Compatibility or known
under 3 GiB: disabled, Performance: 4–8 MiB, Balanced/Quality: 12 MiB
unknown, 16 MiB below 8 GiB, 32/40 MiB at 8 GiB or above. Maximum
64 entries; larger source proofs fall back to normal worker capture.
Additional memory use is explicitly bounded, not assumed free.

Check `nativeCpu.reloadCacheHits`, `reloadCacheRejected`,
`reloadCacheRetained`, `reloadCacheBytes` and worker compute time.
The `streamingDelta.*.nativeCpuWork` counters are generation-gated.
The mobile official native building/structure reload history holds
up to 1,024 identities; older mobile zero-reload counts were not
instrumented. If exact hits are rare or thermal/memory pressure
increases, disable or reduce the cache rather than weaken collision
evidence. Compare the same 23-case v6 study without remote desktop
streaming on Windows and from a cool start on both Android devices.

Isolation evidence now separates inactive-layer partial reasons from
requested-layer partial reasons. A disabled globally quarantined
structure layer does not invalidate a no-structures diagnostic, but
a requested incomplete layer or missing/mismatched visibility still
does. Diagnostic runs do not establish production qualification;
the global structure vertical quarantine remains open.

### Build 197 – adaptive mobile building render residency

Build 196 confirms exact CPU reuse during repeated native building
loading. In 14 matched S22 v6 cases with same-generation counters,
478 exact cache hits accompany a decrease from 673 to 168 worker
jobs and 87.0 to 22.3 seconds total worker compute. These are matched
cross-build observations, not controlled A/B timings; temperatures
and cache histories varied. The reference case still reloaded 117
of 117 building tiles, and the final repeat reloaded 138 of 138.
Median building memory in the reference was approximately 31.5 MiB
against a 32 MiB nominal Cesium budget, with repeated actual
renderable unloads; the new visual residency policy targets this
specific churn. PC full/no-probe had five >100 ms gaps with
render-dominant attribution; both Near+Sprint controls with normal
and Limited probes had zero. Standard full-scene hitches remain.

For the official mobile building tileset, retain the original
profile/navigation cache at startup. Sample once per second and
grow by 1.5x (rounded MiB) only after two pressure windows with
occupancy >=85%, at least 1.5 reloads/s and at least one renderable
unload/s. Decay the pressure on quiet intervals, ignore long sample
gaps, and do not shrink and regrow on a turn. Above the base,
maximum visual cache allowances (MiB) are:

| Navigator-reported memory | Performance | Balanced | Quality |
| --- | ---: | ---: | ---: |
| 3 to <4 GiB | 32 | 48 | 64 |
| 4 to <8 GiB or unknown | 40 | 64 | 80 |
| >=8 GiB | 48 | 96 | 128 |

Compatibility, legacy scene rendering and known memory <3 GiB
disable growth. A native Flutter memory-pressure notification
restores the original visual budget and disables the optional
CPU reload memo and visual growth for the current renderer
lifetime. No active tileset is recreated, no collision job is
cancelled, and no requested SSE or overflow setting is changed.
Cesium's nominal visual cache is not a hard process or GPU memory
cap: selected content can exceed it. Check Android PSS, available
memory, thermal status and actual estimated tile bytes. This policy
does not apply to desktop or custom/regional building providers.

Native layer isolation v7 appends two cases to the original 23:
`native-buildings-fixed-cache-180` and
`native-buildings-adaptive-cache-180`. Both use only native
buildings (same RF, infrastructure, probes and speed), each begins
with a new building tileset generation and the normal warmup; in
repetitions with reversed order the two controls reverse as well.
The CPU memo remains enabled in both unless memory pressure or
profile policy disables it. The comparison is not applicable on
desktop or an ineligible renderer. Compare
`mobileBuildingCacheStart/End`, `mobileBuildingCacheVerified`,
`mobileBuildingCacheApplicable`, `streamingDelta.buildings`
reloads/unloads/growths, raw estimated cache bytes, frame gaps and
thermal/memory evidence. Growth may occur during warmup; the
absolute start/end cache allowance matters in addition to deltas.
The usual v6 cases preserve their ordinary warm-cache policy.
Neither an inapplicable control nor a diagnostic completion
establishes production release qualification.

### Build 198 – recover after transient native memory pressure

The Build 197 S22 export showed the visual cache held at 32 MiB,
exact CPU reload memo allowance zero, zero cache hits and no visual
cache growth throughout all 25 cases (385 raw samples). In the
same 14 building-heavy cases used for the Build 196 comparison,
worker jobs rose from 168 to 667 and worker compute from 22.3 to
83.6 seconds. These are matched case observations, not controlled
A/B timings. The new fixed/adaptive controls explicitly reported `applicable:false` and
`memoryPressure:true` at both endpoints. They therefore do not
provide an A/B measurement of the Build 197 visual residency policy.
Android's sampled system-low-memory flag was false and sampled
available memory stayed above roughly 1.55 GiB, with about 2 GiB
in the first case. These samples do not establish that the earlier
pressure notification was false. Build 197's lifetime-long
disablement was too conservative for a transient episode.

Build 198 retains immediate fallback to the original visual cache
budget and drops only optional CPU reload storage on pressure. On
Android, a foreground view polls a lightweight ActivityManager
MemoryInfo snapshot every 15 seconds only while that episode is
active. Recovery requires:

- the current renderer pressure epoch, no subsequent pressure event;
- three valid good snapshots spaced at least 10 seconds apart and
  no gap exceeding 25 seconds;
- at least 45 seconds since the most recent pressure notice;
- lowMemory == false and available memory at least the largest of
  1.5 GiB, 18% of total physical memory and 2.5x the OS threshold.

Missing, low or invalid headroom resets the streak; lengthy gaps,
background intervals and replacement renderers cannot use old
observations to qualify recovery. After recovery, the optional memo
can again fill within the existing profile budget, while the
visual allowance increases only after measured churn. No synthetic
recovery, mandatory tile reload, collision simplification or lower
requested SSE. The recovery poll stops after a successful response.
On iOS the conservative pressure policy remains until a qualified
native headroom source is implemented.

Compare the unchanged 25-case v7 matrix. Inspect
`mobileBuildingCache.memoryPressureEpoch`, `memoryRecoveries`,
`memoryRecoverySamples`, `memoryRecoveryState`, available/required
headroom MiB, CPU reload-cache allowance and hits,
visual cache bytes, reloads/unloads, frame gaps and thermals.
Explicit fixed/adaptive controls export
`mobileBuildingCacheComparisonReady` and an ineligibility reason
where pressure or a memory transition invalidates the comparison.
A disabled policy does not constitute a clean benchmark of the
adaptive cache. A sample may recover during an ordinary flight;
the start/end observations help identify this. Production
qualification remains open.


### Build 199 — stable mobile Sprint and observed-resident render controls

Build 198 reference: `tool/benchmarks/reference/devices_build198_2026-12-25_summary.json`
contains exact export hashes and summarized evidence for 25 Android and 25 Windows cases.
Android's repeated route still measured ten gaps over 100 ms despite no building
tile loads or building worker jobs. Windows measured nine such gaps with zero
building reloads/worker jobs but ten building tile loads. This does not prove a
GPU bottleneck. Compare the native command/selection work and scene preparation,
probe timing, and animation cadence before choosing a production policy.

The optional mobile Sprint policy keeps the ordinary visual building/structure
SSE (including existing adaptive pressure handling) and ordinary terrain SSE
instead of the desktop distance ramp and forced SSE 5. Native process slices
are 3/2.5/1.5 ms (buildings/structures/vegetation); terrain uses a 1.25 ms Sprint
slice with up to eight loading descendants. The protected far-native-request
admission envelope is unchanged. Desktop uses the previous Sprint policy.
Verify `flightBudget.sprintStrategy`, `nativeLayerWork.*.nativeSprintStrategy`,
`nativeProcessBudgetMs` and `nativeDistantRequestPacing`. GPU job admission,
collision mesh fidelity, RF scope, exact CPU reload cache, memory-pressure
recovery and user-selected graphics settings are not relaxed.

`nativeRenderWork` records bounded per-phase aggregates of selected native tiles,
commands and triangles: sample count, peak, changed frames and positive count
deltas. Long gaps are associated with the *preceding* frame's observed change
only when an adjacent comparison was valid. A constant count does not prove
constant visibility or GPU load; it does not detect replacement of tiles with
the same count. The measurement does not enumerate tiles or issue GPU readbacks.
The mobile Limited probe path gives an independent depth follow-up priority
after a costly directional miss; inspect `probeCounters.mobileDepthPriority`
with `splitDepthReads`, ray/depth timings and contact regressions.

Native layer isolation v8 appends two cases to the original 25:
`native-resident-buildings-180` and `native-resident-buildings-no-probes-180`.
Both use the same scripted course, enabled CPU/model collision, buildings only,
RF off and no tunnel or obstacle visuals, and two full discovery laps before
measurement. The no-probes variant suppresses rendered GPU collision probes only
during that scripted diagnostic; CPU collision remains enabled. No forced tile
pinning, network shutdown or artificial residency is used. If the scene cannot
be kept resident at its selected limits, the test reports that fact rather than
pretending residency. It is not a complete terrain/imagery residency guarantee.

Check `residentRenderEvidence` for the verified unchanged native counter generation,
zero loads/unloads/failures and worker compute, stable pressure epoch, visible
ready endpoints, positive selected-tile evidence and quiet observed terrain
progress. The pair summary also requires matching measured speed plans and
successful completed scenarios. Missing counters invalidate the residency claim.
For mobile thermal comparison require both measured preflights to reach two
spaced light observations, both measured intervals to remain none-or-light, and
no observed power saver/noninteractive state. Desktop thermal data can be
unavailable; do not treat that as a verified thermally matched comparison.

These extra controls are diagnostic-only and increase runtime. Use the same
route/settings on both devices, avoid remote streaming if practical, and record
the actual remote-session, power and thermal conditions. Production native
vertical coverage and full-scene frame pacing remain release gates.


### Build 200 — measured cache pressure, readbacks and RF-off controls

The two Build 199 Bern Altstadt v8 exports contain 27 runs each (432 Windows
and 404 Android measured samples). Both have the same route hash as the prior
run on the respective platform. See
`tool/benchmarks/reference/devices_build199_2026-12-26_summary.json` for hashes,
original statuses, phase totals, probe and worker counters and local scope.
Neither the phone model nor remote streaming state is identified by the exports.

* Windows recorded 74 intervals above 100 ms across the entire matrix. Terrain
  was pending in 51, and the previous render occupied more than half of 49.
  These categories overlap. In the repeated case, 410 structure reloads included
  108 rapid reloads. The 96 MiB base was saturated while buildings consumed
  504 of 576 MiB, preventing both borrowing and the former first-reserve test.
  The first 64 MiB reserve now also admits that capped case after three qualifying
  windows. The second still needs at least 90% building pressure. Validate using
  `rapidReserveMiB`, `tileRapidReloads`, `tileReloads` and total memory.
* A desktop reporting at least 8 GiB can retain up to 128 extra terrain tiles
  after each two accumulated seconds of pending loads at >=30 m/s, >=100 m AGL
  and vertical speed >=-5 m/s, up to 768, for Balanced and Quality. No forced
  loads. Gaps over 250 ms do not count. Regional DGM5 keeps its own policy.
  Inspect `flightBudget.terrainReserveGrowths` and `tileCacheSize`. The higher
  limits can increase resident memory. The original size is restored on exit.
* Android recorded 129 intervals above 100 ms. 127 spent over half their time
  outside the measured render/preparation callbacks. GPU probes accounted for
  over half of 42 intervals. No terrain backlog was recorded at these gap
  observations. The repeated case had 23 long intervals and zero native layer
  loads. Causes can overlap and the remaining time includes scheduling and
  uninstrumented work. Eight cases reached severe or higher thermal status.
* After a depth read taking >=12 ms, Standard can skip a subsequent depth read
  only at >=100 m AGL, vertical speed >=-5 m/s, and a clear current native
  scope. Recheck after 100 ms. Incomplete geometry, ambiguous bounds and
  unsupported providers retain the normal depth fallback. Watch
  `costlyDepthScopeChecks`, `costlyDepthScopeSkipped`, `pickMs`, `pickAttempts`
  and positive contacts. No changes to RF, CPU collision or normal visual LOD.
* Several Android tunnel-on passes recorded zero admissions and repeated cover
  rejections. Compare `tunnelEvidence`, `geometryFailures.cover`,
  `terrainBatchRequests`, `terrainBatchHits`, and `terrainPointsReused`.
  Only exact complete ordered provider queries for automatic fitting are eligible.
  Manual imports, provider transitions, custom/regional terrain, failed queries,
  bridge checks, and geometry decisions cannot supply a cached fit.
* The Build 199 resident controls disabled RF as requested but the course gate
  required a publication. Build 200 validates motion and actual RF inactivity
  separately for these two cases. Both Android controls showed quiet native and
  terrain counters but severe heat. Windows still had 21 and 12 building loads
  and nonzero terrain progress. Retain the original evidence and rerun v8.
  The no-layer/no-infrastructure/no-probe case can have no model source to
  suppress. This is labeled separately and cannot prove suppression.
* All 433 retained observations with structures requested had zero local mesh
  candidates. `structureCameraScopeSamples` distinguishes this from a resident
  candidate, missing evidence and unresolved candidates. National quarantine,
  failed coverage and incomplete infrastructure still block full qualification.

For comparison use the unchanged 27-case v8 matrix, same route, raster and
profile per device. Check both case-level status and thermal readings.
Release qualification still requires the separate reference suites described
by `tool/quality/check_benchmark_qualification.py`.
