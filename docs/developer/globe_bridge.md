# Globe bridge protocol v1

`GlobeBridge` and `web/core/globe_bridge.js` share a JSON transport for the Web iframe
and native WebViews, including Windows/WebView2. Only recognized commands in `web/globe.js` execute; messages
are never evaluated as JavaScript.

## Messages and lifecycle

Commands carry `version: 1`, `sessionId`, unique decimal `requestId`, `type` and
typed fields. Events carry `source: fpvmanager-globe`, `version: 1`, `sessionId`,
strictly increasing `eventSequence` and `type`. `command-result` correlates
`requestId`/`commandType` with `ok` and a `result` object or `error` string.
Acknowledgement confirms command processing, not completion of later tile loads.

`renderer-loading` cancels pending work and clears confirmed state. `globe-ready`
starts recovery. Old-session/out-of-order events are rejected; duplicate ready
messages do not restart recovery. Suspension cancels work; resume asks the page
to announce its session. Web checks the bound iframe and origin. Native navigation
is restricted to the app-owned origin, and disposed views ignore late events.

Reload restores requested map preferences, spots, visible routes and an open
route draft. Camera, selection and ground/flight mode reset. Replacing a view's controller
reloads the page to create a fresh session. `reloadRenderer()` reloads the page;
`retry-terrain` replaces terrain inside the current viewer.

## Bounds and cancellation

Defaults in `GlobeBridgeOptions`:

| Limit | Default |
|---|---|
| Ordinary command / terrain query / dataset import | 15 s / 30 s / 2 min |
| Individual transport send | 10 s |
| Frame / target chunk | 128 Ki / 96 Ki UTF-16 code units |
| Encoded command / total reserved JS buffers | 64 Mi UTF-16 code units |
| Concurrent JS transfers / pending commands | 2 / 32 |
| Incomplete transfer idle timeout | 30 s |

Large commands use `transfer-start` (type/length), consecutive zero-based
`transfer-chunk` frames, then `transfer-complete`. Validate lengths, ordering,
IDs and aggregate reservations before execution. Invalid transfers release their
buffers. Timeout, disposal and `cancel-command` invalidate work. Async paths
check cancellation before committing; third-party promises may finish later,
but their obsolete results are ignored.

The ready handshake advertises gzip/base64 decoding and transfer flow control.
Large native UAS commands may be compressed only when the receiver supports it;
plain JSON remains the fallback. Compressed transfers carry original byte and
character lengths, and decompression rejects size mismatches. Receiver credits
bound in-flight chunks. Target chunk size shrinks to keep the actual escaped JSON
frame under its limit; HTTP bytes and UTF-16 character counts are different units.

## Terrain, zones and routes

`terrain-status` reports `loading`, `ready`, `unavailable` or `offline` with a
compatible reason. Height results must match requested coordinates and contain
finite height, sampling method and `heightReference: "wgs84Ellipsoid"`. Terrain
generations reject stale results independently of renderer sessions.

UAS imports accept plain-text `sourceAttribution`. Dataset provenance/assessment
is committed only after import acknowledgement. `uas-zone-selected` carries
plain-text `attributes`, `omittedAttributeCount` and `truncatedAttributes`.
Limits are 128 attributes, 120-character keys, 8,000-character values and an
80 Ki-character escaped payload budget including limit metadata. Key restriction
and height fields take priority. Null/empty/zero/false remain text; oversized
keys are omitted and shortening/omission is reported. Source text is not HTML.

Ground inspection uses `enter-ground-view`, `exit-ground-view` and
`ground-view-state`. Entry uses bounded terrain sampling. Draft editing uses
`set-route-editor`, `frame-route` and `route-map-action`; editor identity,
revision and stable draft waypoint keys reject stale edits.

Free flight uses `enter-simulation` (optional paired latitude/longitude, `agl`,
`maxSpeed`, `climbSpeed`, `acceleration`, `deceleration`, `flightMode` = gps/angle/acro), `reset-simulation` and
`exit-simulation`. Missing coordinates select the camera target. `simulation-state`
reports active/pending/reason and `cameraTiltDegrees` (0–80° upward, also accepted
at entry; body-relative FPV view only).
`graphicsProfile` accepts `quality`, `balanced` (default), `performance` or `compatibility` at
entry and is reported in `simulation-state` after in-flight changes.
`showCoordinates` is an optional boolean (default false) at entry and is reported
in `simulation-state` after changes in the HUD settings; coordinates stay renderer-local.
`flight-recording-control` starts, pauses, resumes, stops or restores capture by
recording ID. `flight-recording-sample` transfers bounded individual samples
`[sequence, section, elapsedSeconds, latitude, longitude, ellipsoidHeight, groundHeightOrNull]`
at up to 2 Hz during movement, plus boundary samples. `flight-recording-state`
reports phase/count/reason; HUD actions use `flight-recording-action`. Flutter
retains received samples across renderer loss. Capture has a 30-minute / 4,096-sample
limit, and reset/exit ends capture. Neither simulated velocity nor a display AGL
default is converted into a planned speed or an assumed height.
Live radio uses `set-flight-radio-monitor` and bounded `flight-radio-position`
events (200 ms at speeds >=12 m/s, 750 ms otherwise, plus mode transitions).
`capturedAtMs` carries the renderer pose capture wall-clock timestamp; the
controller derives pose age and rejects expired inputs. `query-live-radio-terrain` accepts up to 4096
positions and returns explicitly labelled WGS84 ellipsoidal heights from the
most-detailed available terrain (never a fixed low-LOD substitute). Exact-point
heights are cached for 30 seconds, up to 4,096 entries, and invalidated with
the terrain provider. `set-live-radio-result` carries a monotonic revision and
`expiresAtMs`; Flutter and the renderer both expire results within five seconds of pose capture
or sooner if the flight outruns the sampled path.
The live layer is independent of route radio analysis and is cleared on interruption.
Fast flight and long-range profiles may fuse initial and gap-refinement samples
into one logical request (typically 511 points around 5–6 km, up to 255 near
10 km). This consumes the existing
profile budget; cached terrain tile I/O still has four workers. A partial
refinement wave retains measured relief/Fresnel priority rather than station-first
ordering. Observation quality/reason is independent of RC quality; uncertainty
alone is a passive HUD hint and never initiates autonomous control. BKG beta terrain reports `TERRAIN_UNAVAILABLE` outside its prepared experimental RF height coverage. Optional `set-live-radio-diagnostics` is disabled by default and its
HUD updates at most once per second. See [radio scheduling and tile reuse](radio_and_rescue.md).
`adaptive-thermal-status` carries a nullable Android thermal status (0–6);
it applies only when adaptive rendering is active. `benchmark-rf-package`
passes locally validated candidate hints for requalification, not terrain data.
`navigation-focus` gates device input. Android sends
coalesced `navigation-input` frames (forward/right/yaw/pitch/vertical in −1…1,
reset/exit/connected booleans). Frames retain physical axes: forward/right are
left-stick up/right; yaw/pitch are right-stick right/down. Angle/Acro map these
to throttle/yaw and roll/pitch; GPS/ground map them to movement/look. The renderer requires neutral controller input
before activation and expires native frames after 250 ms. Flight state/telemetry
remain in the renderer; keyboard/touch and Web gamepads require no bridge stream.

Acro optionally accepts `acroThrustToWeight`, `acroThrustCurve`,
`acroMotorTimeConstant` (s) and `acroTerminalVelocity` (m/s, default 22.5).
`acroRollRate`, `acroPitchRate` and `acroYawRate` are full-stick body rates in °/s
(10–1,500, default 180); `acroRateExpo` (0–1, default 0) uses the symmetric curve
`maximum * stick * ((1 - expo) + expo * stick²)`. These settings affect Acro only
and persist across renderer-side resets. Its translation uses
body-directed thrust, gravity, motor lag and quadratic drag; assisted speed/climb
and response fields do not clamp Acro. The thrust curve interpolates linear and
quadratic motor command, following the model described in the
[PX4 thrust-curve guide](https://docs.px4.io/main/en/config_mc/pid_tuning_guide_multicopter#thrust-curve).

`set-visible-routes` carries a revision and up to 20 routes with ID/name and up
to 1,000 waypoint IDs/positions each. `frame-visible-routes` takes a positive
route ID. Visibility preserves the walking camera; framing exits ground view.
Waypoints optionally carry `height: {meters, reference}`. AGL and WGS84 ellipsoid
heights drive geometry; missing/incompatible references use marked 30 m previews.
The draft's `critical` flag highlights the outgoing segment. `query-route-terrain`
accepts up to 256 positions and returns finite ellipsoid `heights` in input order
and a `samplingMethod` (`most-detailed` or `level-12`). Failed or changed terrain
invalidates the batch; partial profiles are not used as complete clearance data.
Cancellation/revision checks prevent obsolete geometry from reappearing;
`route-preview-error` reports asynchronous rebuild failures for explicit retry.

`set-signal-analysis` draws up to 128 radio paths at a time. `targetOffset`
keeps their numbering in sync with the complete result list.
`query-infrastructure-clearance` accepts the full profile of up to 4,096
samples. The renderer yields during the check and associates findings with
the original route segments. Its 32,768-probe and 80-finding limits are
reported as processing limits.

`set-situational-overlay` controls independent road/traffic/aircraft snapshots
and heliport/wildfire imagery. The independent `avalanche` snapshot carries bounded
SLF polygons/multipolygons with holes, level 0 (unknown/old) or 1–5, opacity,
publication and validity. It hides future/expired areas and preserves up to 16,000
plain-text characters per selected warning. `situational-status` reports imagery
loading or failure; `situational-selected` carries bounded plain-text details. See
[Mobility & OSINT](../user/mobility_osint.md) for sources and limits.

### Swiss dataset lifecycle (reviewed 2026-12-05)

The stable renderer IDs `vegetation-vhi` and `vegetation-vhi-all` map to
`ch.swisstopo.swisseo_vhi_v200` and `ch.swisstopo.swisseo_vhi_v200_vegetation`.
Retain IDs, opacity and visibility in existing commands; do not migrate them
into provider identifiers. VHI uses the default WMS image, without borrowing
CDI's relative week parameter. Both products use the shared v200 forest-named
STAC collection and require a matching product TIFF asset (10 m or historical
30 m). The runtime requests the last 30 days with a bounded item page and the
existing shared request budget. Older v100 and pre-asset-validation v200
cache keys are no longer read; their rows can expire through normal OSINT
cache retention. Separate product cache keys preserve the selected overlay. Never use an STAC item date as
proof of the currently displayed WMS tile date.

The [official lifecycle notices](https://docs.geo.admin.ch/page/end-of-life.html)
announce removal of first-generation swissEO layers by the end of 2026,
legacy Rapid Mapping WMS/STAC in Q1 2027 and the separate EV JSON download around
16 December 2026. Existing dated imagery already uses Sentinel-2 v200 and the
special-flight STAC collection. The EV adapter uses GeoAdmin Identify, not the
retiring JSON download. The announced [OCPI API](https://www.bfe.admin.ch/en/recharge-my-car-api)
uses different location/EVSE/status records and pagination; do not silently
substitute it or introduce nationwide background downloads. The retained full
aviation obstacle KMZ format remains supported; outdoor route overlays use WMS,
not the retiring downloadable Shapefile or File Geodatabase assets. No active
references to the announced legacy GeoCover, herd-protection or 2G layers were
found in the inspected source.

Live qualification is separate from local provider tests. For each VHI product,
inspect its official WMS 1.3.0 capabilities, legend, coverage and default time,
then render a tile and compare the corresponding STAC collection and bounded
item response. Confirm units, no-data semantics and observation period from the
v200 product itself; do not transfer an old legend or infer missing values.
Check dated Sentinel-2 and special-flight imagery and EV Identify independently.
These live checks could not be completed in the migration environment; the
network responses and browser/device behavior remain unverified.

`set-road-navigation` carries `active`, `follow`, `cameraDistanceMeters`
(60–1,800 m, default 550 m) and an optional WGS84
`position: {latitude, longitude, heading}`. A null position hides an unreliable
fix; ending restores camera inputs. Requested navigation replays after reload.
The renderer compass emits `road-navigation-follow` when switching between
north alignment and following; the controller retains that state for reloads.
`set-rendering-paused` pauses the hidden home map during Android road navigation.

`set-scene-environment` carries boolean `buildings`, `vegetation`, `structures`,
`lighting`, optional `modelCollisions`, structure opacity and a layer name in
`retry`. `scene-layer-status` reports loading,
ready, partial or failed without failing globe initialization. `set-scene-time`
uses `scope: route|flight`, `enabled` and nullable UTC `timeUtc`; flight overrides
route, then map lighting. Route-editor and simulation-entry commands also carry
this object as `sceneTime`. A fixed time freezes the celestial clock.

`set-tunnel-infrastructure` controls automatic synthetic models separately from
native structure visibility. The Flutter controller sends the retired
`routesVisible` and `explorationAllowed` flags as false, even when old saved
preferences contain true. Explicit catalogue search, model preparation/import
and synthetic 3D flight remain advanced commands; they do not enable the removed
surface-axis exploration mode. Source identity and unverified model quality stay
in the model/status payloads.

`set-wind-field` carries independent `visible`/`affectFlight` flags and a nullable
nine-node snapshot (UTC validity/retrieval/expiry, four supported AGL levels,
SI speed and meteorological direction). `query-wind-center` returns the active
drone position or camera target. `wind-layer-status`, `wind-flags-changed` and
`wind-settings-request` report renderer state and HUD actions. Snapshots replay
after reload without a download; animation uses elapsed time, expiry wall time.

See [architecture](architecture.md) for provider/terrain recovery,
[Contributing](../../CONTRIBUTING.md) for tests, and the [user guide](../user_guide.md)
for controls and display limitations.

For shared Swiss source descriptors, optional compatibility probes and future migrations, see [Swiss geospatial provider configuration](geospatial_providers.md).

### Building appearance preference

`set-scene-environment` accepts optional `buildingAppearance`: `source`, `legacy`, `materials`, `detail`. Omission retains the current value; new sessions default to `legacy`. Changes update or replace the owned building shader without reloading tiles. Performance and Compatibility bypass decoration; tunnel aperture clipping remains independent. `resourceStats().buildingAppearance` reports the requested preset, owned shader mode and whether appearance modulation is active; `closeDetail` indicates the configured Quality detail gate, not the number of visible facade pixels. Benchmark map settings retain the requested preset for comparison qualification.
