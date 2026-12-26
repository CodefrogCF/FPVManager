# Changelog

## [0.21.64] - 2026-12-26

### Return-flight residency, depth readbacks and benchmark validation (+200)

- In the desktop Balanced profile with at least 8 GiB reported device memory, allow the first existing structure reserve at 80% building occupancy when the building cache is already at its cap and sustained rapid reloads are observed. Preserve three-window admission, the stricter second reserve and all maximum budgets. Let eligible Balanced/Quality desktop flights grow the normal terrain cache from 512 to at most 768 tiles in two steps after sustained fast, high-clearance loading.
- After an expensive Standard depth read, use the existing bounded native geometry test at high clearance. Keep GPU fallback on overlap, unknown scope and descent. Keep CPU sweeps, directional contacts, terrain, and RF independent.
- Reuse identical, complete Swiss provider height batches for automatic tunnel fits for up to 90 seconds. Limit storage to 64 batches and 4,096 heights per provider. Recompute bridge picks, geometry, and cover checks. Reuse two instrumentation buffers for native rendering counters.
- Correct the v8 resident controls' unintended dependency on RF publications. Require the complete motion course, unchanged RF request ID, zero RF work and the existing plan, residency and thermal checks. Report camera-local vertical scope, unexercised probe controls, and tunnel evidence separately. Keep full global layer and RF-enabled qualification strict.
- Archive both Build 199 diagnostic exports (54 cases). No production approval is inferred from this matrix.


## [0.21.63] - 2026-12-25

### Device-specific Sprint and resident render isolation (+199)

- Keep desktop Sprint's existing distance-dependent native/terrain visual detail policy. On mobile, retain ordinary native and terrain visual LOD instead of imposing the Sprint distance ramp or SSE 5; use bounded 1.25 ms terrain loading slices and 3 / 2.5 / 1.5 ms native building / structure / vegetation processing budgets. Preserve protected nearby and RF geometry, conservative descent behavior, source ownership, and cache/pressure policies.
- Separate a costly mobile Limited directional miss from its independent depth follow-up without the additional fixed 1.4 s throttle; use a fresh target and the existing spatial scope and cost-based cooldown. Keep normal probes, CPU collision, and positive contacts authoritative.
- Sample the three owned native tilesets' selected tile, command and triangle counts once per instrumented continuous frame. Export bounded phase totals, peaks, changes, and long frame intervals following changes in those counts. Counts are workload indicators, not tile identities or GPU times.
- Extend Native layer isolation v8 to 27 cases: two otherwise matched buildings-only passes with/without GPU model probes, no live RF or auxiliary infrastructure, two discovery passes, and strict generation, residency, selection, terrain, and pressure evidence. Require two spaced light thermal observations before their measured mobile passes. Mark unavailable thermal data explicitly and report matched residency separately from thermally qualified comparisons. These are diagnostic-only controls, not production presets.
- Archive both Build 198 v7 exports (50 cases). Mobile memory pressure was not observed, cache growth recovered, and CPU reload work was much smaller. Repeat-course long gaps remain even with quiet native residency/worker counters. Mobile and desktop Sprint behavior differs; the mobile fixed/adaptive comparison was thermally confounded. Native vertical and production performance qualification remain open.


## [0.21.62] - 2026-12-25

### Recover mobile render and CPU cache allowances after transient pressure (+198)

- Keep immediate pressure-driven trimming, but allow Android's foreground renderer to recover optional cache allowances after verified sustained system headroom. Sample only during a pending pressure episode, with a lightweight native memory-info query every 15 seconds. Require at least 45 seconds since the latest pressure notice, three spaced valid samples, no Android low-memory flag, and available memory of at least 1.5 GiB, 18% of physical memory and 2.5 times the OS threshold.
- Reject stale pressure epochs, invalid or missing resource evidence and long sampling gaps. Do not recover merely on elapsed time. Re-arm only the previous profile's bounded CPU memo and demand-driven render cache policy; do not rebuild a tileset, change LOD, or remove live collision geometry. iOS stays conservative without a verified equivalent native headroom feed.
- Record pressure epochs, recovery count, recovery samples and start/end cache observations. Mark pressure-blocked or interrupted fixed/adaptive controls unqualified for a cache comparison, including transitions that occur between the two endpoints. Preserve the 25-case v7 matrix.
- Archive both Build 197 recordings (50 cases). Mobile visual and exact CPU caches were disabled throughout this benchmark by a pre-measurement pressure notice, despite no sampled Android low-memory flag. The fixed/adaptive mobile comparison was therefore not exercised. Windows Near+Sprint controls retain zero >100 ms gaps; standard full-scene rendering remains unqualified.


## [0.21.61] - 2026-12-24

### Adaptive mobile native building render residency (+197)

- Allow the official mobile building tileset to retain already-loaded render content within a device-memory and graphics-profile dependent visual cache cap. Increase the existing Cesium budget by bounded 1.5x steps only after high occupancy and repeated reload/unload pressure in two sampled windows. Keep requested SSE, overflow, terrain, collision/RF admission and custom datasets unchanged. Compatibility, legacy rendering and known low-memory devices retain the previous budget.
- Handle native Flutter memory-pressure notifications by restoring the original mobile building render budget and dropping the optional CPU reload memo for the current renderer lifetime, without destroying the active tileset or cancelling live collision workers.
- Extend Native layer isolation v7 to 25 cases: retain the original 23 controls and append two matched buildings-only fixed/adaptive mobile visual-cache cases with fresh building owners and normal warmup. Export endpoint policy and generation verification; desktop and unavailable policies are explicitly not applicable.
- Archive both Build 196 exports (46 cases). Across 14 matched S22 building-heavy runs, exact CPU cache hits total 478, worker jobs decrease 673 to 168 and total compute 87.0 to 22.3 seconds (not a controlled A/B). Persistent tile reloads and residual frame gaps motivate the render-residency experiment. PC Near+Sprint and Near+Sprint+Limited both achieve zero gaps over 100 ms; production qualification remains open.


## [0.21.60] - 2026-12-24

### Exact mobile native building CPU reload reuse (+196)

- Retain a bounded owner-local cache of validated building collision meshes and their exact compressed source bytes on mobile. Re-admit only after matching the source metadata, bytes and transform and obtaining fresh renderer commit and load evidence. Retain the active collision admission limits, local flight/RF scope and all original collision triangles. Low-memory and Compatibility profiles disable the extra cache; no persistent or cross-owner reuse.
- Add mobile official native building/structure tile reload and rapid-reload diagnostics (bounded 1,024-entry histories) and per-generation cache work counters. Distinguish incomplete requested layers from incomplete disabled layers in isolation evidence; missing layer observations or incomplete requested geometry still fail verification.
- Archive both Build 195 recordings (46 cases). User confirms the complete Windows run without an active RustDesk connection; Near+Sprint+Limited again has no >100 ms gaps. Mobile building worker CPU demand remains substantial. No production qualification claimed.


## [0.21.59] - 2026-12-24

### Visible-unfocused Windows benchmarks and deterministic CPU BVH acceleration (+195)

- Let native Windows benchmarks continue through focus-only inactivity; avoid the destructive renderer hello on a focus-only regain of an active, ready benchmark. Hidden, paused or detached applications still cancel, and sticky WebView visibility evidence rejects hidden intervals even if the renderer becomes visible before the next sample. Record bounded lifecycle transitions, cancellation reason and run timeline. Other platforms and ordinary navigation retain their lifecycle policies.
- Replace recursive full-subtree sorting in the shared native CPU collision BVH with deterministic bounded median selection. Keep the same split, leaf ordering, original triangles, FPC1 layout, collision IDs and validation. Verify exact pre-change bytes on ordered, tied, random and segmented fixtures and native render/collision fixtures. This reduces worker CPU demand without an optional loss of geometry.
- Export per-generation CPU worker extract/BVH/validation timing deltas. Keep the comparable 23-case v6 matrix. Archive 46 Build 194 cases; PC Near+Sprint+Limited again has no >100 ms gaps, while mobile residual long tasks and thermal drift remain unresolved.


## [0.21.58] - 2026-12-24

### Distant native request admission and long-task timing (+194)

- In optional high-clearance Sprint, bound concurrent requests for distant official native building/structure binary content to 2/1 on mobile and 4/2 on desktop. Use the existing protected aircraft/flight/RF envelope; near, unknown, custom, hierarchy, non-render and Standard requests retain native behavior. Leave Cesium selection, existing processing and corrected-mesh queues intact. Do not cancel admitted requests or synthesize readiness.
- Record per-owner admitted/deferred/settled/scheduler-deferred request counters and same-generation deltas, and retain the latest 16 browser long-task intervals on the same time origin as frame hitches.
- Extend Native layer isolation v6 to 23 cases with a matched Sprint + GPU probes disabled diagnostic. Archive the two new 22-case Build 193 S22 and Windows recordings (44 cases), excluding the byte-identical Build 192 PC duplicate. Spatial depth admission reduces GPU reads; Near+Sprint+Limited removes >100 ms gaps in the PC pass, but substantial full-scene residual stalls remain and production qualification is open.


## [0.21.57] - 2026-12-23

### Bounded model-depth admission at high clearance (+193)

- Extend opt-in Limited model probes with an independently gated high-clearance depth scope, including slow reversals. Check visible official native buildings, structures and vegetation against padded resident/selected content bounds before an offscreen depth query. A clear local envelope defers only the depth read for 100 ms; unknown, overlapping, custom, unindexed or over-budget data retain the usual fallback. Preserve directional/CPU contacts, standard probes, terrain, and RF.
- Enforce bounded broad-phase work and expose scope checks, overlaps, unknowns, deferrals, time and policy releases. Scope is not proof of global collision clearance or complete residency.
- Extend Native layer isolation v5 to 22 cases, adding full-scene GPU-probe-off diagnostic and Near+Sprint+Limited control. Retain the independent layer and infrastructure controls. Archive the 40 Build 192 runs and record the user's RustDesk-streaming condition on PC. Release qualification remains open.

## [0.21.56] - 2026-12-23

### Scoped native LOD and redundant rendered-probe avoidance (+192)

- In optional high-clearance Sprint, ramp the visual screen-space error tolerance for distant official native buildings and structures from 1x at 450 m to 3x at 1800 m, outside the protected flight/RF geometry scope. The pinned Cesium 1.145 hook leaves Standard/Paced, custom layers, near geometry, map browsing, non-render passes, parent error, MSAA and configured base SSE unchanged; fail open on unknown bounds, station or runtime.
- Avoid rendered collision probes when native layers are off and all generated obstacle models already have CPU collision records and are excluded from those probes. Cache coverage at committed model synchronization, invalidate on population changes, and preserve the rendered fallback for missing CPU geometry.
- Extend native-layer isolation v4 to 20 cases with matched full/no-native limited-probe cases and a no-native/no-probe case retaining infrastructure. Export visual SSE relaxation counts and CPU-backed obstacle probe coverage. Archive the 34 Build 191 diagnostic runs; production qualification remains open.

## [0.21.55] - 2026-12-23

### Reusable obstacle preparation and reversal-stable Sprint (+191)

- Reuse complete padded near-obstacle queries, filtered to the original requested footprint; capped queries fall back to the exact near query and are not treated as complete. Keep the existing protected near and attachment budgets.
- Cache exact immutable converted feature payloads for the previous admitted population; compare source geometry, attributes, support role, dataset and height grid before reuse. Compare exact per-feature encoded entries without joining a population-sized signature. Scope and cancel cache transactions with the existing viewport generation.
- Reject conservatively out-of-range obstacle bounds before segment scans and reuse integer attachment grid coordinates. Keep exact segment tests, RF geometry, height conversion and protected candidate priorities.
- Preserve optional Sprint policy through high-clearance reversals for a bounded interval after actual high-speed motion. Restore ordinary policy when the carry expires or clearance becomes uncertain, low or descending. Enable its existing native distant-detail relaxation independently of the terrain horizon.
- Extend Native layer isolation with matched Sprint-only and Near-only cases; report observed layer settings, requested incomplete layers, tunnel preference and probe exercise separately from strict qualification. Archive the 45 Build 190 diagnostic runs; no release blocker is considered closed solely by those runs.



## [0.21.54] - 2026-12-23

### Turn cadence and independent infrastructure controls (+190)

- Extend the native-layer isolation course to fifteen matched diagnostic variants: tunnels and obstacle vectors/models independently and jointly off, both with and without native 3D layers, plus an infrastructure-off, no-model-probes residual control. Keep the 180 km/h flight, Balanced raster, RF and global collision preference unchanged.
- Track absolute 20/33/50/100/200 ms frame intervals and anomalous 1/2-second recurrence separately during the first turn, reversal and five-second westbound return leg.
- Cooperatively yield during obstacle flight admission, payload preparation and protection checks; cancel invalidated work without publishing a partial population. Avoid building or encoding unused hazard-area payloads. Keep exact canonical vector signatures, near priorities, height conversion and collision/RF data unchanged.
- Export obstacle admission/payload work metrics and archive the Build 189 PC and S22 evidence. Severe thermal readings on the S22 constrain cross-case comparisons; the residual cadence remains a device validation target, not a closed release blocker.



## [0.21.53] - 2026-12-23

### Native renderer job budgets and layer isolation (+189)

- Use a flight-scoped pinned Cesium JobScheduler with 12/8/6 ms aggregate GPU resource-creation budgets in Standard/Paced/Sprint. Restore the original paired scene/frame-state scheduler during pause and on exit; unsupported runtimes retain their original path.
- Pace official native 3D Tile processing in the existing priority queue, with separate per-layer soft time slices. Deferred tiles remain pending and retain ordinary readiness, cache and failure accounting. Measure native pre-pass work independently of visible tileset updates.
- In the opt-in Near + Sprint combination with known high clearance, apply distance-dependent native SSE relaxation. Keep base SSE and MSAA unchanged; restore on descent, low clearance, pause or exit.
- Exclude confirmed traversal-only JSON/implicit hierarchy nodes from the optional native ray gate; retain expired/unknown content, selected and off-camera geometry. Raise the bounded resident scope to 8,192 per layer and expose fail-open/overlap counters plus hierarchy/renderable load counts.
- Add an eight-case diagnostic Native layer isolation matrix at 180 km/h, retaining the existing 72/180 km/h matrix and Urban profiles. Archive the three Build 188 PC recordings; production approval remains pending.


## [0.21.52] - 2026-12-22

### Native probe scheduling, sprint pacing and stall attribution (+188)

- Reject optional native directional GPU picks in empty space using conservative content bounds, including oriented boxes. Deduplicate selected/resident tiles; preserve fail-open behavior for unknown sources or bounds and all CPU collision/RF paths.
- Alternate expensive directional misses with independent depth probes after the existing cooldown, including Standard mode. Retain positive contact evidence; no double synchronous GPU read in a costly-miss callback.
- Start standard terrain loading pacing on the first backlog at sprint speeds with confirmed high clearance; preserve reactive behavior near terrain, on descent and when clearance is unknown. MSAA and selected graphics preferences remain unchanged.
- Partition observed frame gaps into previous rendering, next scene preparation and other wall time where timing evidence exists; report physics/snapshot costs separately. Add local manifest-scope structure counts alongside unchanged nationwide qualification.
- Label the fixed renderer throughput separately from displayed FPS and archive the five Build 187 recordings as a derived summary. Release approval still requires device evidence.


## [0.21.51] - 2026-12-22

### Cross-platform fixed renderer workload and cooperative streaming (+187)

- Add a route-independent local Cesium city benchmark using a fixed 1280 × 720 WebGL2 buffer, MSAA ×1, 60 identical warmup poses and 180 measured poses. Export raw frame render costs, synchronized render throughput, tail latency, geometry/raster identity and device conditions; compare matching workloads across different platforms without declaring hardware differences regressions.
- Limit the standard terrain loading slice during fast straight flight only after observed backlog and slow frames; restore on settlement, pause or exit. No additional SSE, pixel-resolution or collision changes.
- Replace per-vertex microtask waits and fixed-frequency timer yields in deferred structure correction with bounded time/work slices. Reuse exactly identical pinned header jobs; incompatible transforms, regions and axes remain quarantined. Report queue occupancy and peaks.
- Keep diagnostic streaming variants opt-in; production geometry and RF qualification remain unchanged. Actual device performance and WebGL runtime verification are pending.




## [0.21.50] - 2026-12-22

### Flight streaming and stall isolation (+186)

- Add persistent horizon, streaming and GPU model probe settings in the simulator and in-flight menu. Keep the existing default behavior and manual MSAA selection.
- Use Cesium fog to reduce distant terrain work. Pace terrain loading and suppress speculative sibling requests during sprints. Return to the regular request policy as speed drops.
- Offer an opt-in high-flight probe cooldown with separate ray and depth frames. Preserve CPU sweeps. Sparse fallback probes can miss model contacts.
- Add an eleven-case diagnostic benchmark on Balanced with timed 72 and 180 km/h courses, a repeated reference and isolated controls. Report whole-flight and first-turn pauses in the results.
- Archive the four Build 185 exports as derived summaries. Desktop qualification and production approval remain open.

## [0.21.49] - 2026-12-22

### Native collision admission, streaming residency and frame hitch attribution (+185)

- Prioritize optional native collision mesh decoding within the aircraft's local and forward corridor, planned benchmark approaches and the actual pilot-to-aircraft RF corridor. Keep bounded deferred input and readmit it when needed. Unknown bounds or station location preserve the ordinary path.
- Gate optional native GPU rays against conservative resident and selected 3D tile bounds. Leave CPU collision sweeps, rendered-depth fallback, positive contact validation and native RF authority unchanged.
- Retain allocated shared structure cache space until building cache growth consumes it. Add a measured, bounded desktop reserve for Performance and Compatibility profiles. Preserve selected detail and manual MSAA settings.
- Skip portal derivative calculations when the prepared slots are empty. Record GPU collision probe time within individual frame gaps.
- Revalidate the same physical bridge side using the currently resident support before final approach. Require the exact updated identity for actual contact.
- Distinguish an uncovered BKG RF height grid from an unprepared grid. Keep RF unknown without verified datum coverage. Archive six Build 184 exports and the PC video observations. Release qualification remains open.


## [0.21.48] - 2026-12-22

### Bern turn stalls, terrain streaming and MSAA (+184)

- Remove the duplicate Off choice from both flight menus. Migrate saved Off selections to 1×. Keep profile defaults and manual 2× and 4× overrides.
- Prepare empty tunnel slots during eligible flight startup. Reuse the terrain material and model shaders through portal activation and deactivation. Update masks and physical exclusions together.
- Pace terrain loading during gradual turns. Preserve the GPU height probe cooldown on tile progress while invalidating stale depths and retaining urgent refreshes.
- Allow a bounded desktop cache reserve on verified structure mesh reload misses. Keep the existing vertical qualification and RF limits.
- Add individual frame gap timings, material changes, local coverage flags and BKG height diagnostics. Archive six Build 183 exports. Production approval remains open.


## [0.21.47] - 2026-12-22

### Flight MSAA, urban streaming and RF tile reuse (+183)

- Restore profile-based MSAA defaults and add persistent Off, 1×, 2× and 4× overrides in flight setup and the in-flight menu. Report the selection, requested samples and scene setting separately.
- Share derivative calculations in the building detail shader and allow a second 64 MiB structure cache reserve under sustained Balanced desktop reload pressure.
- Retain fresh terrain geometry when moving the pilot and bound the wait for promoted RF prefetches from their original start time. Preserve RF observation error categories in Flutter exports.
- Record the five Build 182 exports. Desktop reference and production qualification remain open.


## [0.21.46] - 2026-12-21

### Raster cost and Build 181 benchmark qualification (+182)

- Limit MSAA to 1x for desktop flight rasters of at least 2.5 million pixels and 2x in mobile Quality; retain render scale, scene geometry and restored map settings.
- Retain only immutable sample-only decoded terrain meshes for up to five minutes within the same provider generation and memory budget; preserve all observation freshness and fallback restrictions. Timestamp admissions on completion.
- Include bounded observation error categories and dedicated scenery collision query/hit counters in performance exports.
- Archive the seven Build 181 observations, separating experimental and cancelled runs from reference qualification. Desktop reference and production qualification remain open.


## [0.21.45] - 2026-12-21

### Terrain-relative scenery placement (+181)

- Separate the signed package anchor translation from the bounded ±20 m user height fine adjustment; apply both once to the common visual, collision and RF frame.
- Preserve the terrain-relative anchor on edits, reset and reload, migrate legacy combined fine offsets and retain active regional height corrections.
- Validate compiled managed scenery entries before enabling them, retaining independent valid entries and reporting incompatible ones.
- Keep absolute and survey positioning unchanged. Add regression coverage for elevated and rebased GLBs, all LOD presets, terrain changes, legacy edits and package roundtrips.
- No changes to benchmark or production qualification thresholds.


## [0.21.44] - 2026-12-21

### Experimental AGL route benchmarks and FPV presentation (+180)

- Allow virtual terrain-relative route benchmarks on the active BKG DGM5 provider, with a pinned provider identity and a separate experimental export mode.
- Refuse absolute or recorded heights and Swiss geographic RF qualification in BKG mode. Keep absolute geographic conversion, native collision quarantine and desktop reference gates independent.
- Reduce schematic overhead cable width in FPV only, without modifying source geometry, collisions or RF paths.
- Predictively replace expired RF terrain tiles instead of waiting for a foreground ray to rediscover them.
- Archive the five Build 179 matrices and one S25 Ultra free-flight export. Desktop and production qualification remain open.

## [0.21.43] - 2026-12-21

### Rüdersdorf terrain streaming and live RF reuse (+179)

- Limit DGM5 loading work during flight and retain extra Cesium tiles on desktops reporting at least 8 GiB. Measure repeat render admissions.
- Retain displaced pilot-area RF tiles within the existing memory budget. Bound foreground waits for low-priority warming.
- Batch tunnel elevations while keeping flight mesh construction frame-paced. Classify failed fits and refine terrain on a subsequent local window.
- Increase clearance for long slow facade transfers and separate portrait stick captions from the radio readout.
- Add a free-flight segment report and archive Build 178 reference results. Desktop and production qualification remain open.

## [0.21.42] - 2026-12-20

### Cross-device flight performance and urban contact planning (+178)

- Add an optional HD pixel target at flight start. Standard benchmark runs retain their reference raster.
- Screen building runways against terrain earlier and brake over the validated descent column before approaching a facade.
- Allow a bounded single-tile RF prefetch for fast motion in steady frames, including recent 80 ms poses.
- Request local tunnel context when the initial viewport produces no geometry. Record terrain, elevation and geometry rejections.
- Validate a consistent GPU, viewport and configuration across the three desktop reference matrices and archive all nine Build 177 summaries.

## [0.21.41] - 2026-12-20

### Cross-device benchmark recovery and RF sampling (+177)

- Use each Urban profile's raster scale in benchmark copies and record time to thermal pressure.
- Check rendered spawn terrain before speed runs, retry temporary course sampling failures and screen partial native approaches for visible obstructions.
- Reuse the exact triangle index locally for frequently sampled immutable Swiss RF tiles on desktop and mobile.
- Retry empty tunnel windows after terrain errors and expose candidate and retry counts.
- Archive separate Windows and Android Build 176 benchmark summaries.

## [0.21.40] - 2026-12-19

### RF terrain sampling and desktop obstacle preparation (+176)

- Index immutable quantized meshes in the RF worker and reuse decoded terrain without waiting on settled requests.
- Skip redundant roof, facade and portal shader work. Keep raster settings and clipping boundaries unchanged.
- Allow three concurrent model chunks on eligible desktops while retaining scheduler admission and readiness checks.
- Record RF worker use and outstanding vertical corrections. Archive Build 175 desktop qualification results.

## [0.21.39] - 2026-12-19

### Fast-flight radio scheduling and course recovery (+175)

- Account for pose delivery in fast near-field RF scheduling and allow earlier exact motion telemetry under low sampling latency.
- Recover incomplete benchmark terrain profiles in ordered batches and wait for stable bridge support identities before selecting pier targets.
- Permit 64 MiB additional Balanced structure residency on eligible desktops under sustained rapid reloads and simultaneous building pressure.
- Archive Build 174 qualification evidence and retain the existing failure criteria.


## [0.21.38] - 2026-12-18

### RF latency recovery and desktop raster/streaming optimization (+174)

- Avoid per-tile worker dispatch for small exact RF interpolation and Swiss datum conversion jobs. Larger RF jobs reuse private immutable Swiss sample-only snapshots in a bounded 32-mesh/8 MiB worker cache; reset, timeout and worker errors discard that cache. Preserve highest available LOD, native fallback and RF freshness/authority.
- Allow native structures to borrow up to 192 MiB (128 MiB if memory is not reported) of genuinely unused desktop building allowance; reclaim on building pressure, without increasing the combined budget ceiling or changing SSE.
- Use 2x instead of 4x MSAA for desktop quality flights at full resolution, retaining all other quality settings and restoring normal map settings on exit. This is an explicit antialiasing/performance tradeoff, not a geometry or texture reduction.
- Record actual raster settings and the age of sampled CPU draw submissions. Require effective raster settings, consistent RF step accounting and at least 95% valid RF steps per course/profile run for future desktop reference qualification. Archive all 66 Build 173 measured runs, including their failed release gates. Do not promote native RF authority or nationwide vertical qualification.


## [0.21.37] - 2026-12-18

### Exact RF sampling worker, renderer hot paths and release evidence (+173)

- Offload eligible unmeshed quantized terrain interpolation to a bounded desktop worker using the pinned Cesium 1.145.0 algorithm. Preserve exact height, tile LOD, generation, quarantine and RF freshness checks. For tagged Swiss RF sample-only requests, reuse corrected quantized data without constructing render bounding volumes. Keep synchronous/native fallback and mobile behavior.
- Move portal axis transforms out of fragment shaders, reject distant fragments before normal-length tests and skip fully faded building tint work. Deduplicate model shader warmup by base program for pinned Cesium. Preserve actual draw order, geometry, textures, SSE and cache ceilings.
- Sample Context.draw submissions once per 60 rendered frames and expose program/vertex-array changes and bridge reply serialization costs. This is not GPU-execution telemetry.
- Export Swiss qualification configuration and add a fail-closed desktop benchmark gate for three repetitions at both reference sites, exact contact and plan verification, layer/infrastructure readiness, RF gaps, structure churn and FPS targets. Archive the 58 actual build-172 runs, including the incomplete urban repetition set. No nationwide or native-RF production promotion.


## [0.21.36] - 2026-12-18

### RF resident cache admission (+172)

- Keep pending foreground terrain requests exclusively in the bounded in-flight pool; admit decoded tiles only after successful completion in the current provider generation. Failed requests no longer displace useful decoded terrain. Preserve cache TTL, byte limits, highest-available resolution and RF validity gates. Count completed admissions.
- Archive all 66 build-171 run summaries and compressed source hashes. Preserve collision, rendering and benchmark matrix configuration.


## [0.21.35] - 2026-12-18

### Bounded geometry reuse, terrain worker and production qualification (+171)

- Preserve build-170 collision acceptance and archive all 66 reference runs with exact export hashes. Add a conservative secondary global ECEF index for a complete depth-four BVH cut of large resident desktop meshes; retain mesh-level fallback and existing coverage gates.
- Reuse protected desktop structure CPU meshes across recreated tile objects only with byte-identical source and frame, fresh commit and load. Allow up to 1 MiB source proof within existing CPU/deferred budgets; never make unloaded meshes authoritative.
- Share foreground RF terrain jobs independently of the resident LRU, cap admitted jobs at eight across overlapping profiles and defer optional warming while foreground I/O is active. Keep actual position, freshness, resolution and authority requirements. Distinguish tagged live terrain requests in provider diagnostics.
- Offload exact Swiss LN02 quantized vertex height conversion to a bounded desktop worker with synchronous fallback and shared same-object conversion. Preserve original quantized geometry and corrected bounds; package the worker with native assets. No changes to requested SSE, visual cache ceilings or mobile budgets.
- Avoid unnecessary far procedural tint work and reject impossible tunnel portal matches earlier. Reduce diagnostic sorting and temporary command arrays; measure collection, resource and bounded command-scan overhead. No private Cesium draw-command rewriting.
- Allow two pending desktop obstacle model chunks with one new admission per frame, retaining scheduler gates and strict readiness; add eligible-model readiness breakdown. Add opt-in `FPV_SWISS_QUALIFICATION` aggregating Swiss datum experiments, not production approval. Retain existing flags and shadow-only native RF. Full Acro v10 and urban v7 matrices remain available.


## [0.21.34] - 2026-12-17

### Bounded runway recovery and streaming/RF stability (+170)

- Distinguish a known blocked final corridor from an exhausted planning traversal budget. Hold the stand-off, retry budget stops on subsequent validation intervals (at most eight failed attempts), and retain the original contact and impact criteria. Share a synchronous, conservative native LOD shortlist across each straight corridor's subsegments; no cross-frame geometry snapshot reuse.
- Keep motion request culling active through quiet moving windows; release after three stationary or five low-pressure windows. Preserve target SSE and cache ceilings. Record both hysteresis counters.
- Publish exact high-speed poses at the existing 120 ms minimum interval even below the displacement gate; use a 200 ms cadence for fast vertical movement. Include already-consumed horizontal and vertical profile drift when deciding whether to coalesce RF work. No changes to RF freshness, resolution, timeout or authority.
- Preserve full benchmark matrices, version Acro v9 and urban v6, and archive 66 build-169 runs with source hashes. Real-device render/RF and geographic qualification remain outstanding.


## [0.21.33] - 2026-12-17

### Native runway qualification and live RF recovery (+169)

- Use a separate bounded native-geometry planning sweep instead of the 1 ms runtime collision probe. Report partial/missing geometry and budget stops; reject known obstructions or exhausted traversal budgets without treating resident geometry as complete geographic coverage.
- Screen the initial 12 m of high-speed approaches on three parallel lanes; settle pose, speed and yaw at the stand-off before releasing the measured final acceleration. Recheck the launch envelope after transit. Retain the exact contact and velocity acceptance rules and the complete Acro matrix.
- At speeds of at least 30 m/s, keep the 120 ms moving-pose floor even under high recent terrain latency. Allow an early, rate-limited cancellation of materially obsolete near-field terrain requests only when no previous observation is fresh, the latest pose is recent, and the existing drift threshold is exceeded. Preserve the 4 s hard moving deadline, terrain detail and freshness limits. Retry optional tile warming in quiet intervening frames with existing scheduler and two-tile admission caps.
- Count completed RF outcomes beyond the 64-request history and export measurement-window deltas. Version Acro as v8 and urban as v5. Archive 66 build 168 runs with hashes. Leave rendering SSE, cache ceilings and production collision/RF authority unchanged.


## [0.21.32] - 2026-12-17

### Reachable native surfaces, shared streaming headroom and phase diagnostics (+168)

- Before roof/deck benchmark planning, sweep the validated resident CPU geometry for the first contact along the descent. Promote only a known horizontal same-tile surface and replan at its centroid; recheck before the final approach. A budget-stopped traversal supplies no first-face claim. Do not equate parallel offset surfaces or relax existing contact/speed criteria.
- Cache a compact depth-four BVH partition index for large native meshes, retaining traversal order and positive-only authority. Preflight desktop native structure declarations before dispatch; defer eligible extended meshes until protected and keep the existing 600,000-element and byte limits.
- Permit quality/balanced desktop structures to borrow up to 64 MiB from unused building cache growth allowance under sustained pressure; reclaim when building headroom is needed. Keep the combined base cache ceiling, requested SSE and mobile/CPU budgets. Record bounded tile identity reload and rapid-reload counts, including unidentified loads/history evictions.
- Fade synthetic untextured building tint from 350 to 650 m, retaining near detail, source textures, geometry and portal clipping. Observe per-tileset CPU update callbacks, the update-to-render gap and bounded command-pass counts; no per-layer GPU attribution or Cesium command rewriting.
- Record RF transport, queue, terrain/profile and publication timing, and bounded per-run request history. Preserve RF authority/freshness policies. Report missing model readiness and layer partial reasons without relaxing infrastructure criteria. Version complete matrices as Acro v7 and urban v4. Archive all 66 build 167 runs and source hashes.



## [0.21.31] - 2026-12-17

### RF browser regression fixture and analyzer cleanup (+167)

- Give the Chromium live-terrain smoke test monotonically increasing analysis IDs independent of batch sizes. The previous fixture sent ID 26 after 511 in the same generation, correctly triggering the build 166 stale-request guard. Explicitly verify stale rejection without terrain I/O, cache reuse with a newer identity and sequential refinement under an unchanged identity. Add a corresponding Node regression covering generation rollover. Preserve production RF supersession, deadlines, cache and physics policies.
- Resolve the two reported Dart analyzer infos (null-aware map entry and braced conditional). Keep both complete benchmark matrices and all build flags unchanged.


## [0.21.30] - 2026-12-17

### Bounded RF requests, hierarchical native geometry and collision evidence (+166)

- Give moving live RF calculations a bounded 4 s controller budget and 3.5 s renderer terrain budget; supersede materially obsolete in-flight rays without cancelling unrelated commands. Preserve freshness, spatial and terrain-quality requirements; report request outcomes and active age. Bound shared native tile/fallback requests independently.
- Index validated native geometry in hierarchical 64/256/1024/4096 m ECEF cells using transformed mesh AABBs; conservatively retain unknown bounds. Reject disjoint BVH partitions before traversal and report broad-phase costs separately. Preserve positive-only native authority.
- Prioritize the matching GPU tile during CPU sweeps. Align GPU contact tolerance only when that tile has actually been tested by the CPU; otherwise retain the existing fallback. Verify adjacent coplanar target faces only with a shared edge, matching planes and real swept contact evidence. GPU evidence remains distinct.
- Broaden and terrain-screen structure targets and approach variants before detailed corridor checks. Add bounded header declaration preflight and permit up to 600,000 vertices/triangles only for eligible protected desktop native structures, within existing byte/reservation limits.
- Apply hysteretic movement-sensitive request culling under measured tile churn for eligible native structures and lower desktop building profiles. Keep requested SSE, memory limits, complete benchmark matrices and compressed exports. Archive source-hashed build 165 results; geographic and device qualification remains open.


## [0.21.29] - 2026-12-16

### Lossless benchmark recovery, geometry identity and streaming efficiency (+165)

- Native diagnostic export automatically uses JSON.GZ above the 32 MiB raw-file limit; explicit compressed export and bounded decompression for app/CLI comparison are available. Keep all recorded samples and the existing schema, with a 128 MiB decoded ceiling and 32 MiB compressed ceiling. Save the latest completed-case checkpoint locally outside the measured interval; recover/delete through the developer menu. Web keeps its original limits.
- Qualify exact-index and geometrically equivalent native CPU contacts separately using a canonical millimetre vertex signature, same tile and 2 cm centroid tolerance. GPU proximity remains unverified. Broaden native structure target sampling and cheaply reject infeasible terrain endpoints before full corridor planning. Keep both full matrices, three-repeat workflows and all physical acceptance thresholds; version the changed matrices.
- Index resident native CPU geometry spatially, avoid unnecessary admission sorts, and permit bounded desktop near-tile decoded reload reuse only after exact source-byte/frame match and fresh commit/load. Preserve source/portal/LOD gates and positive-only authority. Distinguish source, declared geometry, BVH and reserve size failures.
- Suppress speculative building sibling loading under quality-mode movement or memory pressure without lowering the requested SSE; skip procedural facade masks where the existing distance fade is exactly zero. Preserve profile memory ceilings. Move native RF shadow evaluation out of the authoritative publication path, cancel superseded/expired jobs, and publish urgent moved poses within the existing 120 ms floor. Retain all RF validity requirements.
- Export matching-generation streaming deltas per measured flight and simulated second. Geographic collision, RF continuity, checkpoint behavior and actual frame-rate gains still require native device validation.


## [0.21.28] - 2026-12-16

### Protected flight corridors, urban streaming and contact qualification (+164)

- Archive source-hashed build 163 Wassen and Bern matrices. Keep all nine Acro cases in the developer menu; remove individual-case UI selections and add a complete four-profile urban streaming matrix with separate warmup and measurement for each profile. Version the Acro matrix to v4; use production visual structure budgets rather than the old fixed 16 MiB setting.
- Increase independent official Swiss desktop visual building and structure cache ceilings with sustained pressure adaptation and quality-mode sibling loading. Add profile-dependent CPU active/deferred caps per native layer and protect resident flight/approach corridor geometry against unrelated eviction. Preserve mobile budgets, source and portal gates, bounded worker concurrency and fallbacks.
- Permit up to 400,000 vertices and triangles for eligible desktop header-corrected structure geometry; partition large BVH construction into bounded spatial subtrees with a shared vertex pool and validate the entire FPC1 before publication. Keep the 16 MiB source cap and reject unsupported/oversized geometry.
- Recheck actual climb/transit/descent corridor against available collision geometry and require target revalidation before final approach. Include bridge support side in plan reuse, record terminal collision counters and distinguish exact CPU identity from plausible nearby GPU ray evidence. Improve terrain-course turn guidance and measure the complete turn including east phase without lowering the threshold.
- Keep urgent RF wakeups responsive to changed pose urgency and avoid coalescing when estimated turnaround exceeds spatial limits. Reuse an exact matching in-flight predictive terrain request when foreground sampling needs it. Preserve validity limits, highest-available terrain and native RF shadow authority. Live performance, coverage and geographic collision qualification remain open.


## [0.21.27] - 2026-12-16

### Urban building residency, resilient Acro diagnostics and RF backpressure (+163)

- Preserve the pilot-reported benchmark sites and source-hashed build 162 results. Wassen is the automated alpine reference; Göschenen is the manual contact reference; Bern Altstadt is the urban reference. All three build 162 matrices stopped during the terrain-following course before any contact case ran.
- Split detailed benchmark evidence across bounded renderer replies, retain exact ordered terrain probe heights in a compact versioned report, revalidate cached course plans, and return a correlated error for oversized replies without increasing the bridge frame limit. Export partial measurements and sanitized failure categories; continue individual Acro scenarios after successful cleanup, but stop on renderer/terrain change, cancellation or cleanup failure. Add a single-case selector alongside the nine-case matrix.
- Increase independent official Swiss desktop building visual-cache budgets, retain the chosen quality/SSE during flight, and adapt to sustained memory/SSE pressure or moving tile churn. Keep mobile and low-memory policies conservative, use a reduced cap when device memory is unknown, and preserve the existing legacy comparison flag. Do not alter native CPU mesh budgets, provider qualification or other layer tuning.
- Export tile load/unload rates, cache occupancy/growth/caps, and distinguish global vertical quarantine from tile failure. Bern's build 162 building SSE reached 137.10 at a requested 24 with a 32 MiB cache; partial structure status did not establish a local bridge defect.
- Coalesce intermediate RF poses using measured latency and limit accelerated query scheduling only while a previous verified observation remains fresh. Keep existing urgent recovery, spatial/age validity and native RF shadow authority. Live desktop/mobile, geographic collision and RF qualification remain open.


## [0.21.26] - 2026-12-16

### Reproducible contact evidence, terrain-following Acro and motion RF (+162)

- Preserve build 161 source-hashed Acro results: three identical elevated speed courses at 50.0556 m/s, no verified native target contact, two unexpected slow contacts and three fast runs without a feasible approach.
- Record actual production contact source, native tile/triangle/vertex signature and world position, or generated bridge support identity. Separate native CPU, native directional ray and rendered-depth evidence. Verify the chosen geometry at actual contact instead of an independent follow-up sweep; reject unrelated contact and insufficient measured impact speed. Keep manual collision decisions unchanged.
- Expand the speed matrix to nine cases: elevated and terrain-following courses, slow/fast building and structure walls, horizontal building and structure faces, and generated bridge support. Diversify deterministic targets and oblique approaches; estimate runway from configured available thrust and acceleration, prioritize resident geometry along the selected corridor, and report bounded search failure reasons. Horizontal structure faces are not semantic bridge classifications; generated supports are not surveyed native piers.
- Add terrain-following course planning with six heading candidates, sampled terrain envelopes and measured AGL limits. No guaranteed route in difficult terrain. Preserve actual Advanced flight dynamics and explicit not-exercised outcomes.
- Record endpoint-only RF publication evidence, vertical pose/range and phase counters. Increase movement-driven pose telemetry cadence within the 120 ms floor, schedule for vertical drift and reuse complete identical horizontal terrain profiles with recomputed aircraft altitude; preserve freshness bounds and incomplete-path rejection. Native RF crossings remain diagnostic shadow evidence, not material attenuation or failsafe authority.
- Improve deferred geometry eviction and restoration priority without increasing the 48/24 MiB managed per-layer budgets. Keep original provider gates and build flags. Live device and geographic qualification remain required.


## [0.21.25] - 2026-12-16

### Native geometry admission, speed Acro diagnostics and offline survey anchors (+161)

- Preserve build 160 live reference: 105 building CPU contact queries, 54,810 tested building triangles, zero tested structure triangles, 1,662 GPU structure contact queries and ten unclassified structure worker failures. Pilot reports successful bridge/building contacts and bridge/tunnel passages; individual geographic contact identities remain unknown.
- Prioritize near native CPU geometry with a bounded view-direction bonus, admit two pending structure header jobs on desktop when capacity permits, preserve vertex priority, and retain a bounded deferred working set. Retry still-loaded input and restore parked validated meshes without network work; require unchanged tile identity and transform. Track deferred/restored counts and bounded worker failure categories. Preserve original aggregate managed byte caps (48 MiB desktop / 24 MiB mobile per layer), existing collision fallbacks and provider qualification gates.
- Add a dedicated Acro matrix with a 50 m/s guided Advanced physics speed course, curved turn, reverse and braking, 3 m/s slow native contact, and 50 m/s fast native contact. Choose deterministic candidate faces and terrain-checked two-sided approaches, confirm the selected source triangle on actual production contact, record real impact speed and accepted RF publications, and require consistent warm/measured plans. Missing targets, incomplete execution and changed plans cannot be counted as verified. No pose playback or forced collision.
- Add experimental line-only RF crossing evidence from the same resident native BVHs during the speed matrix, with bounded query costs and explicit incomplete coverage. Do not alter live terrain link authority, attenuation, failsafe or existing RF matrices.
- Add offline exact-point REFRAME evidence bundles and explicit scenery conversion recipe support, with digest, provenance and exact anchor identity validation. This is not arbitrary-point offline geodesy or a ScanManager exporter. Geographic/device qualification and full production RF integration remain open; no new build flags.



## [0.21.24] - 2026-12-16

### Deterministic native collision integration regression (+160)

- Use a deterministic clock in the native portal/building/structure collision integration fixture instead of retrying against the real 1 ms deadline. Preserve the actual BVH traversal, production time and work caps, positive-only contact policy and all existing geometry assertions.
- Explicitly simulate deadline exhaustion for both native layers, require an unknown contact result rather than a clear-space claim, and verify recovery on the next query. No production collision logic, runtime budgets or build flags changed.


## [0.21.23] - 2026-12-15

### Local native collision authority and structure contacts (+159)

- Preserve build 158 source-hashed live evidence: 168 building meshes published but all 9,156 building CPU queries unavailable, zero triangle tests and six tunnel apertures in all 76 active samples. The previous global portal gate explains the bypass; per-contact bridge classification was not recorded.
- Scope the portal exclusion to the aircraft's full swept sphere against conservative oriented, grade-aware aperture bounds. Preserve the fallback inside possible clipping volumes and for malformed apertures, stale or foreign shaders, style, clipping, replacement and regional terrain gates. Distant portals no longer disable every native CPU query.
- Enable positive-only, bounded native structure swept-triangle contacts from the already validated, identity-matched resident CPU meshes under the existing national experiment. Apply the same geometry path to road and railway decks without artificial solid envelopes. Preserve GPU fallback on missing/incomplete geometry, pier/obstacle/tunnel paths, RF and provider production gates. Reuse successful structure workers and their local Draco decoders while keeping the existing admission budgets and vertex priority.
- Stop bounded CPU sweeps at a confirmed positive, without spending time refining an unused contact fraction. Add separate structure contact and building/structure bypass-reason counters, and full-segment, high-speed, portal-locality, open-gap, source lifecycle and worker reuse regression tests. No new build flags; live road/rail and mobile qualification remain open.



## [0.21.22] - 2026-12-15

### Native building CPU contact pilot (+158)

- Preserve source-hashed build 157 manual and geographic RF evidence: 25 confirmed directional latches, 5,433 held sweep contacts and 26 invalidated unconsumed rays; the initial building contact remains unreliable. The structure-only CPU shadow tested zero actual triangles in the manual recording. Keep the 5/10 km RF layer verification gaps explicit.
- In the existing national Swiss building-datum experiment, capture static native b3dm and GLB geometry from corrected official `20261116` headers into a separate bounded worker/BVH registry, without changing native render bytes or applying a second height conversion. Prioritize nearer captures and reuse the successful building worker and its local Draco decoder. Publish only after native tile load and validated geometry; invalidate on content/transform change or unload.
- Use positive, bounded two-sided CPU swept-sphere contacts in each physics step for available building meshes, independent of GPU support and diagnostics. Keep the directional/height fallback for missing or incomplete geometry. Permit monotonic escape from initial overlap; omit native CPU building authority when replacement, clipping, portal or unqualified shader/style state could disagree with the source triangles. Keep structure CPU shadow, pier/obstacle paths and RF authority unchanged.
- Separate CPU building contact counters and directional acquisition failure reasons. Do not cancel a directional probe solely because unrelated terrain/obstacle revisions changed after the physics frame. Add synthetic native b3dm/GLB worker, priority/lifecycle, open-space, repeated contact and Advanced/Legacy physics regressions. Real provider building coverage, performance and device acceptance remain open; no new build flags.


## [0.21.21] - 2026-12-15

### Sustained native model contact response (+157)

- Preserve the source-hashed build 156 Windows evidence: 11 accepted native directional hits, eight contacts, and confirmed pier/facade stops. Record roof and deck penetration under sustained input as a remaining live defect.
- Keep an actually consumed directional contact as a source-validated local point across subsequent fixed physics steps. Retain the positive point through age/selection changes while the same visible, ready content and transform remain resident; release on source invalidation, retreat beyond local range, flight reset or disable. Block only inward sweeps within the collision radius plus 5 cm; allow retreat and tangential movement. Do not fabricate a plane or a bridge volume.
- Avoid new GPU reads during repeated inward contact, preserve the bounded fresh-ray acquisition and one-shot uncertain height fallback elsewhere, and rate-limit repeated CPU-shadow comparisons. Admit small nonzero approach sweeps so acceleration after a stop can still request a ray. Expose held-contact and release counters separately from new contact acquisition.
- Add sustained thrust, source lifecycle, escape and real Advanced 60/120/240 Hz physics regressions; extend actual Cesium fixture checks. Initial ray acquisition, native CPU authority, exact LOD coverage and device acceptance remain open. No changes to the confirmed pier/obstacle collision algorithms, datum gates, RF or build flags.


## [0.21.20] - 2026-12-15

### Native model and bridge pier collision recovery (+156)

- Preserve build 155 source-hashed Windows evidence: the enabled native-depth path made 520 reads but never exposed a cached result in active snapshots, with 501 residency invalidations and zero reported GPU contacts; the separate obstacle CPU path produced 910 positive queries. The native structure CPU shadow reached 170 header candidates but still tested zero triangles.
- Add bounded deferred directional positive GPU contacts for loaded native building/structure features, with exact current content identity, selected tile, unchanged transform and replacement revision checks before consumption. No raycast in the physics loop, no cached clear-space claim, no inferred walls from top heights; retain the existing deferred height fallback. Skip an extra height read after an accepted or slow ray. Distinguish building and structure ray hits/contacts in diagnostics.
- Add CPU swept-volume collision for the published 12-sided synthetic bridge support prisms, using the existing canonical WGS84/ENU placement and a conservatively radius-expanded volume. Ignore hidden, pending, disabled or removed supports; preserve open space between piers and the existing obstacle/tunnel/scenery collision paths.
- Keep native CPU structure shadow observational, provider precision gates, RF policy and build flags unchanged. Add deterministic source lifecycle, directional cache and pier regressions, and extend the actual Cesium browser fixtures. Live coverage and performance acceptance remain open.



## [0.21.19] - 2026-12-15

### Native header-corrected structure CPU shadow (+155)

- Preserve source-hashed build 154 Windows evidence: 2,233 shadow observations but no triangle tests, fully sampled comparisons or CPU hits; 12 native depth contacts. Keep collision and RF decisions unchanged until actual geometry coverage is demonstrated.
- Capture eligible pinned `20260520` Swiss structure b3dm content already corrected by a rigid or affine header matrix. Preserve original render bytes and the exact corrected native transform; optionally decode only Draco positions and triangle indices using the bundled Cesium decoder in the CPU worker. Build and validate the same tile-local ENU FPC1 mesh, reject unsupported static layouts or exceeded precision/work limits, and publish only on matching native residency.
- Keep the existing CPU budget and one active job. At most one pending header job, with a pending slot and half of accounted payload budget reserved against header admission; prioritize vertex-corrected jobs in the queue. No additional provider downloads, no mandatory CPU decode for rendering, no new CDN or production approval. Raw header geometry remains an observational subset, including when LOD or other layers differ.
- Export header-specific residency, failure, deferral, decode wall time and shadow triangle/contact counters. Extend real local Draco worker and native browser regression fixtures (synthetic constant grid to exercise the header path, not geographic qualification). The 2 cm encoding and 10 cm combined approximation gates remain in force.


## [0.21.18] - 2026-12-11

### Native structure CPU shadow contact comparison (+154)

- Preserve the source-hashed build 153 Windows recording summary: 28 published CPU jobs, zero CPU or render mesh failures, peak 10 resident CPU meshes and 11.22 MiB accounted payload; no production approval.
- During performance diagnostics, compare the existing rendered-depth collision decision with an observational swept-sphere query against selected, ready, transform-matching native CPU structure meshes. Limit ordinary sampling to once per 100 ms (also sample positive depth contacts), at most 512 selected tiles, 1024 BVH nodes, 256 triangle tests and a cooperative 2 ms deadline. Report partial, missing and budget-limited coverage explicitly. Never change flight collision decisions or infer clearance from this subset; the GPU result is not a same-feature ground truth.
- Separate worker extraction, BVH building, validation and total turnaround timings. Add real worker, ECEF/ENU sweep, budget, cancellation and observational-only regressions; extend the mandatory native browser regression. Keep all existing RF and datum/production gates.

### Native structure CPU worker and residency shadow pilot (+153)

- Extract the exact final corrected b3dm render bytes (including cached outputs) in a dedicated local worker, apply the captured source/RTC/node/axis and local ENU frames, build the shared deterministic FPC1 BVH and validate before transfer. No second height conversion or Draco decode, no change to rendering or existing collision/RF decisions.
- Register CPU geometry only for marked vertex-corrected structure contents, after native import and tileLoad. Bound source/output payload accounting to 48 MiB desktop / 24 MiB mobile, at most four/two pending jobs, one active worker. Defer CPU admission without rejecting render content; cancel on unload, failure, replacement or disposal. These are payload budgets, not total JS heap or GPU budgets. Native affine/header-corrected contents remain outside this shadow pilot.
- Expose per-layer nativeCpu counters in scene stability and performance exports, and require matching native tile identity and transform before any internal CPU access. Validate real worker transfer and cancellation using a Node worker thread, compare worker extraction with all eight existing offline captures, and extend the mandatory native browser regression. No coverage or production approval.

### Native structure CPU geometry pilot and build 151 live evidence (+152)

- Capture the final render-encoded structure vertices and indices in an optional tile-local ENU CPU geometry output of the existing b3dm correction kernel. Preserve every triangle, require combined render/CPU precision within the existing 2 cm and 10 cm budgets, and leave the default render path unchanged.
- Extend the offline structure replay CLI with `--collision-output` to build a deterministic FPC1 BVH, validate it with the existing scenery parser, and record its local frame, source/output hashes and error bounds. Eight real provider fixtures match the byte-identical render-only output and independent vertex/triangle reconstruction; CPU sweeps and both RF frequencies agree with flat all-triangle reference queries. No runtime collision or RF registration yet.
- Preserve source-hashed build 151 benchmark summaries: both consecutive Windows recordings report zero mesh queue rejections and mesh failures with four-slot admission; active imported scenery is exercised in the second recording without incomplete traversal. No production, mobile, native triangle collision or full flight continuity approval.

### Native structure request backpressure (+151)

- Reserve four marked structure-content requests before fetching in the pinned Cesium 1.145 request path; defer via native scheduler semantics instead of marking queue saturation as terminal geometry failure. Keep the existing serial converter, 16 MiB source cap, 64 MiB queue guard and all transform budgets. Release reservations on settlement or scheduler decline; leave ordinary content unchanged.
- Expose bounded mesh admission counters in performance exports and scene stability diagnostics. Archive a derived, source-hashed build 150 desktop summary (24 Acro runs and a separate free-flight recording); no raw coordinates or full logs added. All CPU evidence and production gates remain unchanged.
- Add actual pinned Cesium request-path regression with simulated transport/factory completion, cancellation, scheduler refusal and failure. GPU and device acceptance remain separate.

### Renderer RF and benchmark evidence attribution (+150)

- Separate optional HUD diagnostics from the actual renderer RF monitor state; expose pose availability, observation identity/reason, manual training override, and cumulative scenery evaluations and continuation counters. Keep legacy diagnostic `enabled` semantics for compatibility.
- Export a bounded renderer-owned `radioRenderer` snapshot separately from the Dart terrain/profile `rf` diagnostics. Include per-band completion and work counters; distinguish absent observations from zero work. Record start/end snapshots for active physics benchmarks and include application build number in exports.
- Include bounded per-layer vertical transformation and residency counters, with a separate observed tile failure flag. Preserve the existing conservative partial-layer verification and production gates. Archive a derived desktop benchmark summary with source hashes; no raw routes, URLs or full logs added. No changes to RF decisions, collision geometry or cache budgets.

### Moving live RF snapshots and native depth residency (+149)

- Resume pending scenery RF work between live terrain publications, retaining the exact captured ray, ID, original age and expiry. Allow at most eight additional timer slices, 16 ms apart, within 160 ms, with 2 ms BVH deadlines per band. Account for work in the infrastructure scheduler and do not rebuild unchanged Fresnel overlays. Cancel on newer results, flight/mode/station/provider/catalog changes, missing datum conversion or more than 10 m of live pose drift; never reuse an old ray as a new position or promote incomplete clear coverage. Keep the existing RF model and failsafe thresholds.
- Revalidate native depth-cache residency at both the sampled point and the proposed contact point; discard on changes and disallow sideways transfer when the original selection identity is unknown. A fresh positive native depth result at its own position remains an approximate contact, never a proof of complete coverage. Use latitude-aware 10 m padding around quarantined infrastructure regions. Expose read-only probe diagnostics in `FPVManager.nativeModelCollisionObservation()`.
- Add deterministic moving-publication, supersession, expiry, regional height, bounded work and real bundled FPC regression tests; preserve previous mesh evidence and all experimental provider flags. Native shared triangle collision/RF, actual flight continuity and device acceptance remain open.

### Round tunnel sections and explicitly oriented open galleries (+148)

- Preserve mapped `tunnel:shape=circular` as a distinct round profile, with sixteen arc facets and a flat road invert. Independent width/height estimates form an ellipse unless their radii match; shared ring geometry drives rendering, collision, local containment and junction openings. Keep the 96-section and 8k indexed-position budgets; retain rectangular and vaulted behavior.
- Use the round section in CPU portal planes, slope-aware GPU aperture, local flight corridor and approach clearance without clipping the upper/lower rectangular corners. Extend explicit closed section imports and the Flutter preparation command to accept circular profiles.
- Add version-1 section imports for `covered-way` / `gallery-left` and `gallery-right` with explicit orientation. Omit the open side and its stripe in both visual and physical meshes; no tunnel spawn or terrain exemption. Ordinary FPV collision remains opt-in as for other imported models. No automatic side inference from OSM covered/avalanche-protector tags; no generated index changes.
- Extend advisory clearance for the new profiles to use their actual section edges. Add regression tests for crown, invert, open/closed sides, portal clipping, maximum section count and unchanged source classification. Production datum flags and completed infrastructure evidence are unchanged.

### Nationwide CPU evidence complete and incremental scenery RF (+147)

- Preserve the last four user-supplied failure-only reports byte-for-byte; verify all six remaining large Draco tiles passed captured-header CPU replay and all 570 candidates have historical passing records. Keep renderer, collision, independent datum and device approval separate; no runtime admission or experimental flag changes.
- Resume exact RF rays across work slices in resident FPC and building-proxy BVHs, retaining node stack, leaf cursor and raw crossings. Keep direct intersections ahead of Fresnel and retain incomplete state on deadline, missing geometry or hard crossing cap. Reuse up to four exact local rays per mesh with weak ownership; no position rounding, reuse across changed geometry or new failsafe thresholds.
- Yield between up to 16 cooperative slices for a fixed route ray with cancellation and catalog revision guards; live observations reuse only identical rays. Report pending/reused traversals and per-slice work. Add deterministic small-budget regressions and a bundled FPC replay benchmark.

### Bounded large Draco meshes and complete CPU evidence inventory (+146)

- Permit up to 200k vertices only for fully Draco-compressed static tiles (including subdivided output); retain the legacy 100k vertex limit for uncompressed/mixed layouts, the 200k triangle and 16 MiB byte limits, serialized conversion, 16 MiB cache, 100 m maximum edge and 10 cm / 2 cm accuracy limits. Preflight cumulative declared decode counts and byte allocation before worker invocation; remove an unused ECEF scratch array. This is an experimental resource tier, not a mobile performance approval.
- Replay both newly provided large original 20260520 tiles with captured headers and verify all original vertex positions, feature IDs, face identity, material/node metadata and output hashes. Report the active vertex limit, large tile count, peak per-tile vertex count and output byte count separately from process memory.
- Preserve the remaining seven nationwide batch reports and two retry reports byte-for-byte; merge exact inventory-linked CPU evidence without counting retries twice. Across historical reports and five local regression replays, 564 of 570 candidates have a passing CPU record, six remain rejected by previous resource limits, none untested. This is not a fresh run of all 570 tiles or proof of renderer/collision/datum approval. Add an evidence summary CLI with verified retry parent hashes and exact captured-header replay checks. No change to production flags, offline indexes or accepted bridge geometry.

### Draco categorical feature identity recovery (+145)

- Recover float `_BATCHID` using the pinned Draco worker's original GENERIC quantization codes, integer origin/range and unique integer preimages (step strictly below one ID). Verify dequantized values, matching triangle topology and single-feature faces; reject ambiguous, invalid or unsupported encodings instead of widening a fixed tolerance. Preserve all geometry/resource budgets.
- Add three previously failing original 20260520 b3dm fixtures with captured header regions, source/output hashes and independent quantization-code regressions. All three now pass CPU replay; browser and independent datum approval remain separate.
- Retain the next 128 user-supplied CPU replay rows (114 accepted, twelve ID failures, two geometry-budget failures) without rewriting their history. Add ID quantization step/recovery counters and record the transform method and decoder metrics in new batch reports. Add exact-inventory, failure-only batch retries with original report hashes and explicit indices; report declared vertex/triangle counts on budget rejection. No changes to production flags, offline indexes or the accepted Ganter bridge geometry.

### Native Draco browser regression and provider diagnostics (+144)

- Fix the single-content browser fixture's zero global geometric error: the pinned Cesium traversal skips such roots before requesting content. Use real captured 20260520 header regions and the production scene loader over local fixture HTTP, with a positive tileset error, zero leaf error, native worker, lifecycle events, UUIDs and ray-pick checks. The browser test remains mandatory; GPU acceptance requires a successful CI/local run.
- Preserve the original 570-entry inventory and first 20 CPU replay results (17 accepted, three rejected by batch-ID validation). Test actual captured headers for the three available native meshes; allow only a bounded Draco source height-envelope overrun up to 0.9 m (observed cableway overrun 0.803 m), verify the corrected encoded vertices remain inside the existing expanded envelope, and retain the 10 cm chord and 2 cm encoding limits. Record source height overrun separately.
- Keep the 0.01 batch-ID normalization tolerance; report the actual invalid decoded values and deviation statistics instead of guessing feature identity. The three newly rejected source meshes still require review.
- Distinguish upstream HTTP failures, timeouts, unavailable network/queue, invalid responses and cache misses in the web offline transport. Preserve bounded retry behavior for transient terrain failures; do not immediately retry known missing/unsupported resources. No changes to the previously qualified geometry, bridge/tunnel indexes, or production flags.

### Infrastructure qualification inventory preview (+143)

- Expose the complete bounded deferred swissTLM3D mesh inventory (captured source URI, header path, region, accumulated matrix, declared/runtime up axis, observed SHA-256 and per-job lifecycle state) without requesting content. Distinguish never-requested jobs, pending jobs, failed jobs, factory acceptance, historical readiness and actual residency.
- Refuse local collision depth-cache reuse in overlapping deferred mesh regions until native content is resident; invalidate reuse again on unload or unknown coverage. Do not equate this conservative check with complete RF/collision qualification. Reject changed source bytes for an already observed URI in the pinned edition.
- Add an explicit sequential batch CPU replay CLI for captured mesh inventories, with bounded ranges, optional downloads, source/output hashes, per-tile reports and no evidence overwrites. CPU success does not approve provider datum or native renderer/collision behavior.
- Build 142 live report: two attempted provider meshes decoded, transformed, accepted and reported resident; 92,214 vertices, 9,384 subdivision vertices, maximum reported bound 0.06403818117709059 m, no mesh failures. Remaining 568 candidates were not attempted in that snapshot. Production flags and previously generated indexes remain unchanged.

### Native Draco mesh compatibility preview (+142)

- Reuse the local Cesium 1.145.0 Draco 1.5.7 worker/WASM for static swissTLM3D b3dm content; materialize decoded attributes and indices, restore unambiguous near-integer batch IDs, and preserve embedded texture bytes, UVs and feature tables.
- Refine overlong decoded triangles within unchanged 100k vertex, 200k triangle, 16 MiB, 100 m edge, 2 cm encoding and 10 cm chord budgets. Three original edition 20260520 tiles now pass offline correction with derived test bounds; actual source-header/renderer qualification remains pending.
- Track decode, transform, factory acceptance, native content readiness, residency, cache hits and precise failure stages separately. Include original region/matrix/axis in failure records. Reuse up to 16 MiB of corrected bytes in a per-experiment SHA-256 keyed memory cache; bound pending source work.
- Preserve the original 29-point Ganter profile and replay seven simulation-only supports. Add native mesh fixtures, real browser smoke test, offline CPU benchmark, exact-URI CLI replay, and release checks for all local Draco worker dependencies and WASM.
- Keep provider production approval and experimental flags unchanged until live, independent geometry, collision and platform acceptance.

### Infrastructure mesh correction and urban stability preview (+141)

- Defer eligible 20260520 swissTLM3D affine-budget b3dm content to a viewer-scoped, bounded vertex correction before native Cesium import. Preserve feature/batch data, transforms and indices; correct positions/normals/tangents, verify source bounds and conservative chord error; keep pending/failed or unsupported content quarantined. Add offline single-content replay CLI and mesh diagnostics. Not a production provider approval.
- Use seven documented Ganter bridge span stations for the exact observed OSM axis and native UUID, admitting simulation-only supports only after three coherent UUID-matched deck samples. Preserve generic structural exclusions and mapped support priority, expose candidate rejection details.
- Extend experimental desktop building cache growth for sustained stationary load/unload churn at high occupancy on devices reporting >=8 GiB RAM, capped at 256 MiB. Keep existing nominal and mobile budgets. Add compact timed scene sampling and non-null lightweight bridge diagnostic status.
- Expose actual WMTS capabilities format/style/time compatibility checks; permit same-layer advertised current REST WMTS templates with conservative host, matrix and format checks, retaining WMS and geographic coverage safeguards.
- Preserve original bridge/tunnel indexes and Swiss qualification grid; add build 140 infrastructure and Ganter OSM evidence and regression tests. Real native mesh, bridge, urban rendering, RF, mobile and production acceptance remain pending.

### Infrastructure completion and scene stability preview (+140)

- Extend the explicit nationwide swissTLM3D experiment to certified affine corrections for geographic content up to 60 km, with bounded cell work and the existing 10 cm displacement approximation limit. Quarantine rejected content without deleting valid descendant headers; unsupported manifests fail the experimental infrastructure load instead of publishing raw geometry. Recorded infrastructure header evidence: 47 of 64 prior skips corrected, 17 quarantined; not a full provider or mesh qualification.
- Carry OSM route identity and structural type through native bridge discovery, suppress redundant inferred OSM piers on matching native spans, and retain source-validated profiles during cache growth. Add console-only offline axis lookup and UUID-matched multi-point bridge observations. No invented absolute deck height or surveyed pier claims.
- Experimentally increase desktop scene cache budgets with bounded sustained-pressure growth; preserve conservative mobile/low-memory budgets. Use larger bounded building header groups (512 nodes) to reduce artificial external boundaries, with legacy and wide-group comparison flags. Add resident/selected tile, load/unload, SSE, cache and header diagnostics. Quarantined infrastructure invalidates local collision residency reuse; missing geometry remains incomplete.
- Match linked Web Mercator matrix-set aliases by supported CRS, and avoid SWISSIMAGE network requests for fully disjoint tiles using a conservative regional envelope even without WMTS metadata. Keep intersecting boundary tiles and existing WMS fallback.
- Add original 20260520 infrastructure diagnostics, synthetic Zurich header stress benchmark and regressions for bridge identity, coverage, cache hysteresis, hierarchy and collision residency. Generated Swiss bridge catalogue, existing qualification evidence and height grid remain untouched. Live visual/functional release acceptance is pending.

### Provider robustness and offline infrastructure preview (+139)

- Expand verified structural Cartesian box nodes with official external JSON references without translating their content twice; keep unsupported direct Cartesian geometry and mixed hierarchy guards.
- Defer uncertain Swiss satellite XYZ requests while bounded capabilities metadata is loading; remember rejected HTTP 400 tile coordinates and retain same-layer WMS fallback.
- Add ODbL Swiss offline bridge-axis and mapped-support catalogue generator sharing the tunnel PBF cache. Prefer local candidate axes and mapped positions in bridge discovery; keep native class/height validation, explicit height estimates and existing simulation-only support rules. Missing catalogue is diagnosed, not interpreted as an empty generated index. Generate and verify the real asset before release.
- Expose bridge-provider diagnostics with native structures visibility, phase, tile counts, vertical experiment and offline catalogue status. The actual streamed deck remains the source of bridge geometry; an unqualified OSM line is not a replacement deck.
- Reuse parent matrices for transformless tile headers. Production datum switches remain gated; nationwide live provider acceptance is pending.

### Nationwide building geometry completion preview

- Support a contentless Cartesian root container for the opt-in nationwide Swiss building experiment, conservatively expanding its original oriented box in local units and preserving the source transform. Unknown/content-bearing Cartesian headers remain unsupported.
- Add a bounded world-space affine displacement for Swiss building content regions up to 6 km when rigid translation cannot meet the previous limits. Certify the entire declared region (all intersected grid cells and height extrema) against the unchanged 10 cm displacement approximation budget. All 34 recorded skip regions now pass offline; actual service manifests and mesh loading remain subject to live verification.
- Avoid unnecessary matrix inversion and region/unchanged-node copies in streamed header rewriting. Keep original evidence and grid bytes unchanged. Expose affine correction counts, maximum certified approximation bound and expanded root-container counts.
- Avoid deprecated affine tuple multiplication in local scenery raster coordinate conversions, without requiring a newer affine dependency.
- Keep production flags disabled. Offline bridge catalogue, native offline precision, incremental RF traversal, other tunnel profiles and nationwide provider/functional release acceptance remain pending.


## [0.21.17] - 2026-12-11

### Surface and precision reference qualification

- Archive reviewed public REFRAME evidence, terrain controls, exact precision replay and streamed header diagnostics with byte-level hashes; validate the recorded surface and full height profiles offline. Ignore local qualification workspaces and developer artifacts, preserve fixture bytes across platforms, and detect tracked ignored artifacts in Git checkouts. No provider or production flag change.

- Keep the bundled offline surface grid unchanged. Qualify against official height-service terrain anchors and actual LN02 heights with distinct surface/subsurface statistics; retain the fixed-height legacy test for comparison. Record the live height-sweep evidence without fitting a correction from four sites.
- Add explicit full-height REFRAME precision point transformation and exact offline evidence replay, with no implicit grid fallback. Permit reviewed precision anchor evidence in the generic scenery converter while rejecting silent changes of an existing ENU origin. New offline precision calculations, native DLL/JAR integration and full survey mesh conversion remain pending.
- Add separate bounded terrain, LiDAR and infrastructure metadata discovery plans, optional building-year selection and local raster/classified point-cloud control extraction with source hashes and reviewed CRS. Candidates do not certify a streamed feature; no automatic acquisition or promotion.
- Make streamed header diagnostics transactional and retain bounded failing header paths, source editions, skipped content locations and processing time. Large or unsupported geometries are still not corrected automatically; production flags remain disabled by default.
- Add edition-bound comparison evidence and an optional national-size synthetic CPU/retained-memory stress benchmark. Live regional qualification, incompatible tile handling, native precision and release acceptance remain open.


## [0.21.16] - 2026-12-10

### Nationwide qualification preview

- Add explicit nationwide Swiss grid experiments for building and vegetation headers; infrastructure is separately opted in. Existing local defaults are unchanged. Bound tile approximation using crossed grid-cell extrema and report skipped headers.
- Add paired multi-region surface qualification reports, input hashes, explicit REFRAME checks and terrain batch diagnostics. Unidentified hits remain shift-only evidence; no automatic production promotion.
- Keep public release activation, national live qualification, large/unsupported tile handling, RF continuation and persisted-data migration pending independent evidence.



## [0.21.15] - 2026-12-09

### Extended geospatial evidence and imagery resilience

- Correct the scenery management widget test syntax and redundant manifest null assertion; exercise the expanded attribution on a narrow screen.
- Record the corrected live Lenzburg tree observation without declaring the vegetation provider nationally qualified. Add bounded sequential surface batches for Swiss buildings, vegetation and structures; preserve unverified and failed observations.
- Route the two coarsest official SWISSIMAGE levels directly through WMS, cache bounded WMTS capabilities and check compatible tile matrices, ranges and formats. Report imagery fallback diagnostics and retry XYZ after a bounded cooldown.
- Add a CPU-only grid and synthetic tile-header microbenchmark. Preserve the local geographic experiment scope; forest, infrastructure, multi-region, device, RF and collision qualification remain open. Existing tunnel profiles are unchanged.
- Make RF geometry regression tests independent of scheduler delays using an injectable monotonic clock; preserve the production 6 ms deadline and verify incomplete results and recovery explicitly.
- Exercise real Cesium bridge chunk publication with explicit mapped heights and no native deck, asserting that unnecessary GPU picks are not attempted. Measure the wind regression CPU budget separately from elapsed time; keep the standalone wall-time benchmark for throughput.


## [0.21.14] - 2026-12-09

### Data-driven tunnel geometry and local vegetation datum experiment

- Retain original tunnel classification, physical/legal clearance and width/track attributes in the rebuilt offline index; exclude explicit building passages, arcades, colonnades and culverts from synthetic tunnel generation. Covered ways without evidence of a closed bore remain axes only. Ambiguous short legacy and non-motorized routes require natural terrain cover.
- Derive bounded synthetic section dimensions from physical tags, mapped road widths, official swissTLM3D road-width classes, legal limits or explicitly estimated transport defaults. Preserve provenance and vary dimensions across connected source segments; manual creation uses the same source attributes. These models are not surveyed clearance data.
- Extend the shared Swiss vertical-reference test mode to a separate local vegetation experiment using qualified grid offsets and supported 3D Tiles headers. Tree and forest datum qualification remains open; custom and out-of-scope tiles remain unchanged.
- Retain bounded stale infrastructure results across temporary upstream failures and add exponential retry backoff to bridge and tunnel discovery.
- Rebuild the bundled tunnel catalogue from the original OSM extract before release; the old catalogue remains readable but lacks the new source attributes.


## [0.21.13] - 2026-12-08

### Survey building replacement and runtime qualification

- Add opt-in source UUID replacement for complete reviewed Swiss Building_solid conversions; never hide unrelated buildings by EGID or geographic bounding box. Require original survey placement, ready visuals and collision geometry; retain detailed visual LOD.
- Suppress redundant synthetic above-ground passages when physical scenery has overhead geometry and a free axial centre at each sampled station; preserve underground bores and restore synthetic segments on unload.
- Use responsive scenery cards with wrapped actions and collapsed full provenance, licence and survey details.
- Add a common Swiss experimental vertical-reference build flag and retain both legacy flags. Record corrected live Lenzburg measurements and add explicit raw and most-detailed streamed surface observations for unqualified providers.
- Keep vegetation/infrastructure and nationwide datum qualification open pending independent controls and runtime acceptance.


## [0.21.12] - 2026-12-08

### Local streamed geometry datum experiment and infrastructure alignment

- Retain the 64 Lenzburg observations as a regression fixture; normalize UUIDs and cross-check EGID when available; report distinct probe failure reasons and observed metadata.
- Add an opt-in, Lenzburg-scoped Swiss building LN02 experiment using the existing height grid, small content-tile ECEF translations and conservative geographic bounding regions. Unsupported content stays unchanged; no nationwide qualification.
- Extend automatic tunnel conflict handling to short independently probed segments, synchronizing rendered and physical masks and restoring geometry on replacement changes.
- Retry failing official online SWISSIMAGE XYZ imagery through the official WMS for the same layer, preserving credits and custom/offline providers.


## [0.21.11] - unreleased

### Streamed provider qualification and tunnel portal conflicts

- Add read-only ECEF / root-transform diagnostics and explicit same-feature rendered surface probes for Swiss and BKG streamed geometry.
- Compare independent source surface controls with candidate vertical transformations without promoting an unverified datum or moving source geometry.
- Derive bounded candidate roof controls from reviewed Swiss building assets and the existing pinned datum grid.
- Suppress conflicting automatic tunnel aperture cuts and endpoint markers only when six probes hit walls within a ready replacement scenery; restore on replacement changes and keep the tunnel body and collision model unchanged.
- Decouple bounded BOM-compatible JSON reads from optional geometry dependencies for the general tooling CI.


## [0.21.10] - unreleased

### Centralized vertical reference foundation

- Consolidate Swiss LN02 grid interpolation and explicit forward/inverse transforms across live terrain, offline preparation and obstacle heights.
- Introduce provider reference diagnostics and preserve unqualified stream status without speculative model shifts.
- Route local experimental BKG height operations through explicit datum conversion without widening coverage.
- Share existing reference controls across JavaScript, Python and Dart regression tests.
- Accept UTF-8 BOM in scenery JSON input while retaining ordinary UTF-8 output.
- Keep experimental terrain opt-in and existing survey anchors unchanged pending provider qualification.


## [0.21.9] - unreleased

### Regional orthophoto roof and ground imagery

- Prepare one edition of SWISSIMAGE for georeferenced roof projection and a terrain-draped regional image layer.
- Preserve source masks, filter clipped image pixels and retain procedural roof fallback.
- Embed a bounded geographic RGBA orthophoto carrier in the portable survey package; load it through Cesium imagery, not a flat terrain mesh.
- Preserve transparent no-data, original terrain, building collision assets and RF sidecars.
- Hide imagery on manual survey placement changes, release imagery on unload and retain base-map fallback on imagery errors.
- Add independent orthophoto diagnostics, package compatibility gating and regression coverage.

## [0.21.8] - unreleased

### Automated regional scenery preparation

- Extend the existing developer-side scenery conversion pipeline with regional geodata preparation.
- Support geographic area selection using centre and radius, bounding boxes and GeoJSON polygons.
- Extend the Swiss geospatial registry with official building and landscape download collections.
- Introduce bounded STAC API v1 dataset discovery and explicit reviewed acquisition plans.
- Support resumable downloads, source checksum validation and reuse of verified local source files.
- Introduce locked conversion recipes with dataset editions, acquisition metadata and source licence declarations.
- Introduce Fiona/OpenFileGDB building source adapters.
- Support qualified building footprints and planar three-dimensional building surfaces.
- Preserve canonical metric ENU placement and explicit horizontal and vertical coordinate references.
- Require verified transformation grids and independent checkpoints for compound vertical CRS conversion.
- Deduplicate identical building geometry across sources and reject conflicting building identifiers.
- Generate FPVScenery v2 packages with detailed visual geometry, simplified LODs and independent FPC colliders.
- Generate compatible building RF regions from the same source geometry and building identifiers.
- Introduce bounded DEM and orthophoto clipping with preserved no-data masks.
- Support deterministic material palettes and optional orthophoto-derived building colours.
- Generate reviewed building replacement candidates while preserving existing terrain by default.
- Generate reproducible conversion reports and output checksums.
- Preserve existing scenery package and RF resource limits.
- Add synthetic regional scenery and RF integration fixtures.
- Extend deterministic conversion and provider regression tests and CI coverage.
- Separate metadata-only regional dataset discovery from reviewed source acquisition.
- Support optional STAC edition, item and asset filters.
- Introduce explicit acquisition reviews bound to geographic areas and selected source URLs.
- Separate download permission from redistribution approval and conversion configuration.
- Introduce verified local FileGDB schema inspection.
- Report available layers, geometry types, attribute fields, coordinate references and feature counts.
- Strengthen acquired source verification during conversion recipe locking.
- Preserve strict redistribution requirements for portable scenery packages.
- Add a reviewed Aargau reference region preparation workflow using a specific official building tile.
- Extend deterministic acquisition and inspection regression coverage.

### Developer tooling fixes

- Preserve valid visual roof faces when optional Roof_solid triangles collapse within the existing mesh precision tolerance; retain bounded roof diagnostics on success and failure without changing collision or RF geometry.

- Verify native geospatial registry asset registration without overwriting local application version metadata.
- Move repository cleanup test directories outside the Flutter project.
- Introduce bounded retries for transient Windows filesystem sharing violations.
- Preserve strict cleanup and release asset validation.

## [0.21.7] - unreleased

### Experimental standard-building radio propagation

- Introduce an optional regional building RF model, disabled by default.
- Evaluate official Swiss building datasets as independent sources of radio obstruction geometry.
- Introduce a bounded georeferenced building proxy format with metric ENU geometry and absolute ellipsoid anchors.
- Preserve source attribution, dataset editions and horizontal and vertical reference metadata.
- Introduce a spatial grid index and bounded LRU cache for independently generated building RF geometry.
- Generate lightweight wall and roof proxies asynchronously along relevant radio paths.
- Reuse existing BVH intersections, Fresnel checks and frequency-dependent RF material profiles.
- Support multiple consecutive building obstructions and conservative unknown-material assumptions.
- Integrate building RF geometry into live control and video link estimation and saved-route radio analysis.
- Preserve independence from visual LOD, camera visibility, building shaders and graphics quality.
- Introduce conservative custom scenery overlap suppression.
- Preserve incomplete coverage and no-data uncertainty.
- Preserve existing terrain attenuation, failsafe and GPS Rescue evidence requirements.
- Expose building coverage, cache and work diagnostics.
- Introduce an offline qualified-footprint conversion tool and synthetic regional RF validation fixture.
- Add deterministic geometry, material, cache, live-link and conversion regression tests.
- Document experimental limitations and real-world provider validation requirements.

## [0.21.6] - unreleased

### Enhanced 3D building visualization

- Extend the existing procedural Swiss building shader.
- Introduce independently configurable building appearance presets for source materials, legacy shading, procedural materials and decorative facade details.
- Improve roof and facade classification using transformed surface normals.
- Introduce geographically anchored procedural colour fields independent of individual tile-local coordinate origins.
- Add representative plaster, concrete, wood, brick, natural stone, metal and roof tile colour palettes.
- Introduce distance-faded decorative windows, surface grain, facade joints and roof seams.
- Preserve source geometry, geographic placement, textures and vertex colours.
- Restrict additional close-range details to Quality mode.
- Preserve lightweight Performance and Compatibility fallbacks.
- Maintain independent tunnel aperture clipping and existing scenery replacement behavior.
- Persist appearance preferences and include them in portable backups and benchmark metadata.
- Add shader lifecycle, preference persistence and browser pixel regression tests.
- Document visual limitations and controlled device benchmark procedures.
- Record successful VHI v200 STAC validation and the remaining WMS service availability finding.

## [0.21.5] - unreleased

### SWISSGEO transition preparation

- Introduce a versioned Swiss geospatial source registry covering 43 existing datasets and their service roles.
- Consolidate shared provider configuration across Dart, JavaScript and Python offline preparation tools.
- Generate local provider constants and immutable renderer source descriptors.
- Preserve existing official GeoAdmin endpoints and STAC API v1 integrations.
- Document SWISSGEO, geocat.ch and geodienste.ch discovery and migration boundaries.
- Introduce a configurable collection-scoped STAC discovery adapter.
- Support spatial, temporal, asset-format and coordinate reference filtering.
- Strengthen native and browser STAC pagination validation and preserve original query scope.
- Reject foreign, ambiguous and unsupported continuation requests.
- Introduce opt-in metadata-only provider compatibility checks with bounded response sizes and retries.
- Report compatible, incomplete, unavailable and unsupported provider contracts.
- Support offline inspection of saved provider reports with explicit stale-data indicators.
- Preserve existing source attribution, dataset-specific restrictions, offline policies and resource budgets.
- Add deterministic provider contract regression tests.
- Integrate generated registry verification into CI.
- Document a reproducible future provider migration procedure without introducing speculative endpoints.
- Correct shared swissEO VHI STAC collection mapping for forest and all-vegetation WMS products.
- Validate product-specific 10 m and historical 30 m TIFF asset metadata.
- Restrict recent VHI metadata discovery to a bounded 30-day observation window.
- Invalidate previously unqualified v200 metadata while preserving independent product caches.
- Introduce a separate bounded WMS capabilities response budget for explicit provider health checks.
- Reuse shared WMS capabilities responses within individual compatibility check invocations.
- Extend deterministic provider and cache migration regression coverage.

## [0.21.4] - unreleased

### Swiss geospatial dataset migration

- Migrate swissEO forest and vegetation VHI overlays from generation v100 to v200.
- Preserve existing internal overlay identifiers, visibility settings and opacity controls.
- Introduce independent STAC metadata selection for both vegetation health products.
- Validate collection identity across STAC responses and cached metadata.
- Introduce generation-specific and product-specific metadata cache namespaces.
- Invalidate incompatible legacy v100 metadata without removing unrelated OSINT caches.
- Preserve observation periods, source timestamps, cache-only access and bounded request budgets.
- Reject incompatible metadata and inconsistent observation intervals.
- Update product-specific legend references, attribution documentation and localized notices.
- Review existing Sentinel-2 v200 and special-flight imagery integrations.
- Evaluate the announced Recharge-my-car OCPI API while preserving the existing GeoAdmin Identify charging provider.
- Review official Swiss dataset end-of-life notices.
- Add dataset migration and provider regression tests.

## [0.21.3] - unreleased

### Antimeridian scenery availability

- Correct eastward longitude span calculation for wrapped scenery coverage bounds.
- Unify geographic intersection handling for RF and collision availability fallbacks.
- Prevent unavailable local scenery at the antimeridian from invalidating unrelated geographic paths.
- Preserve conservative uncertainty for paths crossing unavailable scenery coverage.
- Correct Fresnel padding across the antimeridian and explicitly handle full-longitude coverage.
- Preserve latitude constraints for full-longitude regions.
- Retain existing missing-bounds fallback policies.
- Add scenery manager regression tests for ordinary, wrapped, full-longitude and unavailable coverage.
- Document geographic fallback bounds conventions.

## [0.21.2] - unreleased

### Precise geographic survey positioning

- Introduce a consistent geodetic ENU coordinate frame for georeferenced survey scenery.
- Align rendering, collision, RF analysis and transformedscenery bounds with the same geographic reference.
- Preserve absolute WGS84 ellipsoid anchors across terrain provider changes.
- Prevent duplicate altitude corrections and terrain-relative repositioning of survey geometry.
- Preserve metric dimensions, geographic orientation and local model offsets.
- Validate GLB/glTF axis conventions against the existing collision coordinate system.
- Introduce reversible manual survey calibration overrides and original placement restoration.
- Preserve original survey provenance, coordinate references and accuracy metadata.
- Prevent outdated replacement regions from remaining active after placement changes.
- Reject incompatible provider-dependent survey calibration and noncanonical portable exports.
- Extend scenery placement and accuracy diagnostics.
- Introduce independent PROJ-generated coordinate references and known-dimension regression fixtures.
- Preserve existing legacy scenery calibration and Ruedersdorf compatibility.
- Update scenery format documentation and user guides.

## [0.21.1] - unreleased

### Georeferenced survey scenery interchange

- Introduce FPVScenery package version 2 for georeferenced survey reconstruction products.
- Establish a shared versioned survey interchange contract for ScanManager and compatible applications.
- Preserve source CRS, vertical datum, reconstruction provenance and survey accuracy metadata.
- Validate canonical metric ENU placement and absolute WGS84 ellipsoid anchors.
- Support optional terrain and textured orthophoto mesh references.
- Introduce validated survey coverage, no-data regions and separate replacement region declarations.
- Preserve independent collision assets and visual LODs.
- Extend package compatibility and revision validation.
- Preserve existing archive security, integrity checks and resource limits.
- Retain compatibility with legacy version-1 packages.
- Introduce shared synthetic survey validation fixtures.
- Extend scenery import diagnostics and documentation.

## [0.21.0] - 2026-12-01

### Adaptive rendering and satellite imagery

- Add opt-in adaptive rendering with configurable 30/60/90/120 FPS targets, effective cadence detection, measured frame-time pressure, bounded loading grace and asymmetric quality recovery.
- Coordinate optional infrastructure work and distant visual LOD updates through a shared, headroom-aware scheduler with RF priority, bounded work admission and starvation protection.
- Integrate automatic Android thermal adaptation with quality pressure, thermal FPS caps and recovery hysteresis when adaptive rendering is enabled.
- Request higher-resolution SWISSIMAGE textures earlier in fixed Quality mode and at the highest adaptive quality tier when rendering and thermal headroom permit. Preserve provider resolution limits and resident imagery; bound refinement of existing views.
- Preserve manual graphics preferences and lock depth-dependent Structures detail and render scale where required for collision accuracy. Keep experimental dynamic resolution restricted to eligible collision-disabled benchmark playback.
- Preserve fixed-step physics, physical collision meshes and RF validity requirements independently of visual quality adaptation.

### Live RF analysis and failsafe reliability

- Improve continuous RF processing from near-field to the supported 50 km analysis range using motion-aware scheduling, actual pose capture timestamps, end-to-end turnaround estimates and urgent publication priority.
- Remove the previous 7 km bulk-sampling transition; reuse highest-available decoded terrain tiles across distances, with a bounded 256-entry/48 MiB estimated cache and dedicated ground-station retention.
- Restrict native fallback to missing or changed terrain groups in bounded batches; revalidate terrain availability and reject incomplete or unstable profiles.
- Add bounded predictive terrain prefetching based on recent aircraft motion and measured headroom, without using predicted poses as authoritative RF inputs.
- Improve long-range terrain profile resolution within existing sampling budgets, prioritizing critical terrain and Fresnel intervals and avoiding refinement of obsolete rays.
- Improve stale, superseded and transient observation handling without relaxing spatial or temporal validity limits; retain unknown results as unknown rather than inventing signal reception or confirmed loss.
- Capture the actual accepted RF observation responsible for Hold or GPS Rescue activation, including observation age, control-link quality, thresholds and loss duration. Distinguish geometric obstruction from Fresnel-related attenuation and export unmatched activation attempts.
- Extend RF diagnostics with motion/age expiration, sampling and publication latency, profile coverage, terrain cache reuse, fallback, prefetch and timeout counters.

### Infrastructure, bridge and obstacle rendering

- Decouple automatic schematic tunnel discovery and rendering from the Structures layer while preserving manual discovery.
- Batch schematic obstacle models into stable geographic chunks with full, medium, far and ultra-far visual LODs; reuse mesh templates and compatible resident geometry, and retain published primitives until replacements are ready.
- Preserve surveyed placement, model bounds, individual picking identities and original physical meshes through visual LOD changes. Retain standard Cesium Entity rendering for elevated power lines and cableways.
- Introduce protected near-obstacle and cable coverage, spatial/view-aware admission, actual line-segment proximity, retention hysteresis, velocity-based lookahead and long-range landmark prioritization. Restore the intended 2,400-feature Quality admission budget and report incomplete coverage explicitly.
- Reuse validated terrain anchor metadata and resident mesh identities; coalesce terrain refinement and avoid unnecessary geometry synchronization while retaining conservative revalidation.
- Improve native bridge discovery with stable road-axis and section identities, bounded GPU-pick pacing, source-residency-aware retry states, localized query reuse and independent height confirmation. Re-admit compatible supports on revisits and retain tall validated supports at extended viewing distances.
- Restore the conservative 16 MiB Structures cache on Xclipse 920.
- Replace global bridge support rebuilds with incremental spatial chunk publication; preserve validated geometry during preparation failures, visual-only changes and temporary visibility transitions, with explicit source/terrain invalidation.
- Extend infrastructure diagnostics with geometry lifecycle, coverage hashes, LOD distribution, native residency, scheduler timing, support transforms and readiness metrics.

### Flight startup, physics and collision optimization

- Improve flight preparation with cooperative mesh/BVH preparation, protected spawn-area coverage, terrain warmup, shader reuse and revision-verified geometry reports. Track physical readiness separately from GPU visual readiness.
- Preserve compatible obstacle populations and Structures tilesets across flight and benchmark transitions while respecting explicit source, category and visibility changes.
- Reduce fixed-step allocations, redundant position calculations, profiling overhead and repeated terrain height or collision capability queries.
- Introduce independent CPU obstacle collision indexing using original-mesh BVHs, spatial cells and swept-sphere tests. Bound terrain traversal and infrastructure candidate selection to relevant collision sweeps.
- Reuse compatible exact stationary native collision observations within existing freshness limits, with spatially scoped tile/content invalidation and conservative fallback when residency is unknown.
- Preserve Advanced/Legacy simulation behavior, fixed-step frequency, physical geometry and collision tolerances; separate physical mesh identity from world transforms for targeted contact verification.

### Automated benchmarks and developer diagnostics

- Extend the existing Developer performance overlay and local JSON/CSV exports with infrastructure-specific metrics, explicit unavailable values, a bounded 32 MiB export limit and detailed rendering, terrain, RF, startup and physics timings.
- Extend the existing route playback benchmarks with independent tunnel/obstacle comparisons, a seven-case infrastructure matrix, bridge discovery/revisit tests and adaptive rendering comparisons; record separate setup, warmup and measured phases.
- Add deterministic active GPS and Acro physics matrices with profiling and collision variants, state-driven rolls/flips/dives, terrain-drop and terrain-qualified model approaches, and independent synthetic RF regression cases.
- Separate collision-event measurements from sustained-flight performance; record effective dynamics configuration fingerprints, bounded event traces, actual contact identities and final aircraft state.
- Add independently qualified geographic distance, Hold and GPS Rescue matrices from 100 m to 50 km. Use hierarchical candidate screening, bounded detailed terrain queries, RF threshold qualification and physically achievable transitions; skip unavailable scenarios explicitly.
- Reuse locally revalidated geographic plans across compatible benchmark runs and exchange portable candidate hints without raw terrain tiles or elevation profiles.
- Add continuous 1/3/5/10 km terrain-following flights with a fixed ground station, bounded altitude envelopes and forward-looking guidance; validate arrival, collision outcomes, RF availability, publication intervals, observation age and distance-resolved interruptions.
- Add Android device resource diagnostics, owned keep-screen-on handling and bounded resource-quiescent cooldown before thermally controlled measurements. Record thermal, power, memory, display and accessible clock metrics without inventing unsupported values.
- Add a thermal-adaptive 3 km matrix comparing fixed graphics with adaptive 30/60/90/120 FPS targets, recording cool-start qualification, thermal transitions, quality-level duration, imagery activity and RF continuity.
- Add local comparison UI and CLI tooling to distinguish functional failures from potential timing regressions using equivalent dynamics, geographic plans, rendering settings, obstacle/bridge geometry, coverage and device conditions.

### Reliability, fixes and documentation

- Introduce canonical SHA-256 obstacle identities and dataset/geometry fingerprints, preserving source coordinates, altitude modes and duplicate feature multiplicity.
- Improve native SQLite concurrency, bounded busy handling, atomic active-snapshot selection and staged obstacle migration; retain readable data and defer cleanup if maintenance fails.
- Improve cancellation, source-residency invalidation and lifecycle handling for the new scheduling, cache and geometry paths; preserve source attribution and integrity checks.
- Expand deterministic JavaScript, Flutter and browser regression coverage for streaming, geometry fidelity, collision, RF, scheduling, storage and lifecycle behavior.
- Consolidate the user and developer documentation, including the [performance and validation guide](docs/developer/performance.md) and [radio and rescue guide](docs/developer/radio_and_rescue.md). Retain dated benchmark reference evidence separately from current procedures and acceptance criteria.
- Device validation on v0.20.67 completed 18 continuous/thermal benchmark flights without contacts, with 15 meeting the strict RF continuity criteria. The S22 passed all four continuous distances, reaching 99.331% valid simulated time at 10 km (68.988% on v0.20.60); both devices used 255 samples at the 10 km checkpoint with no limited publications. The S25 Ultra narrowly missed the 10 km interruption limit with power saving observed. Both adaptive 60 FPS thermal cases exhibited multi-second RF gaps; further investigation remains open. See the [device evidence](docs/developer/performance.md#device-acceptance-and-retained-evidence).
- Windows validation on v0.21.0 completed 13 additional continuous/adaptive flights without contacts or dropped physics time; 11 met the RF gate. Both 10 km cases exceeded 99.99% RF availability (Quality/240 Hz and Balanced/120 Hz). All four adaptive targets passed RF continuity; desktop thermal telemetry was unavailable. Rendering cadence and strict obstacle coverage remain under investigation.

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
