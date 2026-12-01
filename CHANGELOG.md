# Changelog

## [0.20.67] - unreleased

### Thermal-adaptive performance benchmarks

- Introduce a dedicated thermal-adaptive flight benchmark.
- Compare fixed rendering with adaptive 30, 60, 90
  and 120 FPS targets.
- Reuse continuous 3 km geographic RF scenarios.
- Enable automatic thermal preflight and cooldown.
- Record time to moderate and severe thermal status.
- Record adaptive quality levels and imagery activity.
- Export geographic plan and dynamics equivalence.
- Preserve physical collision and RF continuity validation.

## [0.20.66] - unreleased

### Progressive long-range RF profile refinement

- Introduce tighter preferred terrain sampling gaps.
- Fuse additional detailed samples into initial profiles.
- Refine critical terrain and Fresnel intervals.
- Preserve existing per-tier sampling budgets.
- Avoid refinement of obsolete flight rays.
- Export detailed profile resolution diagnostics.
- Preserve RF coverage qualification and freshness limits.

## [0.20.65] - unreleased

### Predictive RF terrain prefetching

- Predict short-term terrain tile requirements from
  recent aircraft positions.
- Prefetch highest-available decoded terrain tiles.
- Require measured rendering and cache headroom.
- Bound speculative requests and memory consumption.
- Prioritize authoritative live RF sampling.
- Cancel speculative work on relevant state changes.
- Export terrain prefetch efficiency diagnostics.
- Never use predicted positions as authoritative RF inputs.

## [0.20.64] - unreleased

### Live RF processing prioritization

- Measure end-to-end RF observation turnaround.
- Include renderer pose capture timestamps.
- Reject expired captured flight positions.
- Increase moving-aircraft telemetry cadence.
- Extend latency-aware scheduling to long-range profiles.
- Protect urgent RF publication turnaround.
- Apply cooperative scheduling to cached visual swaps.
- Preserve collision processing and RF freshness limits.

## [0.20.63] - unreleased

### Continuous long-range live RF terrain reuse

- Remove the 7 km switch from decoded terrain tiles
  to native bulk sampling.
- Preserve highest-available terrain tile reuse
  throughout supported RF distances.
- Expand the bounded decoded terrain tile working set
  to 256 entries.
- Introduce an estimated 48 MiB resident cache budget.
- Preserve dedicated ground station tile retention.
- Restrict native fallback to missing or changed
  terrain groups in bounded batches.
- Recheck terrain availability after fallback.
- Reject incomplete or unstable terrain profiles.
- Export detailed live RF terrain cache diagnostics.
- Preserve RF sampling precision, freshness limits,
  link estimation and flight physics.

## [0.20.62] - unreleased

### Fixed Quality imagery and thermal settings clarification

- Enable earlier high-resolution satellite imagery
  unconditionally in fixed Quality mode.
- Retain performance and thermal headroom gating
  for adaptive imagery refinement.
- Preserve imagery refinement in paused Quality flights.
- Apply fixed Quality refinement to benchmarks.
- Require measured headroom when switching from
  fixed Quality to adaptive rendering.
- Clarify automatic Android thermal adaptation
  in graphics settings.

## [0.20.61] - unreleased

### Adaptive satellite imagery refinement

- Introduce performance-aware satellite imagery LOD refinement.
- Request higher-resolution imagery earlier in Quality mode.
- Enable additional imagery refinement at the highest adaptive
  quality tier.
- Preserve provider-specific maximum imagery resolution.
- Introduce frame-time-based promotion and degradation hysteresis.
- Disable additional refinement under adaptive thermal pressure.
- Allow bounded refinement of already loaded imagery.
- Retain resident high-resolution imagery during degradation.
- Export imagery refinement and requested LOD diagnostics.
- Preserve terrain geometry, collision accuracy, RF sampling
  and flight physics.
- Add regression tests using the pinned Cesium runtime.

## [0.20.60] - unreleased

### Distance-resolved RF continuity validation

- Require complete simulated-time RF availability accounting.
- Introduce minimum RF availability and maximum interruption
  thresholds for continuous flight benchmarks.
- Validate wall-time RF publication intervals.
- Introduce distance-resolved continuity diagnostics.
- Record per-distance validity, observation age and invalid
  observation streaks.
- Report limited terrain profile publications separately.
- Require target arrival without unintended collisions.

## [0.20.59] - unreleased

### Resource-quiescent thermal cooldown

- Suspend the Cesium render loop during thermal preflight.
- Suspend adaptive rendering cadence observations.
- Pause unnecessary bridge and live RF requests.
- Suppress obstacle viewport requests during cooldown.
- Preserve resident scene geometry and scenario caches.
- Restore rendering and sampling during benchmark cleanup.
- Preserve bounded cooldown and timeout diagnostics.

## [0.20.58] - unreleased

### Authoritative failsafe activation evidence

- Capture the actual RF observation used for failsafe activation.
- Record activation quality, observation age and loss duration.
- Separate geometric obstruction from modeled RF attenuation.
- Recognize qualified Fresnel-related control-link loss.
- Correlate activation with accepted geographic RF publications.
- Export unmatched activation attempts for further diagnosis.
- Preserve independent Hold and GPS Rescue validation.

## [0.20.57] - unreleased

### Portable geographic RF scenario packages

- Introduce local RF scenario candidate export and import.
- Include geographic endpoints and planning configuration keys.
- Prioritize compatible imported candidates.
- Revalidate imported scenarios against local terrain data.
- Report candidate compatibility and geographic reproduction.
- Exclude provider terrain tiles and raw elevation profiles
  from portable packages.

## [0.20.56] - unreleased

### RF candidate sampling and event duration planning

- Introduce nested terrain profile refinement.
- Reuse previously sampled candidate terrain coordinates.
- Introduce separate RF distance and event planning budgets.
- Adjust long-range candidate altitude limits.
- Remove unnecessary recovery flight duration from Hold
  and GPS Rescue activation planning.
- Preserve detailed production RF sampling.


## [0.20.55] - unreleased

### Terrain-following long-range flight corridors

- Introduce terrain-dependent altitude envelopes.
- Bound planned climb and descent gradients.
- Introduce forward-looking altitude guidance.
- Reduce horizontal speed when altitude tracking requires it.
- Preserve fixed geographic ground stations.
- Preserve physical simulation and collision detection.
- Add continuous 10 km terrain-following regression coverage.

## [0.20.54] - unreleased

### Thermal-aware adaptive rendering

- Integrate Android thermal status into adaptive rendering.
- Introduce thermal frame-rate limits and quality pressure levels.
- Introduce hysteresis for thermal recovery.
- Preserve user-configured rendering limits.
- Record thermal rendering decisions and resource diagnostics.
- Preserve physics, RF sampling and collision accuracy.
- Retain existing behavior when adaptive rendering is disabled.

## [0.20.53] - unreleased

### Continuous long-range RF flight benchmarks

- Introduce continuous geographic RF flight scenarios.
- Support physical flights over distances from 1 to 10 km.
- Preserve a fixed geographic ground station throughout each flight.
- Validate terrain clearance along planned flight corridors.
- Record RF availability, publication gaps and observation age.
- Record simulated and wall-time analysis interruptions.
- Export distance-specific RF checkpoints.
- Separate continuous-flight measurements from RF event benchmarks.

## [0.20.52] - unreleased

### Event-driven RF and failsafe benchmark validation

- Capture RF evidence directly from accepted live publications.
- Correlate geographic obstruction with failsafe state transitions.
- Recognize valid failsafe activation during descent.
- Reject stale and geographically incompatible RF observations.
- Export RF activation evidence and simulated activation latency.
- Introduce early completion for validated RF event benchmarks.
- Preserve independent controlled failsafe regression scenarios.

## [0.20.51] - unreleased

### Reusable geographic RF scenario plans

- Introduce bounded session-local geographic scenario caching.
- Reuse compatible plans across warmup and measured flights.
- Reuse validated plans across benchmark repetitions.
- Include terrain source and effective configuration in cache keys.
- Revalidate representative terrain elevations before reuse.
- Invalidate incompatible or outdated scenario plans.
- Include geographic plan equivalence in benchmark comparisons.

## [0.20.50] - unreleased

### Hierarchical geographic RF candidate planning

- Introduce coarse geographic terrain candidate screening.
- Rank candidates before detailed terrain profile evaluation.
- Separate preliminary and detailed planning budgets.
- Extend alternative aircraft spawn regions.
- Extend geographic RF benchmark matrices to 20 and 50 km.
- Preserve detailed terrain and RF scenario qualification.
- Export hierarchical planning and candidate diagnostics.

## [0.20.49] - unreleased

### Thermal and device power-aware benchmark execution

- Keep the Android display active during benchmark execution.
- Restore the owned screen flag on completion, cancellation,
  activity pause and destruction.
- Record interactive state, power-save mode and display state.
- Record accessible brightness settings and display refresh rate.
- Introduce optional bounded thermal cooldown periods.
- Separate warmup and measured-flight thermal conditions.
- Classify thermally affected benchmark measurements.
- Exclude mismatched device conditions from automatic timing
  regression classification.

## [0.20.48] - unreleased

### RF-aware failsafe scenario qualification

- Evaluate geographic candidates against configured RF profiles.
- Consider expected terrain attenuation and control-link quality.
- Qualify candidates against configured loss and recovery thresholds.
- Introduce distance-dependent RF observation dwell periods.
- Preserve mandatory live RF and failsafe evidence.
- Reject insufficiently qualified geographic scenarios.

## [0.20.47] - unreleased

### Long-range terrain sampling and benchmark failure recovery

- Introduce bounded terrain query batches and per-plan height reuse.
- Introduce cancellation-aware terrain sampling timeouts.
- Export sanitized candidate rejection and failure categories.
- Skip unavailable geographic scenarios without terminating the matrix.
- Continue after recoverable individual RF scenario failures.
- Preserve live RF sampling precision.
- Bound raw diagnostic recording for extended flight durations.

## [0.20.46] - unreleased

### Robust terrain-aware long-range RF scenario planning

- Introduce extended geographic candidate searches.
- Independently validate station and aircraft terrain elevations.
- Support alternative aircraft spawn locations.
- Introduce horizontal and vertical geographic RF transitions.
- Start remote scenarios at terrain-validated clear altitudes.
- Harmonize geographic benchmark distance calculations.
- Introduce adaptive scenario durations.
- Export geographic plans and planning diagnostics.
- Preserve the existing Acro benchmark matrix.

## [0.20.45] - unreleased

### Benchmark coverage equivalence and regression reports

- Introduce local comparison of multiple benchmark exports.
- Validate dynamics, rendering conditions and measurement equivalence.
- Compare canonical obstacle identities and geometry fingerprints.
- Compare computed and published bridge support geometry.
- Separate functional regressions from performance regression candidates.
- Preserve independent collision-event and sustained-flight metrics.
- Introduce benchmark comparison UI and command-line tooling.

## [0.20.44] - unreleased

### Thermal and device resource diagnostics

- Introduce Android thermal status monitoring.
- Record process memory and available system memory.
- Record accessible CPU and GPU frequencies.
- Record active display refresh rate.
- Collect resource diagnostics using bounded background sampling.
- Preserve unavailable measurements as null.
- Separate warmup and measured-flight resource diagnostics.

## [0.20.43] - unreleased

### Multi-distance geographic RF and failsafe benchmarks

- Introduce independent geographic RF distance matrices.
- Support simulated station distances from 100 m to 10 km.
- Select candidate ground stations using terrain profiles.
- Validate live RF evidence against the requested station distance.
- Introduce geographic Failsafe Hold and GPS Rescue activation tests.
- Preserve independent controlled RF regression scenarios.
- Reject missing or insufficient geographic evidence.
- Retain the existing eight-case Acro benchmark matrix.

## [0.20.42] - unreleased

### Spatially scoped bridge residency and query reuse

- Scope bridge residency observations to relevant tile bounds.
- Introduce bounded reuse of confirmed native ray observations.
- Reduce redundant deck queries within discovery batches.
- Preserve independent bridge height validation.
- Export computed and published bridge support geometry.

## [0.20.41] - unreleased

### Spatially scoped native collision invalidation

- Restrict collision observation invalidation to relevant tiles.
- Preserve existing collision freshness and contact consumption rules.
- Retain conservative fallback for unavailable tile bounds.
- Track source, exclusion and residency invalidation reasons.
- Preserve physical collision geometry and accuracy.


## [0.20.40] - unreleased

### Stable collision target identity

- Separate immutable mesh identity from world transformations.
- Introduce bounded translation tolerance for target verification.
- Export actual collision contact identities and signatures.
- Reject ambiguous targeted collision contacts.
- Preserve existing physical collision tolerances.
- Add terrain refinement identity regression coverage.

## [0.20.39] - unreleased

### Native bridge discovery and deck query optimization

- Track native tileset residency using tile and content identities.
- Detect content replacements even when ready-tile counts remain unchanged.
- Scope unavailable observations and discovery backoff to source residency.
- Reuse identical successful native ray queries within discovery batches.
- Reduce redundant deck probes under compatible source conditions.
- Preserve independent bridge height validation.
- Extend bridge query and residency diagnostics.

## [0.20.38] - unreleased

### Spatially and temporally coherent native collision queries

- Introduce residency-aware native collision probe reuse.
- Reuse exact stationary observations within existing freshness limits.
- Invalidate observations when source content or exclusions change.
- Preserve adaptive query scheduling and contact consumption rules.
- Preserve existing physical collision meshes and collision tolerances.
- Export coherent probe reuse and residency invalidation counters.

## [0.20.37] - unreleased

### Dynamics fingerprints and configuration equivalence

- Introduce an explicit dynamics configuration projection.
- Separate physical simulation settings from visual presentation.
- Canonicalize nested configuration keys before hashing.
- Include effective RF, wind and collision configuration.
- Export versioned dynamics configurations and SHA-256 fingerprints.
- Add regression coverage for configuration equivalence.

## [0.20.36] - unreleased

### Collision event benchmark measurements

- Separate collision event benchmarks from sustained-flight measurements.
- Stop fixed-step benchmark execution at the first collision event.
- Prevent post-collision ground residence from contaminating flight metrics.
- Export terminal steps, terminal reasons and collision event statistics.
- Distinguish technical completion from scenario validation.

## [0.20.35] - unreleased

### Validated geographic RF occlusion scenarios

- Search bounded radial terrain profiles for geographic RF test corridors.
- Introduce controlled clear, obstructed and recovery flight phases.
- Validate geographic scenarios against current live terrain assessments.
- Reject stale, unavailable or insufficient terrain evidence.
- Isolate geographic RF validation from autonomous failsafe intervention.
- Preserve independent controlled RF and failsafe regression tests.
- Export geographic scenario plans and observed RF evidence.

## [0.20.34] - unreleased

### Terrain-aware targeted model approach

- Evaluate multiple physical collision target candidates.
- Sample terrain along candidate approach corridors.
- Check available physical geometry before executing an approach.
- Introduce climb, transit, standoff descent and final approach phases.
- Support targets located below the initial spawn terrain.
- Verify targeted contacts against canonical obstacle identities.
- Reject unavailable or unsafe approach plans.
- Extend targeted collision regression coverage.

## [0.20.33] - unreleased

### Obstacle cache concurrency and migration reliability

- Share the native OSINT database server across database clients to reduce concurrent SQLite write conflicts.
- Introduce a bounded SQLite busy timeout.
- Resolve the active obstacle snapshot atomically during staging cleanup.
- Preserve readable obstacle snapshots when maintenance or canonical identity migration fails.
- Defer incomplete staging cleanup until the next startup.
- Add regression coverage for failed cache maintenance and subsequent offline migration recovery.

## [0.20.32] - unreleased

### Targeted Acro, collision and RF regression benchmarks

- Replace the original timed Acro sequence with a state-driven maneuver controller.
- Introduce elevated benchmark spawn positions and an active climb before freestyle maneuvers.
- Execute full rolls, flips, dives and directional changes with intermediate recovery phases.
- Interrupt maneuvers when insufficient terrain clearance is detected.
- Select model approach targets from available physical collision triangles.
- Verify targeted model contacts against the selected obstacle identity and physical transform.
- Introduce a controlled RF estimation and failsafe regression scenario using synthetic terrain assessments.
- Preserve independent real-world ridge-passage RF validation.
- Export effective simulation configurations, dynamics fingerprints, wind settings, initial and final aircraft states and bounded event traces.
- Extend the Acro matrix to eight cases with 50–60-second active simulation passes.
- Add deterministic maneuver, collision and failsafe regression coverage.

## [0.20.31] - unreleased

### Bridge section residency and targeted discovery

- Group validated bridge supports into source-associated discovery hints.
- Prioritize known bridge section endpoints and representative intermediate positions.
- Introduce bounded, temporary priority penalties for repeatedly unavailable native observations.
- Reconsider discovery priorities when native source residency changes.
- Coalesce incremental bridge geometry publications while preserving initial discovery responsiveness.
- Preserve compatible validated support geometry and existing source invalidation rules.
- Extend bridge section and discovery diagnostics.

## [0.20.30] - unreleased

### Scene residency across flight transitions

- Preserve compatible obstacle populations across flight and benchmark transitions.
- Prevent temporary globe view transitions from reducing Quality obstacle admission budgets.
- Introduce bounded obstacle retention across ordinary flight restarts.
- Reuse compatible Structures tilesets across active physics benchmark cases.
- Reuse previously compiled terrain shader programs when rendering configurations remain compatible.
- Preserve explicit source, category and visibility invalidation.
- Extend startup diagnostics with shader reuse statistics.

## [0.20.29] - unreleased

### Canonical obstacle identities and dataset fingerprints

- Introduce deterministic SHA-256 identities for generated KML obstacle identifiers.
- Preserve exact source coordinates, altitude modes and geometry structure.
- Introduce canonical geometry and content fingerprints.
- Preserve explicitly identified source features and duplicate feature multiplicity.
- Introduce staged migration of existing local obstacle datasets.
- Preserve the previous usable dataset when migration fails.
- Export dataset fingerprints and revision-consistent protected feature geometry metadata.
- Add regression coverage for identity stability and dataset migration.

## [0.20.28] - unreleased

### Deterministic Acro and collision validation benchmarks

- Introduce a dedicated active Acro physics benchmark matrix.
- Execute deterministic roll, pitch, yaw and throttle inputs using fixed-step simulation time.
- Preserve the existing GPS physics benchmark.
- Add terrain-drop, model-approach and ridge-passage validation scenarios.
- Record actual terrain contacts, model contacts and failsafe activity.
- Distinguish completed scenarios from observed validation events.
- Track sampled clear-to-obstructed RF transitions.
- Export protected obstacle IDs with aircraft positions and renderer revision metadata.
- Add regression coverage for deterministic Acro behavior across rendering frame rates.

## [0.20.27] - unreleased

### Bridge discovery and session coverage

- Reconsider temporarily unavailable native bridge observations when additional source geometry becomes resident.
- Invalidate outdated empty discovery results following relevant source availability changes.
- Preserve confirmed negative classifications and existing height validation.
- Extend validated tall bridge support retention using height-dependent viewing ranges of up to 6 km.
- Reuse compatible validated session geometry when previously discovered bridges return to view.
- Preserve existing source invalidation and bounded resource limits.

## [0.20.26] - unreleased

### Motion-aware RF scheduling

- Adapt near-field RF query intervals to aircraft speed and observed terrain sampling latency.
- Request current-pose follow-up profiles before expected movement exceeds established freshness limits.
- Introduce bounded motion-priority RF reservations under rendering load.
- Reuse validated terrain samples through existing provider-aware and resolution-aware caches.
- Reject insufficiently validated exact cache entries.
- Extend RF diagnostics with motion-triggered requests, exact sample reuse and estimated terrain latency.
- Preserve RF sampling precision, result validity and failsafe behavior.

## [0.20.25] - unreleased

### Obstacle terrain refinement and geometry residency

- Preserve terrain anchor validation metadata across obstacle re-admission.
- Reuse compatible terrain mesh identities and valid sample timestamps.
- Preserve conservative refinement after terrain changes and cache expiration.
- Prevent invalid terrain observations from renewing confirmed sample timestamps.
- Skip redundant geometry synchronization when membership and physical transformations remain unchanged.
- Preserve existing spatial chunks, LOD cache limits and protected obstacle admission.

## [0.20.24] - unreleased

### Flight startup synchronization

- Stabilize the initial obstacle viewport during flight preparation.
- Prioritize initial obstacle admission without the regular viewport debounce.
- Introduce bounded retries for missing or unsuccessful obstacle preparation reports.
- Require matching flight identity, publication revision and coverage report identifiers.
- Split shader preparation into cooperative work stages.
- Separate environment, shader, terrain and geometry preparation diagnostics.
- Defer optional bridge refresh until critical flight preparation is complete.
- Preserve bounded fallback behavior for incomplete or unavailable infrastructure.

## [0.20.23] - unreleased

### Flight readiness and obstacle coverage verification

- Separate physical obstacle readiness from visual model readiness during flight startup.
- Introduce bounded terrain collision preparation before flight activation.
- Prioritize nearby obstacle geometry without changing spatial chunk membership.
- Preserve bounded fallback behavior for incomplete or unavailable infrastructure data.
- Introduce acknowledged obstacle publication revisions and monotonic coverage report identifiers.
- Reject outdated obstacle preparation reports.
- Distinguish pending publication transitions from matching-revision population hash discrepancies.
- Preserve strict obstacle coverage verification and existing protected admission budgets.

## [0.20.22] - unreleased

### Active flight physics benchmarks

- Introduce a dedicated active flight benchmark using the actual Advanced Physics simulation.
- Generate deterministic scripted GPS control inputs based on fixed-step simulation time.
- Execute a bounded and reproducible number of physics steps independently of rendering cadence.
- Introduce four benchmark variants covering detailed and coarse physics profiling with and without model collisions.
- Preserve RF analysis and fixed graphics settings throughout the comparison.
- Separate flight preparation diagnostics from measured active flight performance.
- Record final aircraft state, collision outcomes, blocked movement and failsafe activity.
- Add regression coverage for deterministic flight results across rendering frame rates and profiling configurations.

## [0.20.21] - unreleased

### Physics allocation and profiling optimization

- Reduce redundant position calculations and temporary object allocations in fixed-step simulation.
- Reuse compatible physics state snapshots within synchronous updates.
- Avoid unnecessary detailed profiling wrappers when phase timing is disabled.
- Preserve coarse physics timing independently of detailed phase instrumentation.
- Extend diagnostics with exact terrain height cache statistics.
- Preserve flight forces, simulation frequency and physical collision behavior.

## [0.20.20] - unreleased

### Terrain and model collision optimization

- Bound accelerated terrain mesh traversal to the exact collision sweep segment.
- Reuse identical terrain height queries within synchronous physics updates.
- Avoid retaining terrain query results across asynchronous geometry changes.
- Reuse unchanged scenery collision availability information within physics updates.
- Introduce conservative spatial filtering for infrastructure surface collision candidates.
- Reduce repeated model collision capability and exclusion-state checks.
- Preserve original collision geometry, terrain accuracy and RF sampling precision.

## [0.20.19] - unreleased

### RF freshness and obstacle coverage verification

- Introduce prioritized near-field RF follow-up queries after movement-related or age-related result expiration.
- Preserve ongoing RF sampling and existing temporal and spatial validity limits.
- Extend RF diagnostics with expiration reasons, urgent query starts and transient retries.
- Introduce deterministic obstacle population hashes across Flutter admission and renderer publication.
- Track protected obstacle coverage, physical readiness and visual readiness independently.
- Add strict obstacle coverage verification to adaptive rendering benchmarks.
- Preserve existing RF sampling precision and failsafe behavior.

## [0.20.18] - unreleased

### Flight startup and physics diagnostics

- Introduce a bounded near-obstacle preparation phase before flight activation.
- Prioritize geometry preparation for the current spawn position and flight identity.
- Verify committed renderer revisions and nearby geometry readiness.
- Preserve bounded fallback behavior for incomplete or unavailable obstacle datasets.
- Extend startup diagnostics with preparation states and elapsed time.
- Introduce opt-in profiling of terrain queries, flight forces, wind and collision processing.
- Preserve fixed-step physics frequency and existing simulation algorithms.

## [0.20.17] - unreleased

### Predictive obstacle streaming and geometry retention

- Introduce velocity-based obstacle lookahead with bounded prediction distance.
- Preserve nearby obstacle coverage independently of camera orientation.
- Retain relevant landmarks and previously admitted nearby infrastructure.
- Preserve stable spatial chunk membership across incremental population changes.
- Reuse unaffected geometry instances and compatible cached LOD primitives.
- Update the physical obstacle index incrementally while retaining original collision geometry.
- Extend obstacle streaming and geometry lifecycle diagnostics.

## [0.20.16] - unreleased

### Quality obstacle budget and stable admission

- Fix the graphics profile accessor conflict that prevented Quality obstacle budgets from being applied.
- Restore the intended 2400-feature Quality admission limit.
- Introduce protected near-obstacle and cable admission zones.
- Add distance-based retention hysteresis and bounded optional feature replacement.
- Prevent camera rotation from causing unnecessary replacement of similarly relevant obstacles.
- Reserve bounded admission capacity for large landmarks.
- Preserve attachment anchors and existing geometry limits.
- Report incomplete near-obstacle coverage instead of silently treating saturated admission as complete.
- Add regression coverage for graphics profiles, protected admission and geometry retention.

## [0.20.15] - unreleased

### Obstacle prioritization and LOD geometry reuse

- Introduce bounded reuse of previously prepared obstacle LOD primitives.
- Preserve compatible cached geometry across visual quality transitions.
- Invalidate cached primitives when source membership or physical transforms change.
- Replace ID-based flight obstacle admission with spatial and view-aware prioritization.
- Prioritize nearby obstacles, power lines and cableways independently of camera orientation.
- Evaluate line proximity using actual geometry segments rather than endpoint distance.
- Introduce separate long-range landmark discovery and height-dependent model ranges of up to 50 km.
- Prefer retained landmarks and relevant forward-facing obstacles.
- Increase the Quality flight obstacle budget from 1200 to 2400 visible features.
- Introduce a separate bounded budget for required attachment anchors.
- Preserve physical mesh accuracy, source attribution, category filtering and picking identities.
- Extend performance diagnostics and regression coverage.

## [0.20.14] - unreleased

### Headroom-aware infrastructure scheduling

- Adapt optional infrastructure work admission to measured rendering headroom.
- Evaluate rolling frame-gap percentiles and sustained healthy frame sequences.
- Allow multiple bounded work admissions when sufficient capacity is available.
- Preserve RF reservations, critical collision processing and background-task fairness.
- Refine bridge discovery pacing on devices with available rendering capacity.

## [0.20.13] - unreleased

### Live RF continuity

- Improve near-field RF sampling continuity under sustained rendering load.
- Prioritize follow-up queries for the latest aircraft position.
- Preserve previous valid observations during transient failures only within existing freshness and spatial validity limits.
- Extend diagnostics with terrain sampling, pose waiting and result publication timings.
- Preserve RF sampling precision and existing failsafe behavior.

## [0.20.12] - unreleased

### Flight startup stability

- Introduce bounded cooperative obstacle preparation batches.
- Prepare reusable visual mesh templates and physical collision BVHs with intermediate yields.
- Prioritize nearby obstacle publication during initial flight preparation.
- Reuse compatible obstacle geometry and terrain anchor metadata.
- Extend diagnostics for template preparation, geometry publication and synchronization costs.
- Preserve existing fixed-step flight physics and collision precision.

## [0.20.11] - unreleased

### Terrain refinement and bridge availability

- Introduce terrain mesh-aware obstacle anchor refinement to avoid redundant height sampling for unchanged resident terrain.
- Preserve prompt sampling of unresolved anchors and force revalidation on explicit terrain or provider changes.
- Retain conservative terrain refinement fallbacks when renderer mesh identity information is unavailable.
- Avoid unnecessary physical obstacle index synchronization when terrain bindings remain unchanged.
- Defer native bridge picks when the Structures tileset explicitly reports no resident content.
- Prioritize potential bridge axes using bounded resident tile availability hints without treating missing geometry as confirmed negative evidence.
- Preserve existing bridge validation, session caches, world-space continuity and incremental geometry publication.
- Extend Developer diagnostics and regression coverage for terrain anchor reuse and native geometry availability.

## [0.20.10] - unreleased

### Ultra-far obstacle rendering

- Introduce an adaptive ultra-far visual LOD for suitable infrastructure obstacle models.
- Generate additional simplified mesh variants while preserving original model bounds, geographic placement and surveyed heights.
- Select ultra-far detail using conservative projected model size, distance thresholds and hysteresis.
- Preserve original physical collision meshes, individual picking identities, existing spatial chunks and RF data.
- Retain the previous visual representation until replacement geometry is ready.
- Preserve power-line and cableway geometry without automatic thinning or removal.
- Extend performance diagnostics with ultra-far model counts and add regression coverage for mesh fidelity, collision invariance and quality recovery.

## [0.20.9] - unreleased

### Shared infrastructure scheduling and RF priority

- Introduce a cooperative frame-time scheduler for optional infrastructure processing during active flight.
- Coordinate native and deck-height picks, bridge terrain requests, visual geometry preparation and known-anchor terrain refinement.
- Prioritize live RF terrain requests without reducing radio sampling precision.
- Preserve existing collision processing and fixed-step physics behavior independently of optional scheduling budgets.
- Adapt optional work admission using observed frame duration, measured processing costs and adaptive rendering pressure.
- Prevent prolonged background-task starvation through bounded priority aging and initial bridge discovery safeguards.
- Extend Developer diagnostics with per-lane admission, deferral, waiting and processing statistics.
- Add regression coverage for scheduling fairness, cancellation, RF reservations and provider transitions.

## [0.20.8] - unreleased

### Adaptive rendering and infrastructure scheduling

- Improve adaptive rendering responsiveness using rolling three-second frame-time windows, one-second evaluations and asymmetric degradation/recovery thresholds.
- Prevent intermittent terrain and tileset streaming from indefinitely suppressing adaptive quality adjustments.
- Improve animation cadence detection under irregular rendering load and share cadence observations with Developer performance diagnostics.
- Apply independent distant-obstacle visual LOD adjustments from the first adaptive quality level while preserving original physical geometry.
- Refine native bridge discovery budgets and visual chunk scheduling under sustained rendering load.
- Reuse tentative source-identified bridge observations for subsequent discovery without bypassing independent height validation.
- Distinguish missing native features, incorrect source hits, unknown classifications and GPU-pick failures.
- Reduce redundant obstacle terrain refinement through coalesced settlement events and bounded known-anchor rechecks.
- Preserve collision-dependent Structures and render-scale restrictions, RF sampling precision, fixed-step physics and validated infrastructure geometry.
- Extend adaptive benchmark diagnostics with peak quality levels, degradation/recovery counts and loading-state statistics.
- Add regression coverage for intermittent streaming, cadence detection, quality recovery, terrain refinement and bridge discovery.
- Update the performance guide with measured v0.20.7 results and current adaptive rendering behavior.

## [0.20.7] - unreleased

### Adaptive rendering

- Add opt-in frame-time-based rendering adaptation with configurable targets, quality limits, loading grace periods and asymmetric recovery hysteresis.
- Pace optional bridge discovery and distant obstacle visual updates without changing physical meshes, RF sampling or physics frequency.
- Bound Structures SSE overrides and protect depth-dependent collision detail. Restrict experimental dynamic resolution to benchmark playback without model collisions.
- Add an adaptive A/B benchmark and Developer diagnostics; preserve fixed benchmark configurations and persisted manual preferences.

## [0.20.6] - unreleased

### Performance and scene reliability

- Improve initial bridge discovery through bounded round-robin road-axis sampling, route-aware prioritization and early local bridge profile publication.
- Prioritize existing validated native stations before issuing additional GPU queries.
- Introduce bounded retry states for temporarily unavailable and rejected native observations without treating missing geometry as confirmed negative evidence.
- Preserve stable native axis identities across equivalent source responses and reversed coordinate ordering.
- Re-admit previously validated bridge supports before new discovery completes during repeated overflights.
- Preserve validated session caches across temporary visibility changes while invalidating them on actual source and terrain changes.
- Reduce initial native pick budgets and limit additional anchor searches when validated bridge sections are available.
- Extend adaptive GPU-pick pacing to initial discovery.
- Preserve independent height validation, incremental bridge geometry publication, RF precision and existing collision behavior.
- Add a dedicated paired initial-discovery and repeated-overflight benchmark with separate geometry readiness and cache reuse statistics.
- Extend Developer diagnostics and regression coverage for discovery scheduling, cache identity, retry states and geometry continuity.
- Update the performance guide with measured v0.20.5 results and current discovery behavior.

## [0.20.5] - unreleased

### Performance and scene reliability

- Replace global synthetic bridge support primitive rebuilds with localized spatial chunk updates.
- Reuse unchanged bridge geometry using stable geographic chunk membership and exact support transformation comparisons.
- Coalesce pending geometry changes and bound asynchronous preparation to one replacement chunk at a time.
- Preserve published geometry until replacement primitives are ready, preventing unnecessary geometry interruptions during updates.
- Retain valid geometry when replacement preparation fails and release pending resources on source, terrain or layer transitions.
- Preserve existing bridge support identities, validated heights, dimensions, geometry detail and session-cache behavior.
- Extend Developer diagnostics and benchmark exports with chunk lifecycle, instance reuse, geometry readiness and published transformation statistics.
- Strengthen frozen-support and stationary rotation benchmark validation.
- Add regression coverage for incremental geometry replacement, resource cleanup and failed preparation.
- Update the performance guide with measured v0.20.4 results and current bridge geometry publication behavior.

## [0.20.4] - unreleased

### Performance and scene reliability

- Introduce independent full, medium and far visual LOD variants for schematic obstacle models while preserving original mesh data, geographic placement, surveyed heights and picking identities.
- Select obstacle visual detail using distance, projected screen size, hysteresis and bounded update intervals.
- Preserve existing spatial chunk membership and retain published geometry until replacement batches are ready.
- Introduce an independent CPU obstacle collision index using spatial cells, shared original-mesh BVHs and swept-sphere triangle tests.
- Decouple obstacle collision geometry from visual LOD and GPU batch readiness while respecting existing layer and collision preferences.
- Preserve existing RF analysis, terrain sampling precision and source obstacle data.
- Restore standard Cesium Entity rendering for elevated power lines and cableways after the dedicated line batching path showed a performance regression.
- Extend Developer diagnostics and benchmark exports with visual LOD distribution, original and visual triangle counts, and independent collision processing statistics.
- Add regression coverage for mesh simplification, LOD hysteresis, collision invariance, geometry replacement and resource cleanup.
- Update the performance guide with measured v0.20.3 results and current implementation details.

## [0.20.3] - unreleased

### Performance and scene reliability

- Replace individual schematic obstacle model primitives with bounded spatial GeometryInstance batches, reusing original GLB mesh templates and preserving geographic placement, surveyed heights, geometry detail and individual picking identities.
- Batch compatible elevated power-line and cableway geometry while retaining the existing rendering path for sparse, long or unsupported geometries.
- Reuse unchanged infrastructure chunks, replace only affected geometry and preserve validated members until replacement batches are ready.
- Retain fallback symbols and legacy model rendering when batch preparation fails.
- Reduce redundant obstacle terrain sampling through coalesced terrain events, translation-based refinement and cached height reuse.
- Extend infrastructure diagnostics with batch lifecycle, geometry readiness, spatial chunk, fallback and terrain refinement metrics.
- Strengthen benchmark validation to distinguish complete model populations from partially loaded geometry.
- Add regression tests for mesh fidelity, spatial batching, geographic transformations, picking identities and resource cleanup.

## [0.20.2] - unreleased

### Added

- Add independent Developer performance diagnostics for obstacle vectors, obstacle models, schematic tunnels, bridge supports, infrastructure discovery and collision processing.
- Track geometry lifecycle, primitive replacements, resource reuse, mesh complexity, estimated memory consumption and processing times.
- Add a seven-case infrastructure benchmark matrix isolating tunnel rendering, obstacle vectors, additional obstacle models, model collision settings and synthetic bridge supports.
- Record separate setup, discovery/warmup and measured revisit statistics, including initial cache occupancy.
- Extend the Developer performance overlay and backward-compatible JSON/CSV exports with infrastructure-specific metrics.

### Changed

- Explicitly distinguish unavailable metrics from zero-cost observations.
- Increase the bounded performance export limit to 32 MiB.
- Document infrastructure diagnostics, benchmark interpretation and measurement limitations without changing flight physics, collision accuracy or RF precision.

## [0.20.1] - unreleased

### Performance and scene reliability

- Decouple automatic 3D tunnel discovery and rendering from the Structures layer, allowing bridges and schematic tunnels to be controlled independently. Preserve manual tunnel discovery.
- Reduce redundant native bridge and deck-height GPU picks through prioritized road-axis discovery, deduplicated queries, bounded optional height confirmations and deferred follow-up scans.
- Preserve validated bridge geometry, session caches and distance/frustum retention without reducing height validation, RF precision or collision accuracy.
- Restore the conservative 16 MiB Structures cache budget for Xclipse 920 after the previously measured performance benefit could not be reproduced.
- Extend automated benchmarks with independent tunnel-only and obstacle-only comparison profiles.
- Update performance documentation with measured cross-device results, current cache defaults and remaining limitations.

## [0.20.0] - 2026-11-28

### Performance and scene reliability

- Add local route playback benchmarks with layer/RF and Structures LOD/cache/support matrices, separate warmup statistics, JSON/CSV exports and stationary rotation checks. Standardized comparison profiles isolate schematic tunnels and obstacle models individually or together without saving overrides.
- Stabilize synthetic bridge supports with source-anchored stations, validated session caches, bounded initial discovery, adaptive GPU-pick pacing and distance/frustum retention. Reuse independently confirmed heights, pace optional confirmations across refreshes, prioritize initial axis discovery and preserve geometry across visual-only portal updates.
- Improve renderer timing, bridge-cache and geometry diagnostics; distinguish requested layers, admitted geometry, incomplete data and verified comparisons. Preserve RF and collision precision.
- Fix benchmark flight initialization, render-scale/wind profile handling, export capacity and Chromium regression-test isolation.
- Consolidate current procedures, measured evidence and limits in the [performance guide](docs/developer/performance.md).

### Added

- Real-world scenery management with georeferenced local GLB/glTF imports, external OGC 3D Tiles, interactive alignment, control points, independent collision meshes and selective replacement of base buildings and terrain.
- Distance-based scenery streaming, visual LOD alternatives, bounded loading and memory budgets, and independent physical geometry.
- Portable `.fpvscenery` packages with offline assets, integrity checks, versioned metadata, explicit redistribution permissions and backup references.
- Material-aware scenery RF attenuation, estimated Fresnel obstruction, live and saved-route analysis with separate RC/video links.
- External geospatial conversion tools for CityGML, DEM, orthophotos, classified LAS/LAZ and reconstructed meshes; reproducible reference routes and validation for the experimental Rüdersdorf environment.
- Persistent Developer options and an optional performance overlay with frame, physics, terrain, scenery and RF diagnostics.
- Regional German map layers and opt-in BKG 3D test service; its unverified height reference remains unavailable for RF analysis.

### Changed

- Reuse station-local terrain tiles and unchanged scenery replacement state; retain existing sampling precision, graphics detail and fixed-step physics.
- Preserve simulation preferences, alignments, source attribution and local data across restarts and backups. Documentation now describes current behavior without duplicated development reports.

### Fixed

- Recover from terrain request failures, provider transitions, delayed calibration and invalid optional underlays; isolate scenery failures geographically instead of blocking unrelated RF paths.
- Preserve base-building replacement after small alignment corrections; require renewed terrain-mask validation after edits.
- Improve RF scheduling, vertical paths, stale-data handling and recovery; unknown observations do not trigger failsafe.
- Fix editor picking, geometry restoration, obstacle retention, suspension-bridge supports and compact settings layout.
- Make browser and storage regression tests more robust without weakening integrity or collision checks.

## [0.19.0] - 2026-11-21

### Advanced Flight Physics & Hardware-Aware Simulation

- Selectable Advanced (default) and unchanged Legacy fallback; unified manual/autonomous physics, fixed 60/120/240 Hz steps, bounded catch-up and interpolated camera rendering independent of render FPS.
- Hardware-aware propulsion with motor KV/count, propeller geometry, mass, optional manufacturer curves, spin dynamics, coupled voltage/current/thrust and chemistry-aware battery sag; independent battery/ESC/motor limits and auxiliary load accounting. Preserve ballistic free fall and distinguish DC from motor/ESC electrical estimates.
- Directional body-frame drag, air-relative velocity, propeller drag, inertia, bounded torque/rate control, quaternion integration, Betaflight-inspired/Classic Expo/Linear rates and optional Air Mode. Brake rotation on stick release without artificial torque from depleted batteries.
- GPS flight/Rescue uses the same thrust, attitude and power constraints, wind compensation and braking-distance-aware navigation. Preserve recovery phases, deliberate takeover, terrain/model collision and RF behavior.
- Interpolated local/regional wind, altitude/shear, deterministic gusts and turbulence, optional ridge lift/lee downdrafts, bounded terrain sampling and explicit missing-data fallbacks.
- Optional ground effect, propwash and vortex-ring-like descent effects with bounded forces, reliable terrain clearance, individual intensity controls and defaults off. Fix the Flutter descent-settings PageStorage collision.
- Momentum-aware swept collision resolution: Hard Stop, Sliding and Rebound, friction/restitution, supported terrain normals and hard-stop fallback. Stable low-speed landing (2.5 m/s vertical, 1.5 m/s tangential), sustained contact friction and takeoff; optional Assisted Landing up to 75° is a simulation aid.
- Refine live RF terrain verification with bounded adaptive midpoint refinement and the most detailed available terrain; keep missing or under-resolved paths unknown.
- Deterministic regression/CPU benchmarks for physics, environmental effects, collision and rescue; two reference aircraft, 13 scenarios each, 30/60/120 FPS, Legacy and injected stalls. Optional local normalized CSV telemetry alignment, bias/MAE/RMSE and quaternion error; synthetic timing, heap/RSS, electrical consistency and endurance estimates; local device diagnostics.
- Preserve existing aircraft/battery profiles, routes, settings and backups without migrations. Document calibration and validation limits: simplified propulsion, airflow, rotor/landing/contact and Air Mode models, no full Betaflight controller or guaranteed GPS recovery. See [simulation and collision](docs/developer/simulation_and_collision.md) and [performance](docs/developer/performance.md).

## [0.18.0] - 2026-11-20

- Add live radio ground-station marker, independent sightline and map-selection/takeoff-reset workflow. Extend terrain LoS from 6 km to 50 km with bounded coarse-to-fine ridge/Fresnel refinement, adaptive motion scheduling and caching; limited-confidence or missing data stays unknown, with explicit free-space-only preview.
- Add approximate independent DJI O4 Pro video and TBS Crossfire RC link budgets, EU/CE and FCC simulation scenarios and custom profiles; expose derived range, path loss, receive power and margins. Reference assumptions are not measured sensitivities or real transmitter configuration.
- Add opt-in DJI/Betaflight warnings and separate RC/video bars, analog interference and terrain-only demonstration. Brief missing video updates (<1.1 s) retain visual interference without inventing reception or triggering failsafe. Exclude RF/marker/Fresnel visuals from physical collision queries.
- Add simulated RC failsafe with hold, descend and GPS Rescue (hold, climb ~100 m above loss altitude, turn, return, land), loss/recovery hysteresis and configurable timing, propulsion/navigation safeguards and bounded collision sweeps. Stable reconnection enables deliberate yaw/pitch/roll takeover; revoke after renewed loss or five seconds without modeled RC data. Include session-only RC test source.
- Continue long-range simulation across missing rendered terrain without invented clearance; keep known collisions and unverified-distance diagnostics. Add deterministic 49.9 km CPU terrain-gap benchmark; device/GPU validation remains separate.
- Chemistry-aware shared Dart/JS battery profiles (LiPo, LiHV, Li-ion, LiFePO₄, NiMH, NiCd), charge guidance, live voltage/sag, energy accounting, warnings and route-load analysis. Schema v11 adds C-ratings, burst duration and per-cell resistance; zero resistance override means unspecified. Preserve unknown legacy chemistry and records.
- Schema v12 adds optional ESC per-channel and motor per-motor current ratings with equal-share DC proxy warnings, not measured phase current. Preserve nullable records/backups. Correct zero-throttle Acro/Angle power and remove arbitrary 10% uplift; GPS/replay estimates remain separate.
- Correct German labels/branding and strengthen Flutter/browser tests for localized iframe input, renderer setup and HUD defaults; cover rescue takeover and requalification.

## [0.17.2] - 2026-11-18

- Simplify generated 3D road and railway tunnel portals to the existing
  yellow/orange outline. Remove the oversized, visual-only front facades while
  preserving tunnel shells, lane markings, terrain apertures and collisions.
- Refine automatic 3D tunnel elevation handling for steep Alpine terrain.
  Accept short, native-bridge-supported portal transitions; recheck suspect
  terrain samples with bounded detailed centre-and-shoulder probes instead of
  rejecting all deviations above 40 m. Continue to reject unverified floating
  bores, preserve route continuity and collision, and clarify diagnostics.
- Migrate the German and English Flutter UI translations to official gen-l10n
  ARB catalogs and generated, type-safe accessors. Preserve saved language
  preferences and compatibility with remaining dynamic translation keys.
- Record simulator airspeed separately from ground speed, along with route
  sample heights and timing. Use known segment telemetry in energy analysis;
  offer conservative estimates for missing inputs only when enabled, and
  identify modeled values separately from recorded data.
- Add an optional SIM BAT voltage indicator to the flight HUD. Estimate
  pack and per-cell voltage from the selected drone and battery profiles,
  with configurable warning levels and optional modeled voltage sag. Display
  simulated values explicitly rather than presenting them as real telemetry.
- Add lightweight 3D models for communication towers, lattice masts and
  observation towers. Improve tall-obstacle classification and the conditional
  Säntis tower visualization without altering source obstacle positions,
  reported heights or existing collision limitations.

## [0.17.1] - 2026-11-18

- Include GeoTIFF.js, h5wasm and Windows native component notices. Bundle
  the MeteoSwiss radar decoder locally.
- Restore dated imagery in native builds, support the Blatten RGB
  mosaics and include the acquisition year in swissEO credits.
- Publish a privacy policy and preserve cache-only base maps across
  restarts. Add the iOS foreground location purpose and exclude its
  public-data cache from device backups.
- Document the showcase credits and checks for built release packages.

## 2026-11-15

- Anchor restored spots and their labels to the terrain mesh currently drawn.
- Retain more terrain around ground view and preload adjacent tiles while the
  walker is active. Correct the localized ground-view start tooltip.

## 2026-11-14

- Prepare the instanced vegetation shaders before flight controls activate.
  Read partitioned 3D tileset headers directly from memory during streaming.
- Reduce transparent margins on the foliage geometry for the six tree models.
- Analyze all saved route waypoints for radio coverage in bounded batches.
  The map shows the page containing the selected result.
- Preserve the full route profile and original segment indices for local 3D
  infrastructure checks. Skip distant vector obstacles before detailed checks.

## 2026-11-11

- Replaced the stock tree models with six textured broadleaf and conifer
  variants at the same triangle count. Existing swisstopo instance groups use
  a bundled BAFU/WSL forest composition raster to guide model choice.
- Resolved bare vegetation tile paths against the revision published in the
  official index, restoring coverage for affected parts of the tileset.
- Added a German and English language setting for the app, map controls and
  flight interface. The choice is saved on the device.
- Prepared the Sun, Moon and Sun bloom programs during flight preparation.
  Briefly reduced Cesium's terrain-loading time slice during fast rotations
  and low, fast climbs or dives.

## 2026-11-10

- Fixed premature disappearance of large buildings at the edge of the flight
  view. Geographic culling bounds now enclose overhanging source content and
  propagate through loaded parent tiles, including the header-memory fallback.
- Anchored saved-place markers and labels to terrain instead of roofs, trees
  or bridge decks, including restored places after restarting the renderer.
- Removed the bridge search's recurring horizon terrain pick during flight
  and ground navigation; discovery now follows the current aircraft position.
- Spread large explicit 3D tileset header construction over small local
  subtilesets while preserving source geometry, materials and LOD settings.
- Prepared the shared 3D material-lighting lookup before flight activation
  when a 3D layer is enabled, instead of waiting for its first streamed model.
- Moved common terrain shader preparation before flight activation, with
  progress, cancellation and reuse on repeat flights, to reduce first-use
  graphics-driver pauses without reducing the selected image quality.
- Limited terrain collision sweeps to reachable rendered tiles and reused exact
  terrain vertices with bounded spatial acceleration for height/contact queries.
- Applied flight and ground camera updates before Cesium's motion and
  underground-state detection during rapid maneuvers.
- Prevented an empty globe after transient terrain-root failures; startup now
  validates and reuses all required roots and retries twice in the background.
- Disabled Windows route snapshots of the live WebView2 texture to prevent a
  native engine crash when opening saved places after selecting a map point.
- Added temporary terrain-refinement relief during fast turns and low-altitude
  streaming stalls, with staged restoration of normal detail.
- Included long in-flight frame pauses in opt-in performance diagnostics.
- Fixed blank grey coordinate fields on first expansion of the BAKOM,
  forest-fire prevention and dated-imagery panels, and constrained long imagery
  collection labels on narrow screens.
- Adopted Apache-2.0 for original project material; preserved separate software,
  data and service rights and the additional notices bundled by dependencies.
- Consolidated and refreshed user/developer documentation and in-app help.
- Removed development-ticket references and superseded documentation.

## 2026-11-09

- Grouped map/globe controls in **Map & view**; shortened navigation and
  simulator menus and moved secondary details into expandable sections.
- Replaced verbose map credits with a compact sources control while retaining
  full notices and required visible provider attributions.
- Removed legacy tunnel-axis overlays and surface exploration controls;
  automatic 3D tunnels and their internal source catalogue remain available.
- Stabilized long-tunnel handoffs, portal heights and underground junctions.
  Portal openings preserve roads; tunnel walls render opaque from both sides.
- Added schematic bridge supports using mapped or verified native deck data.
- Reduced tunnel-build and depth-query bursts; large render stalls no longer
  produce large simulation catch-up movements.

Synthetic fixtures and desktop measurements do not establish Android frame rate,
surveyed tunnel geometry, real-world obstacle clearance or permission to fly.
