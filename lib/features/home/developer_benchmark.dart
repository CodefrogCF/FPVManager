import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart'
    show ChangeNotifier, defaultTargetPlatform, kIsWeb, TargetPlatform;
import 'package:flutter/widgets.dart'
    show AppLifecycleState, WidgetsBinding, WidgetsBindingObserver;

import '../../core/models/application_version.dart' show applicationBuildNumber;
import '../../core/models/flight_route.dart';
import '../../core/models/signal_settings.dart';
import '../../core/models/scene_time.dart';
import '../globe/benchmark_lifecycle.dart';
import '../globe/globe_controller.dart';
import '../scenery/scenery_asset_provider.dart' show sceneryApplicationVersion;
import '../signal/live_radio_controller.dart';
import '../simulation/route_playback.dart';
import '../simulation/simulation_settings.dart';
import 'developer_performance_recording.dart';
import 'developer_device_resources.dart';

/// A/B comparisons deliberately keep the same renderer and warm cache policy.
/// The infrastructure case toggles the official tileset and its bridge supports,
/// not independent tunnel models or custom scenery.
class BenchmarkCase {
  const BenchmarkCase(
    this.id, {
    this.buildings = true,
    this.structures = true,
    this.vegetation = true,
    this.rf = true,
    this.sse,
    this.cacheMiB,
    this.bridgeSupports = true,
    this.gpuTiming = true,
    this.bridgeMode = 0,
    this.infrastructure,
    this.adaptive = false,
    this.adaptiveTargetFps,
    this.physicsPhases = true,
    this.physicsScenario = 'maneuvers',
    this.graphicsProfile,
    this.terrainHorizon = TerrainHorizon.standard,
    this.flightStreaming = FlightStreaming.standard,
    this.modelProbes = ModelProbes.standard,
    this.mobileBuildingCacheMode,
    this.residentRenderControl = false,
    this.rfDistance,
    this.rfFailsafe = false,
    this.rfRescue = false,
  }) : assert((sse == null) == (cacheMiB == null));
  final String id;
  final bool buildings, structures, vegetation, rf, bridgeSupports, gpuTiming;
  final int? sse, cacheMiB;
  final bool adaptive, physicsPhases;
  final int? adaptiveTargetFps;
  final String physicsScenario;
  final SimulationGraphicsProfile? graphicsProfile;
  final TerrainHorizon terrainHorizon;
  final FlightStreaming flightStreaming;
  final ModelProbes modelProbes;
  final String? mobileBuildingCacheMode;
  final bool residentRenderControl;
  final int? rfDistance;
  final bool rfFailsafe, rfRescue;
  // 0 normal, 1 freeze warmed visual supports, 2 compute without geometry.
  final int bridgeMode;
  final ({bool tunnels, bool vectors, bool models, bool collisions})?
  infrastructure;
  Map<String, Object>? get structureTuning => sse == null
      ? null
      : {
          'sse': sse!,
          'cacheMiB': cacheMiB!,
          'bridgeSupports': bridgeSupports,
          'bridgeMode': bridgeMode,
        };
  Map<String, bool> get layers => {
    'buildings': buildings,
    'structures': structures,
    'vegetation': vegetation,
  };
  static const matrix = [
    BenchmarkCase('reference'),
    BenchmarkCase('no-buildings', buildings: false),
    BenchmarkCase('no-structures', structures: false),
    BenchmarkCase('no-vegetation', vegetation: false),
    BenchmarkCase(
      'terrain-reference',
      buildings: false,
      structures: false,
      vegetation: false,
    ),
    BenchmarkCase('no-rf', rf: false),
  ];
  // One factor at a time, all layers and RF active. Bridge supports are a
  // separate visual-only A/B case at the reference settings.
  static const structureMatrix = [
    BenchmarkCase('structures-reference', sse: 24, cacheMiB: 16),
    BenchmarkCase('structures-sse-32', sse: 32, cacheMiB: 16),
    BenchmarkCase('structures-sse-40', sse: 40, cacheMiB: 16),
    BenchmarkCase('structures-sse-48', sse: 48, cacheMiB: 16),
    BenchmarkCase('structures-sse-64', sse: 64, cacheMiB: 16),
    BenchmarkCase('structures-cache-24', sse: 24, cacheMiB: 24),
    BenchmarkCase('structures-cache-32', sse: 24, cacheMiB: 32),
    BenchmarkCase('structures-cache-48', sse: 24, cacheMiB: 48),
    BenchmarkCase(
      'structures-no-supports',
      sse: 24,
      cacheMiB: 16,
      bridgeSupports: false,
    ),
    BenchmarkCase(
      'structures-supports-frozen',
      sse: 24,
      cacheMiB: 16,
      bridgeMode: 1,
    ),
    BenchmarkCase(
      'structures-supports-compute-only',
      sse: 24,
      cacheMiB: 16,
      bridgeMode: 2,
    ),
    BenchmarkCase(
      'structures-no-gpu-timer',
      sse: 24,
      cacheMiB: 16,
      gpuTiming: false,
    ),
  ];
  // Models are an addition to the vector source (fallback markers/stems stay
  // available). Collision-off affects the model preference, not mandatory
  // tunnel walls. Playback does not exercise flight physics collision queries.
  static const infrastructureMatrix = [
    BenchmarkCase(
      'infrastructure-reference',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'infrastructure-tunnels',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: true,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'infrastructure-vectors',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'infrastructure-models',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'infrastructure-models-no-collisions',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ),
    ),
    BenchmarkCase(
      'infrastructure-combined',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'infrastructure-models-no-supports',
      sse: 24,
      cacheMiB: 16,
      bridgeSupports: false,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
  ];
  // Dedicated paired cold-source / resident-source test. The two passes
  // run on the same Structures instance; a new repetition recreates it.
  static const discoveryMatrix = [
    BenchmarkCase('bridge-discovery-revisit', sse: 24, cacheMiB: 16),
  ];
  static const adaptiveMatrix = [
    BenchmarkCase(
      'adaptive-fixed',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'adaptive-enabled',
      sse: 24,
      cacheMiB: 16,
      adaptive: true,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'adaptive-fixed-no-model-collisions',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ),
    ),
    BenchmarkCase(
      'adaptive-enabled-no-model-collisions',
      sse: 24,
      cacheMiB: 16,
      adaptive: true,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ),
    ),
  ];
  static const physicsMatrix = [
    BenchmarkCase(
      'physics-detailed',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'physics-coarse',
      sse: 24,
      cacheMiB: 16,
      physicsPhases: false,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'physics-detailed-no-model-collisions',
      sse: 24,
      cacheMiB: 16,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ),
    ),
    BenchmarkCase(
      'physics-coarse-no-model-collisions',
      sse: 24,
      cacheMiB: 16,
      physicsPhases: false,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ),
    ),
  ];
  static const acroMatrix = [
    ...physicsMatrix,
    BenchmarkCase(
      'acro-terrain-drop',
      sse: 24,
      cacheMiB: 16,
      physicsScenario: 'terrain-drop',
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-model-approach',
      sse: 24,
      cacheMiB: 16,
      physicsScenario: 'model-approach',
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-ridge-passage',
      sse: 24,
      cacheMiB: 16,
      physicsScenario: 'ridge-passage',
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-rf-regression',
      sse: 24,
      cacheMiB: 16,
      physicsScenario: 'rf-regression',
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
  ];
  // Keep long-range diagnostics independent of the eight-case Acro baseline.
  static final rfDistanceMatrix = [
    for (final distance in [100, 500, 1000, 3000, 5000, 10000, 20000, 50000])
      BenchmarkCase(
        'rf-distance-$distance',
        sse: 24,
        cacheMiB: 16,
        physicsScenario: 'ridge-passage',
        rfDistance: distance,
        infrastructure: (
          tunnels: false,
          vectors: true,
          models: true,
          collisions: true,
        ),
      ),
  ];
  static final rfFailsafeMatrix = [
    for (final distance in [100, 500, 1000, 3000, 5000, 10000, 20000, 50000])
      BenchmarkCase(
        'rf-hold-$distance',
        sse: 24,
        cacheMiB: 16,
        physicsScenario: 'ridge-passage',
        rfDistance: distance,
        rfFailsafe: true,
        infrastructure: (
          tunnels: false,
          vectors: true,
          models: true,
          collisions: true,
        ),
      ),
  ];
  static final rfRescueMatrix = [
    for (final distance in [100, 500, 1000, 3000, 5000, 10000, 20000, 50000])
      BenchmarkCase(
        'rf-rescue-$distance',
        sse: 24,
        cacheMiB: 16,
        physicsScenario: 'ridge-passage',
        rfDistance: distance,
        rfFailsafe: true,
        rfRescue: true,
        infrastructure: (
          tunnels: false,
          vectors: true,
          models: true,
          collisions: true,
        ),
      ),
  ];
  static final rfContinuousMatrix = [
    for (final distance in [1000, 3000, 5000, 10000])
      BenchmarkCase(
        'rf-continuous-$distance',
        sse: 24,
        cacheMiB: 16,
        physicsScenario: 'rf-continuous',
        rfDistance: distance,
        infrastructure: (
          tunnels: false,
          vectors: true,
          models: true,
          collisions: true,
        ),
      ),
  ];
  static final thermalAdaptiveMatrix = [
    for (final target in [0, 30, 60, 90, 120])
      BenchmarkCase(
        target == 0 ? 'thermal-fixed' : 'thermal-adaptive-$target',
        sse: 24,
        cacheMiB: 16,
        adaptive: target != 0,
        adaptiveTargetFps: target == 0 ? null : target,
        physicsScenario: 'rf-continuous',
        rfDistance: 3000,
        infrastructure: (
          tunnels: false,
          vectors: true,
          models: true,
          collisions: true,
        ),
      ),
  ];
  // Independent runs: speed/turns and two intentional native contacts.
  static const speedAcroMatrix = [
    BenchmarkCase(
      'acro-speed-course',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-speed-terrain-course',
      physicsScenario: 'speed-terrain-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-slow-contact',
      physicsScenario: 'native-slow-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-fast-contact',
      physicsScenario: 'native-fast-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-structure-slow-contact',
      physicsScenario: 'native-structure-slow-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-structure-fast-contact',
      physicsScenario: 'native-structure-fast-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-roof-contact',
      physicsScenario: 'native-roof-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-native-deck-contact',
      physicsScenario: 'native-deck-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'acro-bridge-pier-contact',
      physicsScenario: 'bridge-pier-contact',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
  ];
  static const urbanStreamingMatrix = [
    BenchmarkCase(
      'urban-streaming-quality',
      graphicsProfile: SimulationGraphicsProfile.quality,
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'urban-streaming-balanced',
      graphicsProfile: SimulationGraphicsProfile.balanced,
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'urban-streaming-performance',
      graphicsProfile: SimulationGraphicsProfile.performance,
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'urban-streaming-compatibility',
      graphicsProfile: SimulationGraphicsProfile.compatibility,
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
  ];
  // The repeated baseline exposes cache and thermal drift within a round.
  // Isolation controls are diagnostic only and never qualify production.
  static const streamingStudyMatrix = [
    BenchmarkCase(
      'stream-reference-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-reference-72',
      physicsScenario: 'speed-slow-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-near-180',
      physicsScenario: 'speed-course',
      terrainHorizon: TerrainHorizon.near,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-paced-180',
      physicsScenario: 'speed-course',
      flightStreaming: FlightStreaming.paced,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-sprint-180',
      physicsScenario: 'speed-course',
      flightStreaming: FlightStreaming.sprint,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-limited-180',
      physicsScenario: 'speed-course',
      modelProbes: ModelProbes.limited,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-combined-180',
      physicsScenario: 'speed-course',
      terrainHorizon: TerrainHorizon.near,
      flightStreaming: FlightStreaming.sprint,
      modelProbes: ModelProbes.limited,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-combined-72',
      physicsScenario: 'speed-slow-course',
      terrainHorizon: TerrainHorizon.near,
      flightStreaming: FlightStreaming.sprint,
      modelProbes: ModelProbes.limited,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-no-probes-180',
      physicsScenario: 'speed-probe-control',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-no-layers-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'stream-repeat-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
  ];

  // Matched native-layer and infrastructure controls retain the 180 km/h
  // course, Balanced raster and RF. Collision preference stays on; the
  // last infrastructure-off control also disables model probes. Diagnostic only.
  static const nativeLayerStudyMatrix = [
    BenchmarkCase(
      'native-reference-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-limited-probes-180',
      physicsScenario: 'speed-course',
      modelProbes: ModelProbes.limited,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-full-no-probes-180',
      physicsScenario: 'speed-probe-control',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-buildings-only-180',
      physicsScenario: 'speed-course',
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-structures-only-180',
      physicsScenario: 'speed-course',
      buildings: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-vegetation-only-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-limited-probes-180',
      physicsScenario: 'speed-course',
      modelProbes: ModelProbes.limited,
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-no-probes-180',
      physicsScenario: 'speed-probe-control',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-gpu-timing-180',
      physicsScenario: 'speed-course',
      gpuTiming: false,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-sprint-180',
      physicsScenario: 'speed-course',
      flightStreaming: FlightStreaming.sprint,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-sprint-no-probes-180',
      physicsScenario: 'speed-probe-control',
      flightStreaming: FlightStreaming.sprint,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-near-only-180',
      physicsScenario: 'speed-course',
      terrainHorizon: TerrainHorizon.near,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-near-sprint-180',
      physicsScenario: 'speed-course',
      terrainHorizon: TerrainHorizon.near,
      flightStreaming: FlightStreaming.sprint,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-near-sprint-limited-probes-180',
      physicsScenario: 'speed-course',
      terrainHorizon: TerrainHorizon.near,
      flightStreaming: FlightStreaming.sprint,
      modelProbes: ModelProbes.limited,
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-tunnels-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-obstacles-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-infrastructure-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-no-tunnels-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-no-obstacles-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: true,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-no-infrastructure-180',
      physicsScenario: 'speed-course',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-no-layers-no-infrastructure-no-probes-180',
      physicsScenario: 'speed-probe-control',
      buildings: false,
      structures: false,
      vegetation: false,
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-repeat-180',
      physicsScenario: 'speed-course',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    // Matched mobile visual-residency controls start with a fresh building
    // tileset and ordinary warmup; desktop reports the policy inapplicable.
    BenchmarkCase(
      'native-buildings-fixed-cache-180',
      physicsScenario: 'speed-course',
      structures: false,
      vegetation: false,
      mobileBuildingCacheMode: 'fixed',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-buildings-adaptive-cache-180',
      physicsScenario: 'speed-course',
      structures: false,
      vegetation: false,
      mobileBuildingCacheMode: 'adaptive',
      infrastructure: (
        tunnels: true,
        vectors: true,
        models: true,
        collisions: true,
      ),
    ),
    // Two full discovery passes, then test actual residency without pinning
    // tiles, suppressing network activity or weakening CPU collision.
    BenchmarkCase(
      'native-resident-buildings-180',
      physicsScenario: 'speed-course',
      structures: false,
      vegetation: false,
      rf: false,
      residentRenderControl: true,
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
    BenchmarkCase(
      'native-resident-buildings-no-probes-180',
      physicsScenario: 'speed-probe-control',
      structures: false,
      vegetation: false,
      rf: false,
      residentRenderControl: true,
      infrastructure: (
        tunnels: false,
        vectors: false,
        models: false,
        collisions: true,
      ),
    ),
  ];

  static Iterable<BenchmarkCase> order(
    int repetition, {
    bool tuning = false,
    bool infrastructure = false,
    bool discovery = false,
    bool adaptive = false,
    bool physics = false,
    bool acro = false,
    bool rfDistances = false,
    bool rfFailsafe = false,
    bool rfRescue = false,
    bool rfContinuous = false,
    bool thermalAdaptive = false,
    bool speedAcro = false,
    bool urbanStreaming = false,
    bool streamingStudy = false,
    bool nativeLayerStudy = false,
    String? speedScenario,
  }) {
    final cases = nativeLayerStudy
        ? nativeLayerStudyMatrix
        : streamingStudy
        ? streamingStudyMatrix
        : urbanStreaming
        ? urbanStreamingMatrix
        : speedAcro
        ? (speedScenario == null
              ? speedAcroMatrix
              : speedAcroMatrix
                    .where((c) => c.physicsScenario == speedScenario)
                    .toList())
        : thermalAdaptive
        ? thermalAdaptiveMatrix
        : rfContinuous
        ? rfContinuousMatrix
        : rfRescue
        ? rfRescueMatrix
        : rfFailsafe
        ? rfFailsafeMatrix
        : rfDistances
        ? rfDistanceMatrix
        : acro
        ? acroMatrix
        : physics
        ? physicsMatrix
        : adaptive
        ? adaptiveMatrix
        : discovery
        ? discoveryMatrix
        : infrastructure
        ? infrastructureMatrix
        : tuning
        ? structureMatrix
        : matrix;
    if (repetition == 3) {
      final offset = cases.length ~/ 2;
      return [...cases.skip(offset), ...cases.take(offset)];
    }
    return repetition.isOdd ? cases : cases.reversed;
  }
}

/// Compare selected source geometry and runway, not timing or worker order.
Map<String, Object?>? benchmarkSpeedPlan(Object? endpoint) {
  if (endpoint is! Map) return null;
  if (const [
    'speed-course',
    'speed-slow-course',
    'speed-probe-control',
    'speed-terrain-course',
  ].contains(endpoint['scenario'])) {
    final plan = endpoint['speedPlan'];
    return plan is Map ? {'course': plan} : null;
  }
  final target = endpoint['target'];
  final approach = endpoint['approachPlan'];
  if (target is! Map || approach is! Map) return null;
  return {
    'target': {
      for (final key in ['key', 'triangle', 'signature', 'kind', 'world'])
        key: target[key],
    },
    'approach': approach,
  };
}

/// Evidence emitted by the renderer when a real live RF publication is accepted.
bool benchmarkGeographicRfVerified(
  Map endpoint, {
  required bool failsafe,
  required bool rescue,
}) {
  final evidence = endpoint['rfPublicationEvidence'];
  if (evidence is! List || evidence.length != (failsafe ? 2 : 3)) return false;
  if (endpoint['contacts'] != 0 || endpoint['blockedSteps'] != 0) return false;
  for (final item in evidence) {
    if (item is! Map ||
        item['id'] == null ||
        item['ageMs'] is! num ||
        (item['ageMs'] as num) < 0 ||
        (item['ageMs'] as num) >= 5000) {
      return false;
    }
  }
  if (evidence.map((e) => (e as Map)['id']).toSet().length != evidence.length ||
      evidence[0]['visibility'] != 'clear' ||
      (!failsafe && evidence[1]['visibility'] != 'obstructed')) {
    return false;
  }
  if (!failsafe) return evidence[2]['visibility'] == 'clear';
  final activation = endpoint['rfActivationEvidence'];
  return activation is Map &&
      activation['id'] != null &&
      (activation['authoritative'] == true
          ? activation['activationQuality'] is num &&
                activation['lossThreshold'] is num &&
                (activation['activationQuality'] as num) >= 0 &&
                (activation['activationQuality'] as num) <=
                    (activation['lossThreshold'] as num) &&
                activation['lossTimeSeconds'] is num &&
                activation['activationDelaySeconds'] is num &&
                (activation['lossTimeSeconds'] as num) >=
                    (activation['activationDelaySeconds'] as num)
          : activation['visibility'] == 'obstructed') &&
      activation['ageMs'] is num &&
      (activation['ageMs'] as num) >= 0 &&
      (activation['ageMs'] as num) < 5000 &&
      activation['activationAgeMs'] is num &&
      (activation['activationAgeMs'] as num) >= 0 &&
      (activation['activationAgeMs'] as num) < 5000 &&
      endpoint[rescue
              ? 'liveRescueActivationVerified'
              : 'liveFailsafeHoldVerified'] ==
          true;
}

/// All time limits explicitly distinguish fixed-step simulated time and wall time.
bool benchmarkRfContinuityVerified(Map endpoint, int distance, int physicsHz) {
  final stats = endpoint['rfContinuity'];
  if (stats is! Map ||
      physicsHz <= 0 ||
      endpoint['terminalReason'] != 'rf-range-reached' ||
      endpoint['contacts'] != 0 ||
      endpoint['blockedSteps'] != 0) {
    return false;
  }
  final valid = stats['validSteps'],
      invalid = stats['invalidSteps'],
      maxGap = stats['maxInvalidSteps'],
      publicationGap = stats['maxPublicationIntervalMs'],
      range = stats['maxRangeMeters'],
      publications = stats['publications'];
  return valid is num &&
      invalid is num &&
      valid >= 0 &&
      invalid >= 0 &&
      valid + invalid > 0 &&
      valid + invalid == endpoint['steps'] &&
      valid / (valid + invalid) >= .99 &&
      maxGap is num &&
      maxGap >= 0 &&
      maxGap / physicsHz <= .5 &&
      publicationGap is num &&
      publicationGap >= 0 &&
      publicationGap <= 1500 &&
      publications is num &&
      publications >= 2 &&
      range is num &&
      range >= distance - 10;
}

/// A diagnostic policy must be observed at both endpoints, with the
/// same live building generation, and never claim an unsupported A/B.
Map<String, Object?> benchmarkMobileBuildingCacheEvidence(
  String mode,
  Object? start,
  Object? end,
) {
  final a = start is Map ? start['mobileBuildingCache'] : null;
  final b = end is Map ? end['mobileBuildingCache'] : null;
  final sameGeneration =
      start is Map &&
      end is Map &&
      start['residencyGeneration'] != null &&
      start['residencyGeneration'] == end['residencyGeneration'];
  final applicable =
      a is Map &&
      b is Map &&
      a['applicable'] == true &&
      b['applicable'] == true;
  bool matches(Object? observation) {
    if (observation is! Map || observation['mode'] != mode) return false;
    if (observation['applicable'] == false) {
      return observation['enabled'] == false;
    }
    final bytes = observation['cacheBytes'];
    final initial = observation['initialMiB'];
    final cap = observation['maximumMiB'];
    return observation['applicable'] == true &&
        observation['enabled'] == (mode == 'adaptive') &&
        bytes is num &&
        initial is num &&
        cap is num &&
        bytes >= initial * 1048576 &&
        bytes <= cap * 1048576 &&
        (mode != 'fixed' || bytes == initial * 1048576);
  }

  final stablePressure =
      a is Map &&
      b is Map &&
      a['memoryPressureEpoch'] is num &&
      a['memoryRecoveries'] is num &&
      a['memoryPressure'] is bool &&
      a['memoryPressureEpoch'] == b['memoryPressureEpoch'] &&
      a['memoryRecoveries'] == b['memoryRecoveries'] &&
      a['memoryPressure'] == b['memoryPressure'];
  final verified =
      sameGeneration &&
      matches(a) &&
      matches(b) &&
      a is Map &&
      b is Map &&
      a['applicable'] == b['applicable'] &&
      stablePressure;
  final pressureBlocked =
      a is Map && a['memoryPressure'] == true ||
      b is Map && b['memoryPressure'] == true;
  return {
    'mobileBuildingCacheStart': a,
    'mobileBuildingCacheEnd': b,
    'mobileBuildingCacheApplicable': applicable,
    'mobileBuildingCacheVerified': verified,
    'mobileBuildingCacheComparisonReady': applicable && verified,
    if (pressureBlocked)
      'mobileBuildingCacheUnavailableReason': 'memory-pressure',
    if (!pressureBlocked && !stablePressure)
      'mobileBuildingCacheUnavailableReason': 'memory-transition',
  };
}

/// Disabled layers may be quarantined or offline without invalidating a
/// diagnostic isolation pass. Requested layers must be both observed and ready.
Map<String, Object?> benchmarkLayerVisibilityEvidence(
  Map<String, bool> requested,
  Set<String> observed,
  Set<String> visible,
  Set<String> incomplete,
) {
  final verified = requested.entries.every(
    (layer) =>
        observed.contains(layer.key) &&
        layer.value == visible.contains(layer.key),
  );
  final requestedIncomplete = incomplete
      .where((layer) => requested[layer] == true)
      .toList();
  return {
    'layerSettingsVerified': verified,
    'requestedIncompleteLayers': requestedIncomplete,
    'layerVisibilityVerified': verified && requestedIncomplete.isEmpty,
  };
}

/// Compare only matching live tileset generations. Counters include the
/// measured interval and final evidence collection, not the discovery warmup.
Map<String, Object?> benchmarkStreamingDelta(
  Object? start,
  Object? end,
  num? seconds,
) {
  final output = <String, Object?>{};
  if (start is! Map || end is! Map) return output;
  for (final key in ['buildings', 'structures', 'vegetation']) {
    final a = start[key], b = end[key];
    if (a is! Map ||
        b is! Map ||
        a['residencyGeneration'] == null ||
        a['residencyGeneration'] != b['residencyGeneration']) {
      output[key] = {'verified': false};
      continue;
    }
    final values = <String, Object?>{'verified': true};
    for (final metric in [
      'tileLoads',
      'tileUnloads',
      'tileFailureCount',
      'cacheGrowths',
    ]) {
      final x = a[metric], y = b[metric];
      if (x is! num || y is! num || y < x) {
        values['verified'] = false;
        continue;
      }
      values[metric] = y - x;
      if (seconds != null && seconds > 0) {
        values['${metric}PerSimSecond'] = (y - x) / seconds;
      }
    }
    for (final metric in [
      'tileReloads',
      'tileRapidReloads',
      'tileUnidentifiedLoads',
      'tileHistoryEvictions',
      'renderableLoads',
      'renderableUnloads',
      'hierarchyLoads',
      'hierarchyUnloads',
      'unknownLoads',
      'unknownUnloads',
    ]) {
      final x = a[metric], y = b[metric];
      if (x is num && y is num && y >= x) {
        values[metric] = y - x;
        if (seconds != null && seconds > 0) {
          values['${metric}PerSimSecond'] = (y - x) / seconds;
        }
      }
    }
    final pa = a['processingPacing'], pb = b['processingPacing'];
    if (pa is Map && pb is Map) {
      values['processingPacing'] = {
        for (final metric in ['admitted', 'deferred', 'frames', 'totalMs'])
          if (pa[metric] is num &&
              pb[metric] is num &&
              (pb[metric] as num) >= (pa[metric] as num))
            metric: (pb[metric] as num) - (pa[metric] as num),
      };
    }
    final ra = a['distantRequests'], rb = b['distantRequests'];
    if (ra is Map && rb is Map) {
      values['distantRequests'] = {
        for (final metric in [
          'admitted',
          'deferred',
          'settled',
          'schedulerDeferred',
        ])
          if (ra[metric] is num &&
              rb[metric] is num &&
              (rb[metric] as num) >= (ra[metric] as num))
            metric: (rb[metric] as num) - (ra[metric] as num),
      };
    }
    final ca = a['nativeCpu'], cb = b['nativeCpu'];
    if (ca is Map && cb is Map) {
      values['nativeCpuWork'] = {
        for (final metric in [
          'workerComputeSamples',
          'workerComputeTotalMs',
          'workerTotalMs',
          'workerExtractTotalMs',
          'workerBvhTotalMs',
          'workerValidateTotalMs',
          'headerDecodeSamples',
          'headerDecodeTotalMs',
          'published',
          'reloadCacheLookups',
          'reloadCacheHits',
          'reloadCacheRejected',
          'reloadCacheBudgetDeferred',
          'reloadCacheRetained',
          'reloadCacheEvictions',
        ])
          if (ca[metric] is num &&
              cb[metric] is num &&
              (cb[metric] as num) >= (ca[metric] as num))
            metric: (cb[metric] as num) - (ca[metric] as num),
      };
    }
    final va = a['visualSse'], vb = b['visualSse'];
    if (va is Map &&
        vb is Map &&
        va['relaxedCalls'] is num &&
        vb['relaxedCalls'] is num &&
        (vb['relaxedCalls'] as num) >= (va['relaxedCalls'] as num)) {
      values['visualSseRelaxedCalls'] =
          (vb['relaxedCalls'] as num) - (va['relaxedCalls'] as num);
    }
    output[key] = values;
  }
  return output;
}

/// Keep RF-on scenarios strict. Only the two explicit resident controls
/// require a completed speed course with zero RF work.
bool benchmarkSpeedEvidence(BenchmarkCase variant, Map endpoint, Map result) {
  if (result['speedPlanReproduced'] != true) return false;
  if (!variant.residentRenderControl) {
    return endpoint['speedScenarioVerified'] == true;
  }
  final speed = endpoint['speedTest'];
  return !variant.rf &&
      endpoint['scenario'] == variant.physicsScenario &&
      endpoint['courseMotionVerified'] == true &&
      endpoint['terminalReason'] == 'speed-course-completed' &&
      endpoint['contacts'] == 0 &&
      speed is Map &&
      speed['rfPublications'] == 0 &&
      speed['rfValidSteps'] == 0 &&
      result['rfValidSnapshots'] == 0 &&
      result['rfRequestIdStart'] is int &&
      result['rfRequestIdStart'] == result['rfRequestIdEnd'];
}

/// A local observation is narrower than national coverage. Never use it to
/// override the full layer gate, even if all sampled camera scopes are clear.
String benchmarkStructureScope(Object? layer) {
  if (layer is! Map || layer['visible'] != true) return 'unobserved';
  if (layer['layerFailed'] != false ||
      layer['tileFailureCount'] != 0 ||
      !['ready', 'partial', 'loading'].contains(layer['state']) ||
      layer['state'] == 'partial' &&
          layer['partialReason'] != 'global-vertical-quarantine') {
    return 'layer-incomplete';
  }
  final q = layer['verticalQualification'];
  final scope = q is Map ? q['cameraMeshScope'] : null;
  final local = scope is Map ? scope['local'] : null;
  if (q is! Map ||
      scope is! Map ||
      local is! Map ||
      scope['manifestBoundsKnown'] != true ||
      scope['radiusM'] is! num ||
      (scope['radiusM'] as num) < 150 ||
      q['cameraCoverageUnknown'] != false) {
    return 'unknown';
  }
  if (q['cameraQuarantined'] == true) return 'quarantined';
  if (q['cameraNotResident'] == true) return 'not-resident';
  if (q['cameraQuarantined'] != false || q['cameraNotResident'] != false) {
    return 'unknown';
  }
  for (final key in [
    'failed',
    'rejectedRegions',
    'notRequested',
    'pending',
    'acceptedNotResident',
  ]) {
    if (local[key] is! int || local[key] < 0) return 'unknown';
    if (local[key] > 0) return key;
  }
  if (local['resident'] is! int || local['resident'] < 0) return 'unknown';
  return local['resident'] == 0 ? 'no-local-candidates' : 'local-resident';
}

/// Qualification is deliberately stricter than a warm HTTP cache. Missing
/// counters, changed generations, empty selection or pending terrain fail closed.
Map<String, Object?> benchmarkResidentRenderEvidence(
  Map<String, Object?> start,
  Map<String, Object?> end,
  Object? delta,
) {
  final before = start['layerStats'], after = end['layerStats'];
  final a = before is Map ? before['buildings'] : null;
  final b = after is Map ? after['buildings'] : null;
  final work = delta is Map ? delta['buildings'] : null;
  final cpu = work is Map ? work['nativeCpuWork'] : null;
  final nativeRender = end['nativeRenderWork'];
  final total = nativeRender is Map ? nativeRender['total'] : null;
  final layers = total is Map ? total['layers'] : null;
  final building = layers is Map ? layers['buildings'] : null;
  final tiles = building is Map ? building['tiles'] : null;
  final selectionObserved =
      tiles is Map && tiles['peak'] is num && (tiles['peak'] as num) > 0;
  final quiet =
      work is Map &&
      work['verified'] == true &&
      [
        'tileLoads',
        'tileUnloads',
        'renderableLoads',
        'renderableUnloads',
        'hierarchyLoads',
        'hierarchyUnloads',
        'tileFailureCount',
      ].every((key) => work[key] == 0) &&
      cpu is Map &&
      cpu['workerComputeSamples'] == 0;
  final cacheA = a is Map ? a['mobileBuildingCache'] : null;
  final cacheB = b is Map ? b['mobileBuildingCache'] : null;
  final pressureQuiet =
      cacheA is Map &&
      cacheB is Map &&
      cacheA['memoryPressure'] == false &&
      cacheB['memoryPressure'] == false &&
      cacheA['memoryPressureEpoch'] != null &&
      cacheA['memoryPressureEpoch'] == cacheB['memoryPressureEpoch'];
  final nativeReady =
      a is Map &&
      b is Map &&
      a['visible'] == true &&
      b['visible'] == true &&
      a['state'] == 'ready' &&
      b['state'] == 'ready' &&
      a['rootLoading'] == false &&
      b['rootLoading'] == false;
  final terrain = end['terrainStreaming'];
  return {
    'nativeResidentVerified':
        quiet && nativeReady && selectionObserved && pressureQuiet,
    'memoryPressureQuietVerified': pressureQuiet,
    'nativeCountersQuiet': quiet,
    'nativeEndpointsReady': nativeReady,
    'selectionObserved': selectionObserved,
    'terrainQuietVerified':
        start['pendingTerrainTiles'] == 0 &&
        terrain is Map &&
        terrain['pending'] == 0 &&
        terrain['peak'] == 0 &&
        terrain['batches'] == 0,
    'terrainStreaming': terrain,
    'note': 'Observed resident native buildings and terrain progress; not proof of complete world residency.',
  };
}

Map<String, Object?> benchmarkResidentRenderPair(
  List<Map<String, Object?>> runs,
  int repetition,
) {
  final pair = runs
      .where(
        (r) =>
            r['residentRenderControl'] == true && r['repetition'] == repetition,
      )
      .toList();
  final comparable =
      pair.length == 2 &&
      pair.every((r) => r['residentRenderComparisonReady'] == true);
  final thermal = pair.length != 2
      ? 'missing'
      : pair.every((r) => r['residentThermalEvidence'] == 'ready')
      ? 'ready'
      : pair.every((r) => r['residentThermalEvidence'] == 'unavailable')
      ? 'unavailable'
      : 'not-comparable';
  final matchedPlan =
      pair.length == 2 &&
      pair.first['speedPlan'] != null &&
      jsonEncode(pair.first['speedPlan']) == jsonEncode(pair.last['speedPlan']);
  return {
    'repetition': repetition,
    'cases': [for (final run in pair) run['case']],
    'observedResidentPair': comparable && matchedPlan,
    'matchedSpeedPlan': matchedPlan,
    'thermalComparison': thermal,
    'thermallyQualified': comparable && matchedPlan && thermal == 'ready',
  };
}

class DeveloperBenchmark extends ChangeNotifier with WidgetsBindingObserver {
  DeveloperBenchmark(this.globe);
  final GlobeController globe;
  final recording = DeveloperPerformanceRecording(
    sampleLimit: DeveloperPerformanceRecording.maxBenchmarkSamples,
  );
  bool active = false, _cancelled = false, _disposed = false;
  bool _fixedReference = false;
  final _lifecycleClock = Stopwatch();
  Map<String, Object?> _lifecycle = {};
  AppLifecycleState? _lastLifecycleState;

  void _startLifecycleEvidence() {
    _lifecycleClock
      ..reset()
      ..start();
    _lastLifecycleState = WidgetsBinding.instance.lifecycleState;
    _lifecycle = {
      'policy': !kIsWeb && defaultTargetPlatform == TargetPlatform.windows
          ? 'visible-unfocused-windows'
          : 'foreground-only',
      'initialState': _lastLifecycleState?.name,
      'lastState': _lastLifecycleState?.name,
      'inactiveTransitions': 0,
      'rendererVisibilitySamples': 0,
      'events': <Map<String, Object?>>[],
    };
  }

  String status = 'idle';
  String? error;
  int runIndex = 0, runCount = 0;
  int checkpointFailures = 0;

  Future<void> _checkpoint(Map<String, Object?> metadata) async {
    if (!DeveloperPerformanceRecording.checkpointSupported ||
        !globe.developerMenusEnabled ||
        _disposed ||
        runs.isEmpty) {
      return;
    }
    try {
      metadata['checkpointFailures'] = checkpointFailures;
      await recording.saveCheckpoint();
    } catch (_) {
      metadata['checkpointFailures'] = ++checkpointFailures;
    }
  }

  double progress = 0;
  final runs = <Map<String, Object?>>[];
  List<Map<String, dynamic>> portableRfHints = [];

  void importRfPackage(String raw) {
    if (active || raw.length > 1024 * 1024) {
      throw const FormatException('Invalid RF package');
    }
    final package = jsonDecode(raw);
    if (package is! Map ||
        package['schema'] != 1 ||
        package['kind'] != 'fpvmanager-rf-candidates' ||
        package['hints'] is! List ||
        (package['hints'] as List).length > 32) {
      throw const FormatException('Invalid RF package');
    }
    final hints = <Map<String, dynamic>>[];
    for (final h in package['hints'] as List) {
      if (h is! Map ||
          h['schema'] != 1 ||
          h['source'] != 'standard-swiss-terrain' ||
          h['configuration'] is! String ||
          (h['configuration'] as String).length > 24000 ||
          h['center'] is! int ||
          (h['center'] as int) < 0 ||
          (h['center'] as int) > 4 ||
          h['heading'] is! int ||
          (h['heading'] as int) < 0 ||
          (h['heading'] as int) > 15) {
        throw const FormatException('Invalid RF candidate');
      }
      if (![
        'continuous',
        'vertical',
        'horizontal-vertical',
      ].contains(h['transition'])) {
        throw const FormatException('Invalid RF transition');
      }
      final coordinates = <String, Map<String, num>>{};
      for (final key in ['pilot', 'point', 'clearPoint']) {
        final point = h[key];
        if (point is! Map ||
            point['latitude'] is! num ||
            point['longitude'] is! num) {
          throw const FormatException('Invalid RF coordinate');
        }
        final lat = point['latitude'] as num, lon = point['longitude'] as num;
        if (!lat.isFinite ||
            !lon.isFinite ||
            lat.abs() >= 89.9 ||
            lon.abs() > 180) {
          throw const FormatException('Invalid RF coordinate');
        }
        coordinates[key] = {'latitude': lat, 'longitude': lon};
      }
      hints.add({
        'schema': 1,
        'source': h['source'],
        'configuration': h['configuration'],
        'center': h['center'],
        'heading': h['heading'],
        'transition': h['transition'],
        ...coordinates,
      });
    }
    portableRfHints = hints;
    _notify();
  }

  String exportRfPackage() {
    final hints = <String, Map>{};
    for (final run in runs) {
      final hint = run['portableRfHint'];
      if (hint is Map && hint['configuration'] is String) {
        hints[hint['configuration'] as String] = hint;
      }
    }
    return jsonEncode({
      'schema': 1,
      'kind': 'fpvmanager-rf-candidates',
      'hints': hints.values.take(32).toList(),
    });
  }

  (int, int)? _terrainRevision;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!active || _cancelled) return;
    if (state != _lastLifecycleState) {
      _lastLifecycleState = state;
      _lifecycle['lastState'] = state.name;
      if (state == AppLifecycleState.inactive) {
        _lifecycle['inactiveTransitions'] =
            (_lifecycle['inactiveTransitions'] as int? ?? 0) + 1;
      }
      final events = _lifecycle['events'] as List<Map<String, Object?>>?;
      if (events != null) {
        if (events.length == 32) events.removeAt(0);
        events.add({
          'state': state.name,
          'elapsedMs': _lifecycleClock.elapsedMilliseconds,
        });
      }
    }
    if (benchmarkLifecycleCancels(
      state,
      allowVisibleInactive: _lifecycle['policy'] == 'visible-unfocused-windows',
    )) {
      _lifecycle['cancelReason'] = 'app-${state.name}';
      cancel();
    }
  }

  /// Refuse samples from an occluded WebView even if the native window only
  /// reported inactive (for example during remote-desktop disconnect).
  Future<Map<String, dynamic>> _scenePerformance({
    String action = 'snapshot',
    bool gpuTiming = true,
    bool benchmarkWarmup = false,
    bool physicsPhases = true,
    bool protectedObstacleIds = false,
  }) async {
    final report = await globe.scenePerformance(
      action: action,
      gpuTiming: gpuTiming,
      benchmarkWarmup: benchmarkWarmup,
      physicsPhases: physicsPhases,
      protectedObstacleIds: protectedObstacleIds,
    );
    _verifyRendererVisibility(report['rendererVisibility']);
    return report;
  }

  void _verifyRendererVisibility(Object? evidence) {
    final known = benchmarkRendererVisibilityKnown(evidence);
    if (known) {
      _lifecycle['rendererVisibilitySamples'] =
          (_lifecycle['rendererVisibilitySamples'] as int? ?? 0) + 1;
    }
    final hidden = benchmarkRendererHidden(evidence);
    final unfocusedWindows =
        _lifecycle['policy'] == 'visible-unfocused-windows' &&
        _lastLifecycleState == AppLifecycleState.inactive;
    if (hidden || (unfocusedWindows && !known)) {
      _lifecycle['cancelReason'] = hidden
          ? 'renderer-hidden'
          : 'renderer-visibility-unverified';
      if (!_fixedReference && runs.isNotEmpty) {
        runs.last['status'] = 'cancelled';
        runs.last['technicalCompletion'] = false;
        runs.last['scenarioValidation'] = 'not-exercised';
      }
      cancel();
      throw const _BenchmarkCancelled();
    }
  }

  void cancel() {
    if (!active || _cancelled) return;
    _cancelled = true;
    _lifecycle['cancelReason'] ??= 'explicit-cancel';
    status = 'cancelling';
    _notify();
    // Also interrupt an in-flight terrain preparation or replay start. The
    // operation's normal acknowledgement/timeout still precedes final cleanup.
    if (globe.isReady) {
      if (_fixedReference) {
        unawaited(
          globe.cancelFixedReferenceBenchmark().catchError((Object _) {}),
        );
      } else {
        unawaited(globe.controlRoutePlayback('stop').catchError((Object _) {}));
      }
    }
  }

  void check() {
    if (!active || _cancelled || _disposed || !globe.developerMenusEnabled) {
      throw const _BenchmarkCancelled();
    }
    if (!globe.isReady ||
        (!_fixedReference &&
            (!globe.terrainAvailable ||
                globe.terrainRevision != _terrainRevision))) {
      throw StateError('Terrain or renderer changed during benchmark');
    }
  }

  /// Fixed offline renderer workload. Its throughput is independent of the
  /// display refresh target; unlike geographic flights it does not exercise RF,
  /// streamed tiles, physics or navigation.
  Future<void> runFixedReference({
    required int repetitions,
    required String platform,
    required Future<void> Function() quiesceProfiler,
  }) async {
    if (active || repetitions < 1 || repetitions > 3) {
      throw StateError('Invalid fixed reference benchmark');
    }
    globe.beginBenchmark(offline: true);
    _fixedReference = true;
    active = true;
    _cancelled = false;
    error = null;
    status = 'preparing';
    runIndex = 0;
    runCount = repetitions;
    progress = 0;
    checkpointFailures = 0;
    runs.clear();
    recording.clear();
    _startLifecycleEvidence();
    WidgetsBinding.instance.addObserver(this);
    _notify();
    final resources = DeveloperDeviceResources();
    final metadata = <String, Object?>{
      'kind': 'fixed-renderer-benchmark',
      'lifecycle': _lifecycle,
      'matrix': 'cross-platform-720p-v1',
      'diagnosticOnly': true,
      'applicationVersion': sceneryApplicationVersion,
      'applicationBuildNumber': applicationBuildNumber,
      'platform': platform,
      'repetitions': repetitions,
      'runs': runs,
      'cachePolicy': 'new-local-scene-fixed-warmup',
    };
    try {
      metadata['keepScreenOnApplied'] = await resources.keepScreenOn(true);
      await quiesceProfiler();
      check();
      recording.start(metadata: metadata);
      for (var repetition = 1; repetition <= repetitions; repetition++) {
        check();
        runIndex = repetition;
        status = 'measuring';
        _notify();
        final lifecycleStartMs = _lifecycleClock.elapsedMilliseconds;
        final before = await resources.sample(force: true);
        check();
        final report = await globe.runFixedReferenceBenchmark();
        _verifyRendererVisibility(report['rendererVisibility']);
        check();
        final after = await resources.sample(force: true);
        check();
        final raster = report['raster'];
        final fixture = report['fixture'];
        final blocks = report['blocks'];
        final fps = report['throughputFps'];
        if (raster is! Map ||
            raster['width'] != 1280 ||
            raster['height'] != 720 ||
            raster['msaa'] != 1 ||
            raster['webgl2'] != true ||
            fixture is! Map ||
            fixture['id'] != 'fpv-offline-city-720p-v1' ||
            report['frames'] != 180 ||
            blocks is! List ||
            blocks.length != 9 ||
            fps is! num ||
            !fps.isFinite ||
            fps <= 0) {
          throw StateError('Invalid fixed reference measurements');
        }
        final first = recording.count;
        for (final block in blocks) {
          recording.add(
            {
              'fixedReference': Map<String, dynamic>.from(block as Map),
              'canvas': {
                'bufferWidth': raster['width'],
                'bufferHeight': raster['height'],
                'resolutionScale': 1,
              },
              'renderer': report['renderer'],
            },
            {
              'benchmarkCase': 'offline-city-720p',
              'benchmarkRepetition': repetition,
            },
          );
        }
        final thermal = [
          before?['thermalStatus'],
          after?['thermalStatus'],
        ].whereType<num>();
        final classification = thermal.isEmpty
            ? 'unavailable'
            : thermal.any((v) => v > 1)
            ? 'hot'
            : 'normal';
        runs.add({
          'case': 'offline-city-720p',
          'repetition': repetition,
          'lifecycleStartMs': lifecycleStartMs,
          'lifecycleEndMs': _lifecycleClock.elapsedMilliseconds,
          'status': 'finished',
          'measurementKind': 'fixed-renderer-throughput',
          'technicalCompletion': true,
          'scenarioValidation': 'observed',
          'firstSample': first,
          'sampleCount': recording.count - first,
          'medianFps': fps,
          'medianFrameP95Ms': report['p95RenderMs'],
          'thermalClassification': classification,
          'powerSaveObserved':
              [
                before?['powerSaveMode'],
                after?['powerSaveMode'],
              ].whereType<bool>().isEmpty
              ? null
              : before?['powerSaveMode'] == true ||
                    after?['powerSaveMode'] == true,
          'nonInteractiveObserved':
              [
                before?['interactive'],
                after?['interactive'],
              ].whereType<bool>().isEmpty
              ? null
              : before?['interactive'] == false ||
                    after?['interactive'] == false,
          'deviceResourcesBefore': before,
          'deviceResourcesAfter': after,
          'fixedReference': report,
        });
        progress = repetition / repetitions;
        await _checkpoint(metadata);
        _notify();
      }
      status = 'completed';
    } catch (_) {
      metadata['failureStage'] = status;
      status = _cancelled ? 'cancelled' : 'failed';
      error = _cancelled ? null : 'Fixed reference interrupted. Requires visible WebGL2 renderer and exact 720p buffer.';
    } finally {
      final cleanupErrors = <String>[];
      if (!await resources.keepScreenOn(false) &&
          metadata['keepScreenOnApplied'] == true) {
        cleanupErrors.add('keep-screen-on');
      }
      try {
        await globe.cancelFixedReferenceBenchmark();
      } catch (_) {
        cleanupErrors.add('renderer');
      } finally {
        try {
          await globe.endBenchmark(offline: true);
        } catch (_) {
          cleanupErrors.add('benchmark-ownership');
        }
      }
      if (cleanupErrors.isNotEmpty) {
        status = 'cleanup-failed';
        error =
            'Could not confirm fixed reference cleanup. Reload the renderer.';
      }
      if (status == 'cancelled' &&
          [
            'renderer-hidden',
            'renderer-visibility-unverified',
          ].contains(_lifecycle['cancelReason'])) {
        error = 'Benchmark interrupted: renderer visibility could not be maintained. Keep the Windows window visible.';
      }
      metadata['status'] = status;
      metadata['cleanupErrors'] = cleanupErrors;
      recording.stop();
      await _checkpoint(metadata);
      WidgetsBinding.instance.removeObserver(this);
      _lifecycleClock.stop();
      if (!globe.developerMenusEnabled || _disposed) {
        recording.clear();
        runs.clear();
        status = 'idle';
        error = null;
      }
      _fixedReference = false;
      active = false;
      progress = 0;
      _notify();
    }
  }

  Future<void> run(
    FlightRoute route,
    SimulationSettings settings, {
    required int repetitions,
    bool structureTuning = false,
    bool infrastructureTuning = false,
    bool discoveryTuning = false,
    bool adaptiveTuning = false,
    bool physicsTuning = false,
    bool acroPhysics = false,
    bool rfDistances = false,
    bool rfFailsafe = false,
    bool rfRescue = false,
    bool rfContinuous = false,
    bool thermalAdaptive = false,
    bool speedAcro = false,
    bool urbanStreaming = false,
    bool streamingStudy = false,
    bool nativeLayerStudy = false,
    String? speedScenario,
    bool standardizeExtras = false,
    bool enableBenchmarkExtras = false,
    bool? benchmarkTunnels,
    bool? benchmarkObstacles,
    bool rotationTest = false,
    bool thermalControl = false,
    required String platform,
    required Future<void> Function() quiesceProfiler,
  }) async {
    if (nativeLayerStudy) streamingStudy = true;
    if (streamingStudy && urbanStreaming) {
      throw StateError('Choose one benchmark matrix');
    }
    if (urbanStreaming || streamingStudy) speedAcro = true;
    if (speedScenario != null &&
        (urbanStreaming ||
            streamingStudy ||
            !speedAcro ||
            !BenchmarkCase.speedAcroMatrix.any(
              (c) => c.physicsScenario == speedScenario,
            ))) {
      throw ArgumentError('Invalid Acro scenario');
    }
    if (speedAcro) {
      if (thermalAdaptive ||
          rfDistances ||
          rfFailsafe ||
          rfRescue ||
          rfContinuous ||
          structureTuning ||
          infrastructureTuning ||
          discoveryTuning ||
          adaptiveTuning) {
        throw StateError('Choose one benchmark matrix');
      }
      physicsTuning = true;
      acroPhysics = true;
    }
    if (thermalAdaptive) {
      if (structureTuning ||
          infrastructureTuning ||
          discoveryTuning ||
          adaptiveTuning ||
          rfDistances ||
          rfFailsafe ||
          rfRescue ||
          rfContinuous) {
        throw StateError('Choose one benchmark matrix');
      }
      physicsTuning = true;
      acroPhysics = true;
      thermalControl = true;
    }
    if (active ||
        route.waypoints.isEmpty ||
        repetitions < 1 ||
        repetitions > 3 ||
        (acroPhysics && !physicsTuning) ||
        ((rfDistances || rfFailsafe || rfRescue || rfContinuous) &&
            !acroPhysics) ||
        [
              rfDistances,
              rfFailsafe,
              rfRescue,
              rfContinuous,
            ].where((v) => v).length >
            1) {
      throw StateError('Invalid benchmark request');
    }
    if ([
          structureTuning,
          infrastructureTuning,
          discoveryTuning,
          adaptiveTuning,
          physicsTuning,
        ].where((v) => v).length >
        1) {
      throw StateError('Choose one benchmark matrix');
    }
    final standardized =
        standardizeExtras ||
        infrastructureTuning ||
        discoveryTuning ||
        adaptiveTuning ||
        physicsTuning;
    final tunnelsEnabled =
        !discoveryTuning && (benchmarkTunnels ?? enableBenchmarkExtras);
    final obstaclesEnabled =
        !discoveryTuning && (benchmarkObstacles ?? enableBenchmarkExtras);
    final extrasProfile =
        infrastructureTuning || adaptiveTuning || physicsTuning
        ? 'per-case'
        : !standardized
        ? 'original'
        : tunnelsEnabled
        ? (obstaclesEnabled ? 'models-on' : 'tunnels-only')
        : (obstaclesEnabled ? 'obstacles-only' : 'off');
    final originalRadio = globe.liveRadio.settings;
    // Preserve the current graphics, FOV, physics and lighting mode. Fix the
    // lighting clock when enabled. Use the same captured settings for all runs.
    final fixed = settings.withCameraTilt(
      standardized ? 0.0 : settings.cameraTiltDegrees,
      cameraFovDegrees: standardized ? 100.0 : settings.cameraFovDegrees,
      // Compare the actual profile raster settings, even if the user's
      // manual flight preference pins every profile to the same scale.
      useProfileRenderScale: urbanStreaming || streamingStudy,
      graphicsProfile: streamingStudy
          ? SimulationGraphicsProfile.balanced
          : null,
      // Keep established qualification matrices comparable to their baseline.
      terrainHorizon: TerrainHorizon.standard,
      flightStreaming: FlightStreaming.standard,
      modelProbes: ModelProbes.standard,
      hdFlightResolution: false,
      adaptiveRendering: false,
      physicsModel: physicsTuning ? SimulationPhysicsModel.advanced : null,
      sceneTime: SceneTime(
        enabled: settings.sceneTime.enabled || globe.realisticLighting,
        fixedUtc: settings.sceneTime.fixedUtc ?? DateTime.utc(2026, 6, 21, 12),
      ),
    );
    final command = RoutePlaybackRequest(route, fixed).command;
    final routeHash = sha256
        .convert(
          utf8.encode(
            jsonEncode({
              'points': command['points'],
              'recorded': command['recorded'],
              'defaultSpeed': command['defaultSpeedMetersPerSecond'],
              'defaultAgl': command['defaultAglMeters'],
            }),
          ),
        )
        .toString();
    globe.beginBenchmark();
    active = true;
    _startLifecycleEvidence();
    WidgetsBinding.instance.addObserver(this);
    _cancelled = false;
    _terrainRevision = globe.terrainRevision;
    error = null;
    runIndex = 0;
    runCount =
        (nativeLayerStudy
            ? BenchmarkCase.nativeLayerStudyMatrix.length
            : streamingStudy
            ? BenchmarkCase.streamingStudyMatrix.length
            : urbanStreaming
            ? BenchmarkCase.urbanStreamingMatrix.length
            : speedAcro
            ? (speedScenario == null ? BenchmarkCase.speedAcroMatrix.length : 1)
            : thermalAdaptive
            ? BenchmarkCase.thermalAdaptiveMatrix.length
            : rfContinuous
            ? BenchmarkCase.rfContinuousMatrix.length
            : rfRescue
            ? BenchmarkCase.rfRescueMatrix.length
            : rfFailsafe
            ? BenchmarkCase.rfFailsafeMatrix.length
            : rfDistances
            ? BenchmarkCase.rfDistanceMatrix.length
            : acroPhysics
            ? BenchmarkCase.acroMatrix.length
            : physicsTuning
            ? BenchmarkCase.physicsMatrix.length
            : adaptiveTuning
            ? BenchmarkCase.adaptiveMatrix.length
            : discoveryTuning
            ? BenchmarkCase.discoveryMatrix.length
            : infrastructureTuning
            ? BenchmarkCase.infrastructureMatrix.length
            : structureTuning
            ? BenchmarkCase.structureMatrix.length
            : BenchmarkCase.matrix.length) *
        repetitions;
    final limitSeconds = repetitions == 1
        ? 60
        : acroPhysics
        ? 50
        : 35;
    progress = 0;
    runs.clear();
    recording.clear();
    status = 'preparing';
    _notify();
    final resources = DeveloperDeviceResources();
    final metadata = <String, Object?>{
      'deviceResourceSamplingIntervalMs': 5000,
      'lifecycle': _lifecycle,
      'thermalControlRequested': thermalControl,
      'kind': physicsTuning
          ? 'active-flight-physics-benchmark'
          : 'route-playback-benchmark',
      'routeSha256': routeHash,
      'referenceOrigin': {
        'latitude': route.waypoints.first.position.latitude,
        'longitude': route.waypoints.first.position.longitude,
        'site': benchmarkReferenceSite(
          route.waypoints.first.position.latitude,
          route.waypoints.first.position.longitude,
        ),
      },
      'selectedSpeedScenario': ?speedScenario,
      'cachePolicy':
          structureTuning ||
              infrastructureTuning ||
              discoveryTuning ||
              adaptiveTuning ||
              physicsTuning
          ? (physicsTuning
                ? 'compatible-resident-structures-per-physics-matrix'
                : 'fresh-structures-tileset-per-case-warmup-no-http-cache-flush')
          : 'resident-warmup-pass-per-case-no-cache-flush',
      if (streamingStudy) 'diagnosticOnly': true,
      'matrix': nativeLayerStudy
          ? 'native-layer-isolation-v8'
          : streamingStudy
          ? 'flight-streaming-isolation-v1'
          : urbanStreaming
          ? 'urban-streaming-profiles-v7'
          : speedAcro
          ? 'acro-speed-native-v10'
          : thermalAdaptive
          ? 'thermal-adaptive-continuous-v1'
          : physicsTuning
          ? (acroPhysics
                ? (rfContinuous
                      ? 'geographic-rf-continuous-v2'
                      : rfRescue
                      ? 'geographic-rf-rescue-v4'
                      : rfFailsafe
                      ? 'geographic-rf-hold-v4'
                      : rfDistances
                      ? 'geographic-rf-distances-v4'
                      : 'active-acro-physics-v4')
                : 'active-flight-physics-v1')
          : adaptiveTuning
          ? 'adaptive-rendering-v6'
          : discoveryTuning
          ? 'bridge-discovery-v1'
          : infrastructureTuning
          ? 'infrastructure-v1'
          : structureTuning
          ? 'structures-tuning-v9'
          : 'layers-v2',
      'repetitions': repetitions,
      'runs': runs,
      'platform': platform,
      'applicationVersion': sceneryApplicationVersion,
      'applicationBuildNumber': applicationBuildNumber,
      'graphicsProfile': fixed.graphicsProfile.name,
      'physicsHz': fixed.physicsStepHz,
      if (physicsTuning) 'simulationConfiguration': fixed.toJson(),
      if (physicsTuning)
        'simulationConfigurationSha256': sha256
            .convert(utf8.encode(jsonEncode(fixed.toJson())))
            .toString(),
      'msaaMode': fixed.msaaMode.name,
      'renderScale': fixed.renderScale,
      if (urbanStreaming || streamingStudy)
        'originalRenderScale': settings.renderScale,
      'adaptiveTargetFps': fixed.adaptiveTargetFps,
      'adaptiveMaxStructuresSse': fixed.adaptiveMaxStructuresSse,
      'adaptiveMinRenderScale': fixed.adaptiveMinRenderScale,
      'cameraFovDegrees': fixed.cameraFovDegrees,
      'cameraTiltDegrees': fixed.cameraTiltDegrees,
      'standardizeExtras': standardized,
      'extrasProfile': extrasProfile,
      'rotationTestRequested': rotationTest && !physicsTuning,
      if (physicsTuning)
        'physicsInputScript': acroPhysics
            ? 'acro-targeted-v2'
            : 'gps-stick-six-phases-v1',
      if (physicsTuning) 'physicsFlightMode': acroPhysics ? 'acro' : 'gps',
      'warmupDiagnostics': 'separate-summary-no-http-cache-flush',
      'infrastructureDiagnosticsVersion': 2,
      'bridgeGeometryPolicy': 'spatial-chunks-v1',
      'bridgeDiscoveryPolicy': 'bounded-axis-sweeps-session-reuse-v2',
      'obstacleVisualPolicy': 'distance-projected-size-hysteresis',
      'collisionPolicy': physicsTuning
          ? 'active-advanced-fixed-step-original-obstacle-meshes'
          : 'playback-probes-no-fixed-step-physics-original-obstacle-meshes',
      'originalMapSettings': globe.benchmarkMapSettings,
      'sceneTime': fixed.sceneTime.toJson(),
      'rfPolicy': (rfContinuous || thermalAdaptive)
          ? 'fixed-station-continuous-flight'
          : rfDistances || rfFailsafe || rfRescue
          ? 'same-profile-remote-station'
          : 'same-profile-spawn-station',
      if (physicsTuning) 'rfProfiles': originalRadio.rfProfiles.toJson(),
      'rfProfileSha256': sha256
          .convert(utf8.encode(jsonEncode(originalRadio.rfProfiles.toJson())))
          .toString(),
      'playbackSpeed': 1.0,
    };
    try {
      metadata['keepScreenOnApplied'] = await resources.keepScreenOn(true);
      await quiesceProfiler();
      check();
      if (standardized) {
        await globe.setBenchmarkExtras(
          infrastructureTuning || adaptiveTuning || physicsTuning
              ? false
              : tunnelsEnabled,
          obstaclesEnabled: physicsTuning
              ? true
              : infrastructureTuning || adaptiveTuning
              ? false
              : obstaclesEnabled,
          obstacleModelsEnabled: physicsTuning ? true : null,
        );
      }
      check();
      final mapSettings = globe.benchmarkMapSettings;
      metadata['mapSettings'] = mapSettings;
      final prepared = await globe.prepareBenchmark(
        route,
        fixed,
        limitSeconds: limitSeconds,
        acroPhysics: acroPhysics,
      );
      check();
      metadata['benchmarkTerrainMode'] = prepared['terrainMode'] ?? 'unknown';
      if (prepared['terrainMode'] == 'bkg-native-agl') {
        if (rfDistances ||
            rfFailsafe ||
            rfRescue ||
            rfContinuous ||
            thermalAdaptive) {
          throw StateError(
            'Geographic RF qualification requires standard Swiss terrain',
          );
        }
        metadata['portableRfHintsIgnored'] = portableRfHints.isNotEmpty;
      } else if (portableRfHints.isNotEmpty) {
        await globe.setBenchmarkRfHints(portableRfHints);
      }
      final duration = (prepared['duration'] as num).toDouble();
      // Leave headroom for slower-than-real-time playback and the bounded export.
      if (!duration.isFinite || duration < 10 || duration > limitSeconds) {
        throw StateError('Route must last 10–$limitSeconds seconds');
      }
      metadata['routeDurationSeconds'] = duration;
      metadata['sourceRouteDurationSeconds'] = prepared['sourceDuration'];
      metadata['recordedRoute'] = prepared['recorded'] == true;
      checkpointFailures = 0;
      recording.start(metadata: metadata);
      metadata['status'] = 'running';
      for (var repeat = 1; repeat <= repetitions; repeat++) {
        for (final variant in BenchmarkCase.order(
          repeat,
          tuning: structureTuning,
          infrastructure: infrastructureTuning,
          discovery: discoveryTuning,
          adaptive: adaptiveTuning,
          physics: physicsTuning,
          acro: acroPhysics,
          rfDistances: rfDistances,
          rfFailsafe: rfFailsafe,
          rfRescue: rfRescue,
          rfContinuous: rfContinuous,
          thermalAdaptive: thermalAdaptive,
          speedAcro: speedAcro,
          urbanStreaming: urbanStreaming,
          streamingStudy: streamingStudy,
          nativeLayerStudy: nativeLayerStudy,
          speedScenario: speedScenario,
        )) {
          check();
          runIndex++;
          progress = 0;
          final result = <String, Object?>{
            'case': variant.id,
            if (streamingStudy) ...{
              'targetKmh': variant.physicsScenario == 'speed-slow-course'
                  ? 72
                  : 180,
              'terrainHorizon': variant.terrainHorizon.name,
              if (variant.mobileBuildingCacheMode != null)
                'mobileBuildingCacheMode': variant.mobileBuildingCacheMode,
              'flightStreaming': variant.flightStreaming.name,
              'modelProbes': variant.physicsScenario == 'speed-probe-control'
                  ? 'disabled'
                  : variant.modelProbes.name,
            },
            'repetition': repeat,
            'status': 'warming',
            'firstSample': recording.count,
            'lifecycleStartMs': _lifecycleClock.elapsedMilliseconds,
            'layers': variant.layers,
            if (variant.infrastructure != null)
              'infrastructureRequested': {
                'schematicTunnels': variant.infrastructure!.tunnels,
                'obstacleVectors': variant.infrastructure!.vectors,
                'obstacleModels': variant.infrastructure!.models,
                'modelCollisions': variant.infrastructure!.collisions,
              },
            'rfEnabled': variant.rf,
            if (variant.residentRenderControl) 'residentRenderControl': true,
            'gpuTiming': variant.gpuTiming,
            'adaptiveRequested': variant.adaptive,
            'graphicsProfileRequested':
                (variant.graphicsProfile ?? fixed.graphicsProfile).name,
            if (thermalAdaptive)
              'adaptiveTargetFpsRequested': variant.adaptiveTargetFps,
            if (physicsTuning) 'physicsPhasesRequested': variant.physicsPhases,
            if (acroPhysics) 'physicsScenario': variant.physicsScenario,
            if (variant.rfDistance != null)
              'requestedRfDistanceMeters': variant.rfDistance,
            if (variant.rfFailsafe) 'liveFailsafeRequested': true,
            if (variant.rfRescue) 'liveGpsRescueRequested': true,
            if (variant.structureTuning != null)
              'structureTuning': variant.structureTuning,
          };
          runs.add(result);
          status = '${variant.id}: warmup';
          _notify();
          try {
            Future<void> thermalPreflight(String key) async {
              if (!thermalControl) return;
              final cooling = Stopwatch()..start();
              final coolingSamples = <Map<String, Object?>>[];
              status = '${variant.id}: thermal preflight';
              _notify();
              String outcome = 'unavailable';
              var consecutiveLightSamples = 0;
              final previousRadio = globe.liveRadio.settings;
              try {
                await globe.liveRadio.configure(
                  LiveRadioSettings(
                    enabled: false,
                    useSpawn: previousRadio.useSpawn,
                    signal: previousRadio.signal,
                    rfProfiles: previousRadio.rfProfiles,
                    showGroundStationMarker:
                        previousRadio.showGroundStationMarker,
                    showSignalPath: previousRadio.showSignalPath,
                  ),
                );
                await globe.setBenchmarkCooldown(true);
                while (true) {
                  check();
                  final snapshot = await resources.sample(force: true);
                  if (snapshot != null) coolingSamples.add(snapshot);
                  final thermal = snapshot?['thermalStatus'];
                  if (thermal is! num) break;
                  consecutiveLightSamples = thermal <= 1
                      ? consecutiveLightSamples + 1
                      : 0;
                  if (consecutiveLightSamples >=
                      (variant.residentRenderControl ? 2 : 1)) {
                    outcome = 'ready';
                    break;
                  }
                  if (cooling.elapsed >= const Duration(minutes: 3)) {
                    outcome = 'timeout-hot';
                    break;
                  }
                  await Future<void>.delayed(const Duration(seconds: 5));
                }
              } finally {
                try {
                  await globe.setBenchmarkCooldown(false);
                } finally {
                  await globe.liveRadio.configure(previousRadio);
                }
              }
              result[key] = {
                'quiescentRequested': true,
                'outcome': outcome,
                'wallMs': cooling.elapsedMilliseconds,
                'samples': coolingSamples,
              };
              check();
            }

            await thermalPreflight('thermalPreflight');
            status = '${variant.id}: warmup';
            _notify();
            final infra = variant.infrastructure;
            if (infra != null) {
              // Capture setup costs separately from the two playback passes.
              final beforeSetup = await _scenePerformance(
                action: 'start',
                benchmarkWarmup: true,
              );
              final setupClock = Stopwatch()..start();
              await globe.setBenchmarkExtras(
                infra.tunnels,
                obstaclesEnabled: infra.vectors,
                obstacleModelsEnabled: infra.models,
                modelCollisionsEnabled: infra.collisions,
              );
              check();
              final setup = await _scenePerformance();
              result['setup'] = {
                'wallMs': setupClock.elapsedMilliseconds,
                'initialInfrastructure': beforeSetup['infrastructure'],
                'infrastructure': setup['infrastructure'],
                'bridgeSupports': setup['bridgeSupports'],
              };
              await _scenePerformance(action: 'stop');
              check();
            }
            final effectiveMapSettings = globe.benchmarkMapSettings;
            if (infra != null) result['mapSettings'] = effectiveMapSettings;
            await globe.setBenchmarkLayers(
              variant.layers,
              structureTuning: variant.structureTuning,
              adaptive: variant.adaptive,
              preserveStructures: physicsTuning,
              mobileBuildingCacheMode: variant.mobileBuildingCacheMode,
            );
            check();
            await globe.liveRadio.configure(
              LiveRadioSettings(
                enabled: variant.rf,
                useSpawn: true,
                showGroundStationMarker: originalRadio.showGroundStationMarker,
                showSignalPath: originalRadio.showSignalPath,
                signal: originalRadio.signal,
                rfProfiles: originalRadio.rfProfiles,
              ),
            );
            check();
            double passDuration = speedAcro ? 150.0 : duration;
            Future<bool> configureRemoteStation() async {
              final scene = await _scenePerformance();
              final endpoint = scene['activeFlightBenchmark'];
              final plan = endpoint is Map
                  ? endpoint['geographicRfPlan']
                  : null;
              final pilot = plan is Map ? plan['pilot'] : null;
              result['rfPlanning'] = endpoint is Map
                  ? endpoint['rfPlanning']
                  : null;
              if (pilot is! Map ||
                  pilot['latitude'] is! num ||
                  pilot['longitude'] is! num) {
                result.remove('geographicRfStation');
                return false;
              }
              passDuration = duration;
              final seconds = plan is Map ? plan['plannedSeconds'] : null;
              if (seconds is num &&
                  seconds.isFinite &&
                  seconds >= duration &&
                  seconds <=
                      (variant.physicsScenario == 'rf-continuous'
                          ? 1800
                          : 150)) {
                passDuration = seconds.toDouble();
              }
              result['plannedDurationSeconds'] = passDuration;
              if (result['warmup'] == null) {
                result['warmupGeographicRfPlan'] = plan;
              } else {
                final warmPlan = result['warmupGeographicRfPlan'];
                result['rfPlanReproduced'] =
                    warmPlan is Map && jsonEncode(warmPlan) == jsonEncode(plan);
              }
              result['geographicRfPlan'] = plan;
              if (endpoint is Map) {
                result['portableRfHint'] = endpoint['portableRfHint'];
              }
              final signal = SignalSettings.fromJson({
                ...originalRadio.signal.toJson(),
                'latitude': pilot['latitude'],
                'longitude': pilot['longitude'],
              });
              await globe.liveRadio.configure(
                LiveRadioSettings(
                  enabled: true,
                  useSpawn: false,
                  signal: signal,
                  rfProfiles: originalRadio.rfProfiles,
                  showGroundStationMarker:
                      originalRadio.showGroundStationMarker,
                  showSignalPath: originalRadio.showSignalPath,
                ),
              );
              result['geographicRfStation'] = pilot;
              return true;
            }

            // Profile the first pass independently. It is a fresh Structures
            // working set, not a cold HTTP/browser session. Do not freeze during
            // warmup; the frozen A/B variant must finish discovering geometry.
            final initialWarmup = await _scenePerformance(
              action: 'start',
              gpuTiming: variant.gpuTiming,
              benchmarkWarmup: true,
              physicsPhases: variant.physicsPhases,
            );
            final passSettings = fixed.withCameraTilt(
              fixed.cameraTiltDegrees,
              graphicsProfile: variant.graphicsProfile,
              terrainHorizon: variant.terrainHorizon,
              flightStreaming: variant.flightStreaming,
              modelProbes: variant.modelProbes,
              adaptiveRendering: variant.adaptive,
              adaptiveTargetFps: variant.adaptiveTargetFps,
            );
            await globe.startBenchmarkPlayback(
              route,
              passSettings,
              activePhysics: physicsTuning,
              acroPhysics: acroPhysics,
              physicsScenario: variant.physicsScenario,
              rfDistance: variant.rfDistance,
              rfFailsafe: variant.rfFailsafe,
              rfRescue: variant.rfRescue,
              thermalAdaptive: thermalAdaptive,
            );
            check();
            if (variant.rfDistance != null && !await configureRemoteStation()) {
              result['status'] = 'skipped-no-rf-corridor';
              result['scenarioValidation'] = 'not-exercised';
              result['technicalCompletion'] = false;
              result['sampleCount'] =
                  recording.count - (result['firstSample'] as int);
              await globe.exitSimulation();
              await _scenePerformance(action: 'stop');
              check();
              continue;
            }
            if (speedAcro) {
              final warmStart = await _scenePerformance(
                protectedObstacleIds: true,
              );
              result['warmupSpeedPlan'] = benchmarkSpeedPlan(
                warmStart['activeFlightBenchmark'],
              );
            }
            if (physicsTuning) {
              result['warmupStartup'] =
                  (await _scenePerformance())['flightStartup'];
              await globe.controlRoutePlayback('resume');
              check();
            }
            final warmClock = Stopwatch()..start();
            final warmResources = <Map<String, Object?>>[];
            final warmFps = <double>[];
            var warmSamples = 0, warmSupports = 0;
            int? firstSupportMs, firstComputedMs, firstPublishedMs;
            var warmMaxComputed = 0, warmMaxPublished = 0;
            Map<String, Object?> warmCounters = {};
            Object? warmAdaptive;
            Object? warmInfrastructure;
            await _waitPass(
              passDuration,
              allowInitialPaused: physicsTuning,
              allowEarlyFinished: speedAcro,
              sampleIntervalMs: acroPhysics ? 1500 : 1000,
              sample: () async {
                final scene = await _scenePerformance();
                check();
                final resource = await resources.sample();
                if (resource != null) {
                  warmResources.add(resource);
                  if (variant.adaptive) {
                    await globe.setAdaptiveThermalStatus(
                      resource['thermalStatus'] as int?,
                    );
                  }
                }
                warmSamples++;
                warmInfrastructure = scene['infrastructure'];
                warmAdaptive = scene['adaptiveRendering'];
                final fps = scene['renderFps'];
                if (fps is num && fps.isFinite) warmFps.add(fps.toDouble());
                final supports = scene['bridgeSupports'];
                if (supports is Map) {
                  final computed = supports['computedSupports'];
                  final published = supports['visibleSupports'];
                  if (computed is int && computed > warmMaxComputed) {
                    warmMaxComputed = computed;
                  }
                  if (computed is num && computed > 0) {
                    firstComputedMs ??= warmClock.elapsedMilliseconds;
                  }
                  if (published is int && published > warmMaxPublished) {
                    warmMaxPublished = published;
                  }
                  if (published is num && published > 0) {
                    firstPublishedMs ??= warmClock.elapsedMilliseconds;
                  }
                  if (benchmarkSupportGeometryObserved(
                    variant.bridgeMode,
                    computed: supports['computedSupports'],
                    visible: supports['visibleSupports'],
                  )) {
                    warmSupports++;
                    firstSupportMs ??= warmClock.elapsedMilliseconds;
                  }
                  warmCounters = {
                    for (final key in [
                      'nativePicks',
                      'nativePickMs',
                      'nativeResidencyDeferred',
                      'nativeResidentAxisHints',
                      'deckPicks',
                      'deckPickMs',
                      'nativeSessionHits',
                      'geometryBuilds',
                      'chunkBuilds',
                      'chunkPublications',
                      'chunkReuses',
                      'builtInstances',
                      'chunkFailures',
                      'chunkCancelled',
                      'deckIndependentRechecks',
                      'deckPromotionDeferred',
                      'deckPromotionMisses',
                      'nativeBatchMissHits',
                      'nativeEarlyProfiles',
                      'nativeRetryDeferred',
                      'nativeUnavailable',
                      'nativeRejected',
                      'nativeCachedAnchors',
                      'nativeTentativeAnchors',
                      'nativeNoFeature',
                      'nativeWrongSource',
                      'nativeUnknownClass',
                      'nativePickErrors',
                      'nativeAnchorSweeps',
                      'nativeRoadAreaHits',
                      'nativeSessionCommitted',
                      'sessionReadmitted',
                      'deckStableHits',
                      'nativeCacheEntries',
                      'nativeRetryEntries',
                      'nativeRoadCacheEntries',
                      'computedSupports',
                      'visibleSupports',
                      'publishedTransformHash',
                    ])
                      key: supports[key],
                  };
                }
              },
            );
            result['warmup'] = {
              'deviceResources': warmResources,
              'sampleCount': warmSamples,
              'medianFps': benchmarkPercentile(warmFps, .5),
              'bridgeGeometrySnapshots': warmSupports,
              'firstSupportMs': firstSupportMs,
              'firstComputedMs': firstComputedMs,
              'firstPublishedMs': firstPublishedMs,
              'maxComputedSupports': warmMaxComputed,
              'maxPublishedSupports': warmMaxPublished,
              'lastSampleCounters': warmCounters,
              'initialInfrastructure': initialWarmup['infrastructure'],
              'initialBridgeSupports': initialWarmup['bridgeSupports'],
              'infrastructure': warmInfrastructure,
              'adaptiveRendering': warmAdaptive,
              'phase': 'discovery-warmup-resident-caches-not-flushed',
            };
            check();
            // Reset the rolling window and counters after warmup without flushing
            // the actual resource caches. This isolates each measured pass.
            await _scenePerformance(action: 'stop');
            check();
            if (variant.residentRenderControl) {
              status = '${variant.id}: second residency warmup';
              _notify();
              await globe.exitSimulation();
              await _scenePerformance(
                action: 'start',
                benchmarkWarmup: true,
                gpuTiming: variant.gpuTiming,
                physicsPhases: variant.physicsPhases,
              );
              await globe.startBenchmarkPlayback(
                route,
                passSettings,
                activePhysics: true,
                acroPhysics: acroPhysics,
                physicsScenario: variant.physicsScenario,
              );
              check();
              final residentStart = await _scenePerformance(
                protectedObstacleIds: true,
              );
              await globe.controlRoutePlayback('resume');
              await _waitPass(
                passDuration,
                allowInitialPaused: true,
                allowEarlyFinished: true,
              );
              final residentEnd = await _scenePerformance();
              result['residentWarmup'] = {
                'streamingDelta': benchmarkStreamingDelta(
                  residentStart['layerStats'],
                  residentEnd['layerStats'],
                  null,
                ),
                'speedPlanReproduced':
                    benchmarkSpeedPlan(
                          residentStart['activeFlightBenchmark'],
                        ) !=
                        null &&
                    jsonEncode(
                          benchmarkSpeedPlan(
                            residentStart['activeFlightBenchmark'],
                          ),
                        ) ==
                        jsonEncode(result['warmupSpeedPlan']),
                'terrainStreaming': residentEnd['terrainStreaming'],
              };
              await _scenePerformance(action: 'stop');
              check();
            }
            if (physicsTuning) {
              if (thermalControl) {
                await globe.exitSimulation();
                await thermalPreflight('thermalMeasuredPreflight');
                status = '${variant.id}: measured startup';
                _notify();
              }
              // Spawn and prepare separately, holding the real fixed-step runtime
              // until the measured profiler has been reset.
              await _scenePerformance(
                action: 'start',
                benchmarkWarmup: true,
                physicsPhases: variant.physicsPhases,
              );
              final startupClock = Stopwatch()..start();
              await globe.startBenchmarkPlayback(
                route,
                passSettings,
                activePhysics: true,
                acroPhysics: acroPhysics,
                physicsScenario: variant.physicsScenario,
                rfDistance: variant.rfDistance,
                rfFailsafe: variant.rfFailsafe,
                rfRescue: variant.rfRescue,
                thermalAdaptive: thermalAdaptive,
              );
              check();
              if (variant.rfDistance != null &&
                  !await configureRemoteStation()) {
                result['status'] = 'skipped-no-rf-corridor';
                result['scenarioValidation'] = 'not-exercised';
                result['technicalCompletion'] = false;
                result['sampleCount'] =
                    recording.count - (result['firstSample'] as int);
                await globe.exitSimulation();
                await _scenePerformance(action: 'stop');
                check();
                continue;
              }
              final startup = await _scenePerformance(
                protectedObstacleIds: acroPhysics,
              );
              if (acroPhysics) {
                result['protectedObstacleIdsStart'] =
                    startup['protectedObstacleIds'];
                result['activeFlightStart'] = startup['activeFlightBenchmark'];
                if (speedAcro) {
                  final plan = benchmarkSpeedPlan(
                    startup['activeFlightBenchmark'],
                  );
                  result['speedPlan'] = plan;
                  result['speedPlanReproduced'] =
                      plan != null &&
                      jsonEncode(plan) == jsonEncode(result['warmupSpeedPlan']);
                }
                result['bridgeCoverageStart'] = startup['bridgeCoverage'];
                result['windConfigurationStart'] =
                    startup['benchmarkWindConfiguration'];
              }
              result['measuredStartup'] = {
                'wallMs': startupClock.elapsedMilliseconds,
                'flightStartup': startup['flightStartup'],
                'mainThreadLongTasks': startup['mainThreadLongTasks'],
              };
              await _scenePerformance(action: 'stop');
              check();
            }
            final initialRevisit = await _scenePerformance(
              action: 'start',
              gpuTiming: variant.gpuTiming,
              physicsPhases: variant.physicsPhases,
            );
            check();
            if (physicsTuning) {
              result['radioRendererStart'] = initialRevisit['radioRenderer'];
              final rfStart = globe.liveRadio.diagnostics;
              result['rfRequestIdStart'] = rfStart['requestId'];
              result['rfOutcomesStart'] = rfStart['outcomes'];
              final layers = initialRevisit['layerStats'];
              final structures = layers is Map ? layers['structures'] : null;
              result['structureQualificationStart'] = structures is Map
                  ? structures['verticalQualification']
                  : null;
            }
            result['status'] = 'measuring';
            status = '${variant.id}: measuring';
            progress = 0;
            _notify();
            await globe.controlRoutePlayback(
              physicsTuning ? 'resume' : 'restart',
            );
            check();
            final clock = Stopwatch()..start();
            final measuredResources = <Map<String, Object?>>[];
            final initialResource = await resources.sample(force: true);
            if (initialResource != null) {
              measuredResources.add(initialResource);
              if (variant.adaptive) {
                await globe.setAdaptiveThermalStatus(
                  initialResource['thermalStatus'] as int?,
                );
              }
            }
            var omittedRawSamples = 0;
            var lastRawSampleMs = -1;
            // Keep the global 1500-row export bound even for longer RF cases.
            // Live evidence/percentiles continue at the original sampling cadence.
            final boundedRows = variant.rfDistance != null || streamingStudy;
            // Reserve room for evidence and the larger per-frame counters
            // under the decoded export limit, including three full rounds.
            final rowLimit = streamingStudy && recording.sampleLimit > 990
                ? 990
                : recording.sampleLimit;
            final rawSampleBudget = boundedRows
                ? rowLimit ~/ runCount
                : rowLimit;
            final rawIntervalMs = !boundedRows
                ? 0
                : streamingStudy
                ? (65000 / rawSampleBudget).ceil()
                : ((passDuration * 3 + 15) * 1000 / rawSampleBudget).ceil();
            if (boundedRows) {
              result['rawSampleBudget'] = rawSampleBudget;
              result['rawSampleIntervalMs'] = rawIntervalMs;
            }
            var rfValid = 0,
                rfObstructed = 0,
                rfClear = 0,
                rfClearToObstructed = 0;
            final geographicRfEvidence = <Map<String, Object?>>[];
            int geographicRfPhase = 0;
            DateTime? lastGeographicObservation;
            String? previousValidLos;
            final fps = <double>[];
            final p95 = <double>[];
            final visibleLayers = <String>{};
            final observedLayerSettings = <String>{};
            final incompleteLayers = <String>{};
            final structureScopes = <String, int>{};
            final incompleteLayerReasons = <String, int>{};
            final inactiveLayerIncompleteReasons = <String, int>{};
            var modelMaxReadyDeficit = 0,
                modelPendingSnapshots = 0,
                modelFailedSnapshots = 0;
            var tuningVerified = true;
            Object? measuredAdaptive;
            var adaptiveVerified = true;
            var adaptiveLevelSamples = 0, adaptiveLevelSum = 0.0;
            var imageryActiveMs = 0, imageryObservedMs = 0;
            int? lastImageryMs;
            bool? lastImageryActive;
            final levelDurations = <int, int>{};
            int? lastAdaptiveLevel;
            int? lastAdaptiveMs;
            int? firstModerateMs, firstSevereMs;
            void recordThermal(Map<String, Object?> resource) {
              final thermal = resource['thermalStatus'];
              if (thermal is num) {
                if (thermal >= 2) firstModerateMs ??= clock.elapsedMilliseconds;
                if (thermal >= 3) firstSevereMs ??= clock.elapsedMilliseconds;
              }
            }

            if (initialResource != null) recordThermal(initialResource);
            var supportGeometrySnapshots = 0, completeSupportSnapshots = 0;
            var maxUnpublishedSupports = 0, maxSupportChunks = 0;
            Object? measuredBridgeSupports;
            var maxComputedSupports = 0, maxVisibleSupports = 0;
            int? revisitFirstComputedMs, revisitFirstPublishedMs;
            var structureReady = 0, structureLoading = 0;
            Object? measuredInfrastructure;
            var vectorObserved = false,
                modelObserved = false,
                tunnelObserved = false;
            var diagnosticsObserved = false, collisionPreferenceVerified = true;
            var tunnelPreferenceVerified = true;
            var modelReadySnapshots = 0, modelCompleteSnapshots = 0;
            var modelFullyBatchedSnapshots = 0, modelMaxEligible = 0;
            var modelMaxLegacy = 0, modelMaxRequested = 0;
            var modelFullPopulationSnapshots = 0;
            var nearCoverageSnapshots = 0, nearGeometrySnapshots = 0;
            var nearVisualSnapshots = 0, nearCoverageObserved = 0;
            var revisionPendingSnapshots = 0, hashMismatchSnapshots = 0;
            final populationHashes = <int>{}, nearPopulationHashes = <int>{};
            final completeModelFps = <double>[];
            final structureTriangles = <double>[];
            final structureCommands = <double>[];
            final effectiveSse = <double>[];
            void addNumber(List<double> destination, Object? value) {
              if (value is num && value.isFinite) {
                destination.add(value.toDouble());
              }
            }

            await _waitPass(
              passDuration,
              allowInitialPaused: physicsTuning,
              allowEarlyFinished: speedAcro,
              sampleIntervalMs: acroPhysics ? 1500 : 1000,
              sample: () async {
                final scene = await _scenePerformance();
                check();
                if (speedAcro) {
                  result['lastMeasuredFlight'] = scene['activeFlightBenchmark'];
                  result['lastMeasuredPhysicsStep'] = scene['physicsStep'];
                  result['lastMeasuredRadio'] = scene['radioRenderer'];
                }
                final infrastructure = scene['infrastructure'];
                measuredInfrastructure = infrastructure;
                if (infrastructure is Map) {
                  diagnosticsObserved |= [
                    'obstacleVectors',
                    'obstacleModels',
                    'schematicTunnels',
                    'modelCollision',
                  ].every((key) => infrastructure[key] is Map);
                  bool positive(String layer, String key) {
                    final stats = infrastructure[layer];
                    return stats is Map &&
                        stats[key] is num &&
                        (stats[key] as num) > 0;
                  }

                  vectorObserved |= positive(
                    'obstacleVectors',
                    'admittedEntities',
                  );
                  modelObserved |= positive('obstacleModels', 'ready');
                  final discovery = infrastructure['obstacleDiscovery'];
                  final vectors = infrastructure['obstacleVectors'];
                  if (discovery is Map) {
                    final population = discovery['obstaclePopulationHash'];
                    final nearPopulation =
                        discovery['nearObstaclePopulationHash'];
                    if (population is int) populationHashes.add(population);
                    if (nearPopulation is int) {
                      nearPopulationHashes.add(nearPopulation);
                    }
                    if (discovery['reportedRevision'] is num) {
                      nearCoverageObserved++;
                      if (vectors is Map) {
                        final matches =
                            benchmarkObstacleCoverageRevisionMatches(
                              discovery,
                              vectors,
                            );
                        if (!matches) {
                          revisionPendingSnapshots++;
                        } else if (vectors['populationHash'] !=
                                discovery['reportedPopulationHash'] ||
                            vectors['nearPopulationHash'] !=
                                discovery['reportedNearHash']) {
                          hashMismatchSnapshots++;
                        } else if (discovery['reportedComplete'] == 1 &&
                            vectors['nearCoverageComplete'] == true) {
                          nearCoverageSnapshots++;
                        }
                      }
                      if (vectors is Map &&
                          vectors['nearGeometryReady'] == true) {
                        nearGeometrySnapshots++;
                      }
                      if (vectors is Map &&
                          vectors['nearVisualReady'] == true) {
                        nearVisualSnapshots++;
                      }
                    }
                  }
                  final modelStats = infrastructure['obstacleModels'];
                  if (modelStats is Map) {
                    final eligible = modelStats['eligible'];
                    final legacy = modelStats['legacyRequested'];
                    final requested = modelStats['requested'];
                    if (requested is int && requested > modelMaxRequested) {
                      modelMaxRequested = requested;
                    }
                    if (positive('obstacleModels', 'ready')) {
                      modelReadySnapshots++;
                    }
                    if (eligible is int && eligible > modelMaxEligible) {
                      modelMaxEligible = eligible;
                    }
                    if (legacy is int && legacy > modelMaxLegacy) {
                      modelMaxLegacy = legacy;
                    }
                    final ready = modelStats['readyEligible'];
                    if (eligible is int &&
                        ready is int &&
                        eligible - ready > modelMaxReadyDeficit) {
                      modelMaxReadyDeficit = eligible - ready;
                    }
                    if (modelStats['pending'] is num &&
                        (modelStats['pending'] as num) > 0) {
                      modelPendingSnapshots++;
                    }
                    if (modelStats['failed'] is num &&
                        (modelStats['failed'] as num) > 0) {
                      modelFailedSnapshots++;
                    }
                    if (benchmarkObstacleModelsComplete(modelStats)) {
                      modelCompleteSnapshots++;
                      if (requested == eligible) modelFullPopulationSnapshots++;
                      addNumber(completeModelFps, scene['renderFps']);
                      if (modelStats['batchedReady'] == eligible &&
                          legacy == 0) {
                        modelFullyBatchedSnapshots++;
                      }
                    }
                  }
                  tunnelObserved |= positive('schematicTunnels', 'admitted');
                  if (infra != null) {
                    final tunnelStats = infrastructure['schematicTunnels'];
                    tunnelPreferenceVerified &=
                        tunnelStats is Map &&
                        tunnelStats['enabled'] == infra.tunnels;
                    final stats = infrastructure['modelCollision'];
                    collisionPreferenceVerified &=
                        stats is Map && stats['enabled'] == infra.collisions;
                  }
                }
                final rf = globe.liveRadio.diagnostics;
                if (rf['quality'] == 'valid') {
                  rfValid++;
                  final los = rf['los'];
                  if (los == 'clear') rfClear++;
                  if (los == 'obstructed') {
                    rfObstructed++;
                    if (previousValidLos == 'clear') rfClearToObstructed++;
                  }
                  if (los is String) previousValidLos = los;
                }
                // Validate only actual, current terrain profiles at the planned
                // test location/altitude. Scenery-only obstruction and synthetic
                // failsafe inputs cannot satisfy this geographic test.
                if (acroPhysics &&
                    variant.physicsScenario == 'ridge-passage' &&
                    variant.rfDistance == null) {
                  final endpoint = scene['activeFlightBenchmark'];
                  final plan = endpoint is Map
                      ? endpoint['geographicRfPlan']
                      : null;
                  final stage = endpoint is Map ? endpoint['stage'] : null;
                  final observation = globe.liveRadio.assessment;
                  final path = globe.liveRadio.result;
                  final point = plan is Map
                      ? (geographicRfPhase == 1
                            ? plan['point']
                            : plan['clearPoint'] ?? plan['point'])
                      : null;
                  final expectedStage = [
                    'rf-clear-dwell',
                    'rf-blocked-dwell',
                    'rf-recover',
                  ][geographicRfPhase < 3 ? geographicRfPhase : 2];
                  final expectedHeight = plan is Map
                      ? plan[geographicRfPhase == 1
                            ? 'blockedHeight'
                            : 'clearHeight']
                      : null;
                  final clearance = observation.minimumClearanceMeters;
                  final measuredDistance =
                      globe.liveRadio.diagnostics['distanceMeters'];
                  final pilot = plan is Map ? plan['pilot'] : null;
                  final transmitter = globe.liveRadio.transmitter;
                  final pilotGround = plan is Map ? plan['pilotGround'] : null;
                  final antennaHeight = plan is Map
                      ? plan['antennaHeight']
                      : null;
                  final transmitterHeight = globe.liveRadio.transmitterHeight;
                  final stationVerified =
                      variant.rfDistance == null ||
                      (pilot is Map &&
                          transmitter != null &&
                          pilotGround is num &&
                          antennaHeight is num &&
                          transmitterHeight != null &&
                          (transmitterHeight - pilotGround - antennaHeight)
                                  .abs() <=
                              3 &&
                          pilot['latitude'] is num &&
                          pilot['longitude'] is num &&
                          (transmitter.latitude - (pilot['latitude'] as num))
                                  .abs() <
                              .000001 &&
                          (transmitter.longitude - (pilot['longitude'] as num))
                                  .abs() <
                              .000001);
                  final distanceVerified =
                      variant.rfDistance == null ||
                      (measuredDistance is num &&
                          (measuredDistance - variant.rfDistance!).abs() <= 5);
                  final holdPhase =
                      variant.rfFailsafe && geographicRfPhase == 1;
                  final stageVerified =
                      stage == expectedStage ||
                      (holdPhase &&
                          ['rf-descend', 'rf-blocked-dwell'].contains(stage));
                  if (stationVerified &&
                      distanceVerified &&
                      geographicRfPhase < (variant.rfFailsafe ? 2 : 3) &&
                      stageVerified &&
                      globe.liveRadio.current &&
                      rf['quality'] == 'valid' &&
                      rf['ageMs'] is num &&
                      (rf['ageMs'] as num) < 5000 &&
                      observation.sampledAt != null &&
                      observation.sampledAt != lastGeographicObservation &&
                      observation.source.name == 'sampledTerrain' &&
                      observation.confidence.name == 'approximate' &&
                      path != null &&
                      path.profile.length >= 3 &&
                      point is Map &&
                      expectedHeight is num &&
                      point['latitude'] is num &&
                      point['longitude'] is num &&
                      path.altitude != null &&
                      (holdPhase ||
                          (path.altitude! - expectedHeight).abs() <= 3) &&
                      (path.target.latitude - (point['latitude'] as num))
                              .abs() <=
                          .000035 &&
                      (path.target.longitude - (point['longitude'] as num))
                              .abs() <=
                          .00005 &&
                      clearance != null &&
                      (geographicRfPhase == 1
                          ? observation.visibility.name == 'obstructed' &&
                                clearance < -1 &&
                                path.profile.any(
                                  (sample) =>
                                      sample.lineHeight < sample.ground - 1,
                                )
                          : observation.visibility.name == 'clear' &&
                                clearance > 0)) {
                    lastGeographicObservation = observation.sampledAt;
                    geographicRfEvidence.add({
                      'stage': stage,
                      'sampledAt': observation.sampledAt!
                          .toUtc()
                          .toIso8601String(),
                      'clearanceMeters': clearance,
                      'latitude': path.target.latitude,
                      'longitude': path.target.longitude,
                      'height': path.altitude,
                      'samples': observation.sampleCount,
                      'maximumSampleGapMeters':
                          observation.maximumSampleGapMeters,
                      'distanceMeters': measuredDistance,
                      'transmitterHeight': transmitterHeight,
                    });
                    geographicRfPhase++;
                  }
                }
                final frameRate = scene['renderFps'];
                if (frameRate is num && frameRate.isFinite) {
                  fps.add(frameRate.toDouble());
                }
                final pacing = scene['framePacingMs'];
                final frameP95 = pacing is Map ? pacing['p95'] : null;
                if (frameP95 is num && frameP95.isFinite) {
                  p95.add(frameP95.toDouble());
                }
                measuredAdaptive = scene['adaptiveRendering'];
                if (thermalAdaptive && measuredAdaptive is Map) {
                  final state = measuredAdaptive as Map;
                  final level = state['level'];
                  final ms = clock.elapsedMilliseconds;
                  if (level is int && level >= 0) {
                    adaptiveLevelSamples++;
                    adaptiveLevelSum += level;
                    if (lastAdaptiveMs != null && lastAdaptiveLevel != null) {
                      levelDurations.update(
                        lastAdaptiveLevel!,
                        (v) => v + ms - lastAdaptiveMs!,
                        ifAbsent: () => ms - lastAdaptiveMs!,
                      );
                    }
                    lastAdaptiveMs = ms;
                    lastAdaptiveLevel = level;
                  }
                  final imagery = state['imageryDetail'];
                  final on = imagery is Map ? imagery['active'] : null;
                  if (on is bool) {
                    if (lastImageryMs != null && lastImageryActive != null) {
                      final delta = ms - lastImageryMs!;
                      imageryObservedMs += delta;
                      if (lastImageryActive!) imageryActiveMs += delta;
                    }
                    lastImageryMs = ms;
                    lastImageryActive = on;
                  }
                }
                if (adaptiveTuning || thermalAdaptive) {
                  final state = measuredAdaptive;
                  adaptiveVerified =
                      adaptiveVerified &&
                      state is Map &&
                      state['enabled'] == variant.adaptive &&
                      (variant.adaptiveTargetFps == null ||
                          state['targetFps'] == variant.adaptiveTargetFps) &&
                      (variant.adaptive || state['level'] == 0) &&
                      (state['depthCollisionLocked'] == infra?.collisions) &&
                      (infra?.collisions != true ||
                          state['structuresSse'] == variant.sse);
                }
                final layerStats = scene['layerStats'];
                final structures = layerStats is Map
                    ? layerStats['structures']
                    : null;
                if (variant.structures && structures is Map) {
                  if (structures['state'] == 'ready') structureReady++;
                  if (structures['state'] == 'loading') structureLoading++;
                  addNumber(
                    structureTriangles,
                    structures['selectedTriangles'],
                  );
                  addNumber(structureCommands, structures['commands']);
                  addNumber(
                    effectiveSse,
                    structures['memoryAdjustedScreenSpaceError'],
                  );
                }
                if (variant.sse != null) {
                  final supports = scene['bridgeSupports'];
                  if (supports is Map) {
                    final computed = supports['computedSupports'];
                    final visible = supports['visibleSupports'];
                    measuredBridgeSupports = supports;
                    if (computed is num && computed > 0) {
                      revisitFirstComputedMs ??= clock.elapsedMilliseconds;
                    }
                    if (visible is num && visible > 0) {
                      revisitFirstPublishedMs ??= clock.elapsedMilliseconds;
                    }
                    if (variant.bridgeSupports &&
                        variant.bridgeMode != 2 &&
                        supports['geometryReady'] == true &&
                        visible is num &&
                        visible > 0) {
                      completeSupportSnapshots++;
                    }
                    final missing = supports['unpublishedSupports'];
                    if (missing is int && missing > maxUnpublishedSupports) {
                      maxUnpublishedSupports = missing;
                    }
                    final chunks = supports['spatialChunks'];
                    if (chunks is int && chunks > maxSupportChunks) {
                      maxSupportChunks = chunks;
                    }
                    if (computed is int && computed > maxComputedSupports) {
                      maxComputedSupports = computed;
                    }
                    if (visible is int && visible > maxVisibleSupports) {
                      maxVisibleSupports = visible;
                    }
                    if (variant.bridgeSupports &&
                        benchmarkSupportGeometryObserved(
                          variant.bridgeMode,
                          computed: computed,
                          visible: visible,
                        )) {
                      supportGeometrySnapshots++;
                    }
                    if (!variant.bridgeSupports) {
                      tuningVerified =
                          tuningVerified && computed == 0 && visible == 0;
                    }
                    if (variant.bridgeMode == 1) {
                      tuningVerified =
                          tuningVerified &&
                          supports['frozen'] == true &&
                          supports['deckPicks'] == 0 &&
                          supports['nativePicks'] == 0 &&
                          supports['detailedRequests'] == 0 &&
                          supports['detailedActive'] == 0 &&
                          supports['freezeContaminated'] == false &&
                          supports['geometryReady'] == true &&
                          supports['pendingChunks'] == 0 &&
                          supports['queuedChunks'] == 0 &&
                          supports['geometryBuilds'] == 0;
                    } else if (variant.bridgeMode == 2) {
                      tuningVerified =
                          tuningVerified &&
                          visible == 0 &&
                          supports['geometryBuilds'] == 0;
                    }
                  }
                  tuningVerified =
                      tuningVerified &&
                      structures is Map &&
                      (variant.adaptive
                          ? structures['maximumScreenSpaceError'] is num &&
                                (structures['maximumScreenSpaceError']
                                        as num) >=
                                    variant.sse! &&
                                (structures['maximumScreenSpaceError']
                                        as num) <=
                                    (fixed.adaptiveMaxStructuresSse <
                                            variant.sse!
                                        ? variant.sse!
                                        : fixed.adaptiveMaxStructuresSse)
                          : structures['maximumScreenSpaceError'] ==
                                variant.sse) &&
                      structures['cacheBytes'] ==
                          variant.cacheMiB! * 1024 * 1024 &&
                      structures['maximumCacheOverflowBytes'] ==
                          4 * 1024 * 1024 &&
                      structures['dynamicScreenSpaceErrorFactor'] == 24 &&
                      scene['bridgeSupports'] is Map &&
                      (scene['bridgeSupports'] as Map)['benchmarkSuppressed'] ==
                          !variant.bridgeSupports &&
                      (scene['bridgeSupports'] as Map)['benchmarkMode'] ==
                          variant.bridgeMode &&
                      scene['gpuRenderMs'] is Map &&
                      (scene['gpuRenderMs'] as Map)['enabled'] ==
                          variant.gpuTiming;
                }
                if (variant.structures) {
                  final scope = benchmarkStructureScope(
                    layerStats is Map ? layerStats['structures'] : null,
                  );
                  structureScopes.update(
                    scope,
                    (n) => n + 1,
                    ifAbsent: () => 1,
                  );
                }
                if (layerStats is Map) {
                  for (final layer in variant.layers.entries) {
                    final layerSample = layerStats[layer.key];
                    if (layerSample is! Map) continue;
                    if (layerSample['visible'] is bool) {
                      observedLayerSettings.add(layer.key);
                    }
                    if (layerSample['visible'] == true) {
                      visibleLayers.add(layer.key);
                    }
                    if ([
                      'failed',
                      'partial',
                      'offline',
                    ].contains(layerSample['state'])) {
                      incompleteLayers.add(layer.key);
                      final reason =
                          '${layer.key}:${layerSample['partialReason'] ?? layerSample['state']}';
                      final reasons = layer.value
                          ? incompleteLayerReasons
                          : inactiveLayerIncompleteReasons;
                      reasons.update(
                        reason,
                        (value) => value + 1,
                        ifAbsent: () => 1,
                      );
                    }
                  }
                }
                if (!boundedRows && recording.count >= recording.sampleLimit) {
                  throw StateError(
                    'Benchmark sample limit reached; export partial results',
                  );
                }
                final resource = await resources.sample();
                if (resource != null) {
                  measuredResources.add(resource);
                  recordThermal(resource);
                  if (variant.adaptive) {
                    await globe.setAdaptiveThermalStatus(
                      resource['thermalStatus'] as int?,
                    );
                  }
                }
                final rawAllowed =
                    !boundedRows ||
                    (recording.count < recording.sampleLimit &&
                        recording.count - (result['firstSample'] as int) <
                            rawSampleBudget &&
                        (lastRawSampleMs < 0 ||
                            clock.elapsedMilliseconds - lastRawSampleMs >=
                                rawIntervalMs));
                if (rawAllowed) {
                  lastRawSampleMs = clock.elapsedMilliseconds;
                  recording.add(
                    {
                      ...scene,
                      'deviceResources': ?resource,
                      'terrainState': globe.terrainState.name,
                      'terrainWarning': globe.terrainResourceWarning,
                      'rf': {
                        for (final key in [
                          'quality',
                          'provider',
                          'ageMs',
                          'durationMs',
                          'terrainWallMs',
                          'publicationWallMs',
                          'poseWaitMs',
                          'poseTransportMs',
                          'poseQueueMs',
                          'requestPhase',
                          'activeRequestAgeMs',
                          'motionSupersessions',
                          'motionDeadlines',
                          'overtakenProfiles',
                          'expiredByMovement',
                          'expiredByAge',
                          'urgentStarts',
                          'motionStarts',
                          'loadAwareIntervalMs',
                          'coalescedPoses',
                          'exactProfileReuses',
                          'terrainLatencyEstimateMs',
                          'turnaroundEstimateMs',
                          'profileComputeMs',
                          'capturedPoseExpired',
                          'profileSampleCount',
                          'profileMaximumGapMeters',
                          'profileCoverageLimited',
                          'transientRetries',
                          'lastAttemptError',
                          'movementMeters',
                          'distanceMeters',
                          'los',
                          'attempts',
                          'successes',
                          'queued',
                          'validSamples',
                          'samples',
                          'error',
                        ])
                          key: rf[key],
                      },
                    },
                    {
                      'platform': platform,
                      'applicationVersion': sceneryApplicationVersion,
                      'applicationBuildNumber': applicationBuildNumber,
                      'graphicsProfile': passSettings.graphicsProfile.name,
                      'physicsHz': fixed.physicsStepHz,
                      'renderScale': fixed.renderScale,
                      'benchmarkCase': variant.id,
                      'benchmarkRepetition': repeat,
                      'benchmarkRun': runIndex,
                      'benchmarkElapsedMs': clock.elapsedMilliseconds,
                      'benchmarkRouteProgress': globe.playbackProgress,
                      'benchmarkRouteSha256': routeHash,
                      'benchmarkBuildings': variant.buildings,
                      'benchmarkStructures': variant.structures,
                      'benchmarkVegetation': variant.vegetation,
                      'benchmarkRfEnabled': variant.rf,
                      'benchmarkFovDegrees': fixed.cameraFovDegrees,
                      'benchmarkStandardizedExtras': standardized,
                      'benchmarkExtrasProfile': infra != null
                          ? variant.id
                          : metadata['extrasProfile'],
                      'benchmarkPhase': physicsTuning
                          ? 'measured-active-flight'
                          : 'measured-revisit',
                      if (physicsTuning)
                        'benchmarkPhysicsPhases': variant.physicsPhases,
                      'benchmarkModelCollisions':
                          effectiveMapSettings['modelCollisions'],
                      'benchmarkSchematicTunnels':
                          effectiveMapSettings['schematicTunnels'],
                      'benchmarkObstacleWms':
                          effectiveMapSettings['obstacleWms'],
                      'benchmarkObstacleVectors':
                          effectiveMapSettings['obstacleVectors'],
                      'benchmarkObstacleModels':
                          effectiveMapSettings['obstacleModels'],
                      'benchmarkHazardAreas':
                          effectiveMapSettings['hazardAreas'],
                      'benchmarkGpuTiming': variant.gpuTiming,
                      'benchmarkAdaptive': variant.adaptive,
                      if (variant.sse != null) ...{
                        'benchmarkStructuresSse': variant.sse,
                        'benchmarkStructuresCacheMiB': variant.cacheMiB,
                        'benchmarkBridgeSupports': variant.bridgeSupports,
                        'benchmarkBridgeMode': variant.bridgeMode,
                      },
                    },
                  );
                } else {
                  omittedRawSamples++;
                }
              },
            );
            if (physicsTuning) {
              status = '${variant.id}: final evidence';
              _notify();
              final finalScene = await _scenePerformance(
                protectedObstacleIds: acroPhysics,
              );
              result['radioRendererEnd'] = finalScene['radioRenderer'];
              final rfEnd = globe.liveRadio.diagnostics;
              final rfStartId = result['rfRequestIdStart'];
              final rfHistory = rfEnd['history'];
              if (rfStartId is num && rfHistory is List) {
                result['rfRequestHistoryEnd'] = [
                  for (final entry in rfHistory)
                    if (entry is Map &&
                        entry['requestId'] is num &&
                        (entry['requestId'] as num) > rfStartId)
                      entry,
                ];
                result['rfRequestIdEnd'] = rfEnd['requestId'];
                result['rfRequestHistoryCapacity'] = 64;
                final startOutcomes = result['rfOutcomesStart'];
                final endOutcomes = rfEnd['outcomes'];
                if (startOutcomes is Map && endOutcomes is Map) {
                  result['rfOutcomesDelta'] = {
                    for (final entry in endOutcomes.entries)
                      if (entry.value is int &&
                          (startOutcomes[entry.key] ?? 0) is int)
                        entry.key:
                            (entry.value as int) -
                            ((startOutcomes[entry.key] ?? 0) as int),
                  };
                }
              }
              final layers = finalScene['layerStats'];
              final structures = layers is Map ? layers['structures'] : null;
              result['structureQualificationEnd'] = structures is Map
                  ? structures['verticalQualification']
                  : null;
              final endpoint = finalScene['activeFlightBenchmark'];
              final physics = finalScene['flightPhysics'];
              final steps = finalScene['physicsStep'];
              result['activeFlight'] = endpoint;
              if (variant.buildings) {
                final startLayers = initialRevisit['layerStats'];
                final startBuilding = startLayers is Map
                    ? startLayers['buildings']
                    : null;
                final endBuilding = layers is Map ? layers['buildings'] : null;
                if (variant.mobileBuildingCacheMode != null) {
                  result.addAll(
                    benchmarkMobileBuildingCacheEvidence(
                      variant.mobileBuildingCacheMode!,
                      startBuilding,
                      endBuilding,
                    ),
                  );
                } else {
                  result['mobileBuildingCacheStart'] = startBuilding is Map
                      ? startBuilding['mobileBuildingCache']
                      : null;
                  result['mobileBuildingCacheEnd'] = endBuilding is Map
                      ? endBuilding['mobileBuildingCache']
                      : null;
                }
              }
              result['streamingDelta'] = benchmarkStreamingDelta(
                initialRevisit['layerStats'],
                layers,
                endpoint is Map && endpoint['steps'] is num
                    ? (endpoint['steps'] as num) / fixed.physicsStepHz
                    : null,
              );
              if (speedAcro && endpoint is Map) {
                final contact = endpoint['targetContactEvidence'];
                if (contact is Map) {
                  result['contactGeometryEvidence'] =
                      contact['verified'] == true
                      ? (contact['identity'] == 'equivalent-geometry'
                            ? 'equivalent-target'
                            : contact['identity'] == 'adjacent-coplanar-surface'
                            ? 'adjacent-coplanar-target'
                            : 'exact-target')
                      : contact['gpuCpuTargetWitness'] == true
                      ? 'gpu-contact-with-cpu-target-witness'
                      : contact['gpuProximityPlausible'] == true
                      ? 'gpu-near-target-unverified'
                      : 'unexpected-or-unverified';
                }
              }
              if (acroPhysics) {
                result['protectedObstacleIdsEnd'] =
                    finalScene['protectedObstacleIds'];
                result['bridgeCoverageEnd'] = finalScene['bridgeCoverage'];
                result['windConfigurationEnd'] =
                    finalScene['benchmarkWindConfiguration'];
                if (endpoint is Map &&
                    endpoint['simulationConfiguration'] is Map) {
                  result['effectiveSimulationConfigurationSha256'] = sha256
                      .convert(
                        utf8.encode(
                          jsonEncode(endpoint['simulationConfiguration']),
                        ),
                      )
                      .toString();
                  final dynamics = benchmarkDynamicsProjection(
                    Map<String, dynamic>.from(
                      endpoint['simulationConfiguration'] as Map,
                    ),
                    rfProfiles:
                        variant.physicsScenario == 'rf-regression' &&
                            endpoint['rfFixture'] is Map
                        ? (endpoint['rfFixture'] as Map)['settings']
                        : originalRadio.rfProfiles.toJson(),
                    antennaHeight: originalRadio.signal.antennaHeight,
                    collisionEnabled:
                        globe.benchmarkMapSettings['modelCollisions'] == true,
                    wind: result['windConfigurationStart'],
                    signal: originalRadio.signal.toJson(),
                    collisionContext: {
                      for (final key in const [
                        'schematicTunnels',
                        'obstacleVectors',
                        'obstacleModels',
                        'obstacleCategories',
                        'obstacleBufferMeters',
                      ])
                        key: effectiveMapSettings[key],
                      'sceneLayers': variant.layers,
                      if (variant.rfDistance != null)
                        'rfStation': result['geographicRfStation'],
                    },
                  );
                  result['effectiveDynamicsSchema'] = 2;
                  result['effectiveDynamicsConfiguration'] = dynamics;
                  result['effectiveDynamicsSha256'] = benchmarkDynamicsHash(
                    dynamics,
                  );
                }
              }
              result['physicsStep'] = steps;
              result['physicsPhases'] = finalScene['physicsPhases'];
              result['physicsPhaseTiming'] = finalScene['physicsPhaseTiming'];
              result['flightPhysics'] = physics;
              result['physicsHeightCache'] = finalScene['physicsHeightCache'];
              result['frameStalls'] = finalScene['frameStalls'];
              result['nativeRenderWork'] = finalScene['nativeRenderWork'];
              if (variant.residentRenderControl) {
                result['residentRenderEvidence'] =
                    benchmarkResidentRenderEvidence(
                      initialRevisit,
                      finalScene,
                      result['streamingDelta'],
                    );
              }
              if (streamingStudy) {
                final requests = finalScene['terrainRequests'];
                final budget = requests is Map
                    ? requests['flightBudget']
                    : null;
                final collision = finalScene['infrastructure'];
                result['flightBudget'] = budget;
                if (layers is Map) {
                  result['nativeLayerWork'] = {
                    for (final name in [
                      'buildings',
                      'structures',
                      'vegetation',
                    ])
                      if (layers[name] case final Map layer)
                        name: {
                          for (final key in [
                            'processingPacing',
                            'visualSse',
                            'distantRequests',
                            'cpuTilesetPrePassesUpdate',
                            'cpuTilesetUpdate',
                            'rayScope',
                            'renderableLoads',
                            'hierarchyLoads',
                            'unknownLoads',
                            'commands',
                            'selectedTriangles',
                            'estimatedBytes',
                            'nativeSprintStrategy',
                            'nativeProcessBudgetMs',
                            'nativeDistantRequestPacing',
                            'nativeDistantDetail',
                            'rapidReserveMiB',
                            'cacheBytes',
                            'cacheOccupancy',
                            'sharedCacheBorrowedMiB',
                          ])
                            key: layer[key],
                        },
                  };
                }
                result['raster'] = finalScene['graphicsRaster'];
                final obstacleModels = collision is Map
                    ? collision['obstacleModels']
                    : null;
                if (obstacleModels is Map) {
                  result['obstacleRenderedProbeCoverage'] = {
                    'allModelsCpuCovered':
                        obstacleModels['allModelsCpuCovered'],
                    'requiresRenderedFallback':
                        obstacleModels['requiresRenderedFallback'],
                  };
                }
                final probes = collision is Map
                    ? collision['modelCollision']
                    : null;
                if (probes is Map) {
                  result['probeCounters'] = {
                    for (final name in [
                      'rayAttempts',
                      'rayHits',
                      'rayMs',
                      'pickAttempts',
                      'pickMs',
                      'limitedDeferrals',
                      'mobileDepthPriority',
                      'splitDepthReads',
                      'costlyRayDepthDeferrals',
                      'rayScopeSkipped',
                      'probeSuppressed',
                      'costlyDepthScopeChecks',
                      'costlyDepthScopeSkipped',
                      'depthScopeChecks',
                      'depthScopeSkipped',
                      'depthScopeOverlap',
                      'depthScopeUnknown',
                      'depthScopeMs',
                      'depthScopeReleases',
                    ])
                      name: probes[name],
                  };
                }
                if (variant.physicsScenario == 'speed-probe-control') {
                  result['probeControlExercised'] =
                      probes is Map &&
                      probes['probeSuppressed'] is num &&
                      probes['probeSuppressed'] > 0;
                  result['probeDisabledVerified'] =
                      endpoint is Map &&
                      endpoint['probeMode'] == 'disabled' &&
                      probes is Map &&
                      probes['rayAttempts'] == 0 &&
                      probes['pickAttempts'] == 0;
                  result['probeControlEvidence'] =
                      result['probeDisabledVerified'] != true
                      ? 'unverified'
                      : result['probeControlExercised'] == true
                      ? 'suppression-observed'
                      : !variant.buildings &&
                            !variant.structures &&
                            !variant.vegetation &&
                            variant.infrastructure?.models == false
                      ? 'no-model-source'
                      : 'no-suppression-observed';
                }
                result['streamingSettingsApplied'] =
                    result['mobileBuildingCacheVerified'] != false &&
                    result['mobileBuildingCacheUnavailableReason'] !=
                        'memory-pressure' &&
                    budget is Map &&
                    budget['flightStreaming'] == variant.flightStreaming.name &&
                    (variant.flightStreaming == FlightStreaming.standard ||
                        budget['minLoadSliceMs'] is num &&
                            budget['minLoadSliceMs'] <= 1.5) &&
                    (variant.flightStreaming != FlightStreaming.sprint ||
                        variant.physicsScenario == 'speed-slow-course' ||
                        budget['sprintFrames'] is num &&
                            budget['sprintFrames'] > 0) &&
                    budget['terrainHorizon'] == variant.terrainHorizon.name &&
                    (variant.terrainHorizon == TerrainHorizon.standard ||
                        budget['horizonApplied'] == true) &&
                    endpoint is Map &&
                    endpoint['probeMode'] == result['modelProbes'] &&
                    (variant.physicsScenario != 'speed-probe-control' ||
                        probes is Map &&
                            probes['probeSuppressed'] is num &&
                            probes['probeSuppressed'] > 0 &&
                            probes['rayAttempts'] == 0 &&
                            probes['pickAttempts'] == 0);
              }
              result['mainThreadLongTasks'] = finalScene['mainThreadLongTasks'];
              result['activePhysicsVerified'] =
                  endpoint is Map &&
                  endpoint['steps'] is num &&
                  (endpoint['steps'] == endpoint['targetSteps'] ||
                      (acroPhysics &&
                          [
                            'collision-event',
                            'speed-course',
                            'rf-event',
                            'rf-continuous',
                          ].contains(endpoint['measurementKind']) &&
                          endpoint['terminalStep'] == endpoint['steps'] &&
                          (endpoint['steps'] as num) <=
                              (endpoint['targetSteps'] as num))) &&
                  endpoint['steps'] > 0 &&
                  (!acroPhysics ||
                      (endpoint['script'] == 'acro-targeted-v2' &&
                          endpoint['scenario'] == variant.physicsScenario)) &&
                  steps is Map &&
                  steps['count'] == endpoint['steps'] &&
                  physics is Map &&
                  physics['model'] == 'advanced' &&
                  physics['stepHz'] == fixed.physicsStepHz &&
                  finalScene['physicsPhaseTiming'] == variant.physicsPhases;
            }
            result['sampleCount'] =
                recording.count - (result['firstSample'] as int);
            result['wallMs'] = clock.elapsedMilliseconds;
            result['deviceResources'] = measuredResources;
            if (thermalAdaptive) {
              final observed = levelDurations.values.fold<int>(
                0,
                (a, b) => a + b,
              );
              result['thermalAdaptiveMetrics'] = {
                'timeBasis': 'measured-wall-ms-sampled',
                'firstModerateMs': firstModerateMs,
                'firstSevereMs': firstSevereMs,
                'thermalObservationAvailable': measuredResources.any(
                  (s) => s['thermalStatus'] is num,
                ),
                'meanSampledQualityLevel': adaptiveLevelSamples == 0
                    ? null
                    : adaptiveLevelSum / adaptiveLevelSamples,
                'qualityLevelObservedMs': observed,
                'qualityLevelDurationsMs': {
                  for (final entry in levelDurations.entries)
                    '${entry.key}': entry.value,
                },
                'imageryActiveMs': imageryActiveMs,
                'imageryObservedMs': imageryObservedMs,
                'imageryActiveRatio': imageryObservedMs == 0
                    ? null
                    : imageryActiveMs / imageryObservedMs,
              };
            }
            if (boundedRows) {
              result['rawSamplesOmitted'] = omittedRawSamples;
            }
            final thermalStates = measuredResources
                .map((s) => s['thermalStatus'])
                .whereType<num>()
                .toList();
            if (urbanStreaming || streamingStudy) {
              result['urbanThermal'] = {
                'samples': thermalStates.length,
                'severeSamples': thermalStates.where((s) => s >= 3).length,
                'firstModerateMs': firstModerateMs,
                'firstSevereMs': firstSevereMs,
              };
            }
            result['thermalClassification'] = thermalStates.isEmpty
                ? 'unavailable'
                : thermalStates.any((s) => s >= 3)
                ? 'severe-or-higher'
                : thermalStates.any((s) => s >= 2)
                ? 'moderate'
                : 'none-or-light';
            final powerStates = measuredResources
                .map((s) => s['powerSaveMode'])
                .whereType<bool>()
                .toList();
            final interactiveStates = measuredResources
                .map((s) => s['interactive'])
                .whereType<bool>()
                .toList();
            result['powerSaveObserved'] = powerStates.isEmpty
                ? null
                : powerStates.any((s) => s);
            result['nonInteractiveObserved'] = interactiveStates.isEmpty
                ? null
                : interactiveStates.any((s) => !s);
            final screenStates = measuredResources
                .map((s) => s['keepScreenOn'])
                .whereType<bool>()
                .toList();
            result['keepScreenOnVerified'] = screenStates.isEmpty
                ? null
                : screenStates.every((s) => s);
            result['rfValidSnapshots'] = rfValid;
            if (acroPhysics) {
              result['rfClearSnapshots'] = rfClear;
              result['rfObstructedSnapshots'] = rfObstructed;
              result['rfClearToObstructed'] = rfClearToObstructed;
              final endpoint = result['activeFlight'];
              bool exercised = false;
              if (endpoint is Map) {
                exercised = switch (variant.physicsScenario) {
                  'terrain-drop' =>
                    endpoint['terminalReason'] == 'terrain-contact',
                  'model-approach' =>
                    endpoint['terminalReason'] == 'target-contact',
                  'ridge-passage' =>
                    variant.rfDistance == null
                        ? geographicRfPhase == 3
                        : benchmarkGeographicRfVerified(
                            endpoint,
                            failsafe: variant.rfFailsafe,
                            rescue: variant.rfRescue,
                          ),
                  'rf-continuous' => benchmarkRfContinuityVerified(
                    endpoint,
                    variant.rfDistance!,
                    fixed.physicsStepHz,
                  ),
                  'rf-regression' => endpoint['controlledRfVerified'] == true,
                  'speed-course' ||
                  'speed-slow-course' ||
                  'speed-probe-control' ||
                  'speed-terrain-course' ||
                  'native-slow-contact' ||
                  'native-fast-contact' ||
                  'native-structure-slow-contact' ||
                  'native-structure-fast-contact' ||
                  'native-roof-contact' ||
                  'native-deck-contact' ||
                  'bridge-pier-contact' => benchmarkSpeedEvidence(
                    variant,
                    endpoint,
                    result,
                  ),
                  _ => endpoint['maneuversVerified'] == true,
                };
              }
              result['geographicRfEvidence'] = variant.rfDistance == null
                  ? geographicRfEvidence
                  : endpoint is Map
                  ? endpoint['rfPublicationEvidence']
                  : null;
              if (variant.rfDistance != null && endpoint is Map) {
                result['rfActivationEvidence'] =
                    endpoint['rfActivationEvidence'];
                result['rfActivationAttempt'] = endpoint['rfActivationAttempt'];
                final evidence = endpoint['rfPublicationEvidence'];
                final activation = endpoint['rfActivationEvidence'];
                if (evidence is List &&
                    evidence.length >= 2 &&
                    evidence[1] is Map &&
                    activation is Map &&
                    evidence[1]['step'] is num &&
                    activation['activationStep'] is num) {
                  result['rfObstructionToActivationSimulatedSeconds'] =
                      ((activation['activationStep'] as num) -
                          (evidence[1]['step'] as num)) /
                      fixed.physicsStepHz;
                }
                final continuity = endpoint['rfContinuity'];
                if (continuity is Map) {
                  final bands = <String, Object?>{};
                  final rawBands = continuity['distanceBands'];
                  if (rawBands is Map) {
                    for (final entry in rawBands.entries) {
                      final band = entry.value;
                      if (band is! Map) continue;
                      final valid = (band['validSteps'] as num?) ?? 0;
                      final invalid = (band['invalidSteps'] as num?) ?? 0;
                      bands[entry.key.toString()] = {
                        ...Map<String, dynamic>.from(band),
                        'validSimulatedTimeRatio': valid + invalid > 0
                            ? valid / (valid + invalid)
                            : null,
                        'longestInvalidSimulatedSeconds':
                            ((band['maxInvalidSteps'] as num?) ?? 0) /
                            fixed.physicsStepHz,
                      };
                    }
                  }
                  final valid = (continuity['validSteps'] as num?) ?? 0;
                  final invalid = (continuity['invalidSteps'] as num?) ?? 0;
                  result['rfContinuity'] = {
                    ...Map<String, dynamic>.from(continuity),
                    'validSimulatedTimeRatio': valid + invalid > 0
                        ? valid / (valid + invalid)
                        : null,
                    'longestInvalidSimulatedSeconds':
                        ((continuity['maxInvalidSteps'] as num?) ?? 0) /
                        fixed.physicsStepHz,
                    'publicationGapTimeBasis': 'wall-ms',
                    'maxPublicationIntervalSimulatedSeconds':
                        ((continuity['maxPublicationIntervalSimulatedSteps']
                                as num?) ??
                            0) /
                        fixed.physicsStepHz,
                    'distanceBandWidthMeters': 1000,
                    'distanceBandResults': bands,
                    'continuityVerified': benchmarkRfContinuityVerified(
                      endpoint,
                      variant.rfDistance!,
                      fixed.physicsStepHz,
                    ),
                  };
                }
              }
              result['measurementKind'] = endpoint is Map
                  ? endpoint['measurementKind']
                  : null;
              result['technicalCompletion'] =
                  result['activePhysicsVerified'] == true;
              result['scenarioValidation'] =
                  exercised &&
                      (!streamingStudy ||
                          result['streamingSettingsApplied'] == true) &&
                      result['technicalCompletion'] == true
                  ? 'observed'
                  : 'not-exercised';
            }
            if ([
              'collision-event',
              'rf-event',
            ].contains(result['measurementKind'])) {
              final endpoint = result['activeFlight'] as Map;
              result[result['measurementKind'] == 'rf-event'
                  ? 'rfEventMetrics'
                  : 'collisionEventMetrics'] = {
                'steps': endpoint['steps'],
                'seconds': (endpoint['steps'] as num) / fixed.physicsStepHz,
                'terminalReason': endpoint['terminalReason'],
                'renderSamples': fps.length,
                'medianFps': benchmarkPercentile(fps, .5),
                'fpsP10': benchmarkPercentile(fps, .1),
                'medianFrameP95Ms': benchmarkPercentile(p95, .5),
              };
            } else {
              result['medianFps'] = benchmarkPercentile(fps, .5);
              result['fpsP10'] = benchmarkPercentile(fps, .1);
              result['medianFrameP95Ms'] = benchmarkPercentile(p95, .5);
            }
            if (variant.structures) {
              result['structureReadySnapshots'] = structureReady;
              result['structureLoadingSnapshots'] = structureLoading;
              result['structureMedianTriangles'] = benchmarkPercentile(
                structureTriangles,
                .5,
              );
              result['structureMedianCommands'] = benchmarkPercentile(
                structureCommands,
                .5,
              );
              result['structureMedianEffectiveSse'] = benchmarkPercentile(
                effectiveSse,
                .5,
              );
            }
            result['visibleLayers'] = visibleLayers.toList();
            result['incompleteLayers'] = incompleteLayers.toList();
            if (variant.structures) {
              result['structureCameraScopeSamples'] = structureScopes;
            }
            result['incompleteLayerReasons'] = incompleteLayerReasons;
            result['inactiveLayerIncompleteReasons'] =
                inactiveLayerIncompleteReasons;
            result.addAll(
              benchmarkLayerVisibilityEvidence(
                variant.layers,
                observedLayerSettings,
                visibleLayers,
                incompleteLayers,
              ),
            );
            // A run with no valid RF cannot establish an RF-on/off comparison.
            if (variant.sse != null) {
              if (variant.bridgeSupports) {
                result['bridgeGeometryObserved'] = supportGeometrySnapshots > 0;
              }
              result['bridgeGeometrySnapshots'] = supportGeometrySnapshots;
              result['maxComputedSupports'] = maxComputedSupports;
              result['maxVisibleSupports'] = maxVisibleSupports;
              result['bridgePublication'] = {
                'completeSnapshots': completeSupportSnapshots,
                'maxUnpublishedSupports': maxUnpublishedSupports,
                'maxSpatialChunks': maxSupportChunks,
                'lastCounters': measuredBridgeSupports,
                'initialRevisit': initialRevisit['bridgeSupports'],
                'firstComputedMs': revisitFirstComputedMs,
                'firstPublishedMs': revisitFirstPublishedMs,
              };
              result['structureTuningVerified'] =
                  tuningVerified &&
                  fps.isNotEmpty &&
                  (!variant.bridgeSupports || supportGeometrySnapshots > 0);
            }
            result['measuredInfrastructure'] = measuredInfrastructure;
            if (adaptiveTuning || thermalAdaptive) {
              result['adaptiveVerified'] = adaptiveVerified && fps.isNotEmpty;
            }
            result['adaptiveRendering'] = measuredAdaptive;
            result['initialAdaptiveRendering'] =
                initialRevisit['adaptiveRendering'];
            if (infra != null) {
              result['infrastructureObserved'] = {
                'vectors': vectorObserved,
                'modelsReady': modelObserved,
                'tunnels': tunnelObserved,
              };
              result['obstacleModelReadiness'] = {
                'readySnapshots': modelReadySnapshots,
                'completeSnapshots': modelCompleteSnapshots,
                'fullyBatchedSnapshots': modelFullyBatchedSnapshots,
                'maxEligible': modelMaxEligible,
                'maxRequested': modelMaxRequested,
                'fullPopulationSnapshots': modelFullPopulationSnapshots,
                'maxLegacyRequested': modelMaxLegacy,
                'maxReadyDeficit': modelMaxReadyDeficit,
                'pendingSnapshots': modelPendingSnapshots,
                'failedSnapshots': modelFailedSnapshots,
                'completeMedianFps': benchmarkPercentile(completeModelFps, .5),
              };
              result['obstacleCoverage'] = {
                'observedSnapshots': nearCoverageObserved,
                'completeNearSnapshots': nearCoverageSnapshots,
                'revisionPendingSnapshots': revisionPendingSnapshots,
                'hashMismatchSnapshots': hashMismatchSnapshots,
                'nearGeometryReadySnapshots': nearGeometrySnapshots,
                'nearVisualReadySnapshots': nearVisualSnapshots,
                'distinctPopulationHashes': populationHashes.length,
                'distinctNearPopulationHashes': nearPopulationHashes.length,
                'fullModelPopulationSnapshots': modelFullPopulationSnapshots,
                'strictlyVerified':
                    !infra.vectors ||
                    fps.isNotEmpty &&
                        nearCoverageObserved == fps.length &&
                        nearCoverageSnapshots == fps.length &&
                        nearGeometrySnapshots == fps.length &&
                        nearVisualSnapshots == fps.length &&
                        (!infra.models ||
                            modelFullPopulationSnapshots == fps.length),
              };
              result['collisionPreferenceVerified'] =
                  diagnosticsObserved && collisionPreferenceVerified;
              result['tunnelPreferenceVerified'] =
                  diagnosticsObserved && tunnelPreferenceVerified;
              result['tunnelEvidence'] =
                  !diagnosticsObserved || !tunnelPreferenceVerified
                  ? 'unverified'
                  : tunnelObserved
                  ? 'admitted'
                  : infra.tunnels
                  ? 'enabled-no-admission'
                  : 'disabled';
              result['infrastructureVerified'] =
                  diagnosticsObserved &&
                  tunnelPreferenceVerified &&
                  collisionPreferenceVerified &&
                  vectorObserved == infra.vectors &&
                  modelObserved == infra.models &&
                  (!infra.models || modelCompleteSnapshots > 0) &&
                  tunnelObserved == infra.tunnels;
            }
            result['status'] = result['streamingSettingsApplied'] == false
                ? 'completed-streaming-unverified'
                : result['activePhysicsVerified'] == false
                ? 'completed-physics-unverified'
                : result['adaptiveVerified'] == false
                ? 'completed-adaptive-unverified'
                : result['infrastructureVerified'] == false
                ? 'completed-infrastructure-unverified'
                : result['structureTuningVerified'] == false
                ? 'completed-tuning-unverified'
                : result['layerVisibilityVerified'] != true
                ? 'completed-layers-unverified'
                : variant.rf && rfValid == 0
                ? 'completed-rf-unverified'
                : 'completed';
            if (variant.residentRenderControl) {
              final thermal = result['thermalMeasuredPreflight'];
              result['residentThermalEvidence'] =
                  result['thermalClassification'] == 'unavailable'
                  ? 'unavailable'
                  : thermal is Map &&
                        thermal['outcome'] == 'ready' &&
                        result['thermalClassification'] == 'none-or-light' &&
                        result['powerSaveObserved'] != true &&
                        result['nonInteractiveObserved'] != true
                  ? 'ready'
                  : 'not-comparable';
              final resident = result['residentRenderEvidence'];
              final residentWarmup = result['residentWarmup'];
              result['residentRenderComparisonReady'] =
                  result['status'] == 'completed' &&
                  result['speedPlanReproduced'] == true &&
                  residentWarmup is Map &&
                  residentWarmup['speedPlanReproduced'] == true &&
                  result['scenarioValidation'] == 'observed' &&
                  resident is Map &&
                  resident['nativeResidentVerified'] == true &&
                  resident['terrainQuietVerified'] == true;
            }
            if (thermalAdaptive) {
              final reference = runs.firstWhere(
                (run) =>
                    run['effectiveDynamicsSha256'] is String &&
                    run['geographicRfPlan'] is Map,
                orElse: () => result,
              );
              result['thermalComparison'] = {
                'referenceCase': reference['case'],
                'sameGeographicPlan':
                    result['geographicRfPlan'] is Map &&
                    jsonEncode(result['geographicRfPlan']) ==
                        jsonEncode(reference['geographicRfPlan']),
                'sameDynamics':
                    result['effectiveDynamicsSha256'] is String &&
                    result['effectiveDynamicsSha256'] ==
                        reference['effectiveDynamicsSha256'],
                'coolStartVerified':
                    (result['thermalMeasuredPreflight'] as Map?)?['outcome'] ==
                        'ready' &&
                    measuredResources.isNotEmpty &&
                    measuredResources.first['thermalStatus'] is num &&
                    (measuredResources.first['thermalStatus'] as num) <= 1,
              };
            }
            // Rotation is a separate diagnostic AFTER the measured reference
            // pass. Use the endpoint where geometry has had time to arrive;
            // retry on subsequent reference runs if no baseline was available.
            final rotation = metadata['stationaryRotation'];
            if (rotationTest &&
                !physicsTuning &&
                variant ==
                    (adaptiveTuning
                        ? BenchmarkCase.adaptiveMatrix.first
                        : discoveryTuning
                        ? BenchmarkCase.discoveryMatrix.first
                        : infrastructureTuning
                        ? BenchmarkCase.infrastructureMatrix.first
                        : structureTuning
                        ? BenchmarkCase.structureMatrix.first
                        : BenchmarkCase.matrix.first) &&
                (rotation is! Map ||
                    rotation['status'] == 'unverified-no-baseline')) {
              status = 'stationary rotation';
              _notify();
              try {
                metadata['stationaryRotation'] = await _stationaryRotation();
              } catch (_) {
                check();
                metadata['stationaryRotation'] = {
                  'status': 'unverified-interrupted',
                };
              }
              check();
            }
            await globe.exitSimulation();
            await _scenePerformance(action: 'stop');
            check();
          } on _BenchmarkCancelled {
            rethrow;
          } catch (failure) {
            check();
            if (variant.rfDistance == null && !speedAcro) rethrow;
            result['failureStage'] = status;
            result['failureType'] = failure.runtimeType.toString();
            result['failureCategory'] = benchmarkFailureCategory(failure);
            result['flightStartFailureStage'] = benchmarkStartFailureStage(
              failure,
            );
            result['status'] = 'failed-scenario';
            result['technicalCompletion'] = false;
            result['scenarioValidation'] = 'not-exercised';
            result['sampleCount'] =
                recording.count - (result['firstSample'] as int);
            // Cleanup must succeed before proceeding; never hide a renderer
            // change, cancellation, or an inability to restore the session.
            await globe.exitSimulation();
            await globe.scenePerformance(action: 'stop');
            check();
          } finally {
            result['lifecycleEndMs'] = _lifecycleClock.elapsedMilliseconds;
            // Outside the measured pass, including skipped and failed cases.
            await _checkpoint(metadata);
          }
        }
      }
      if (nativeLayerStudy) {
        metadata['residentRenderPairs'] = [
          for (var rep = 1; rep <= repetitions; rep++)
            benchmarkResidentRenderPair(runs, rep),
        ];
      }
      status =
          runs.any(
            (run) => [
              'failed-scenario',
              'skipped-no-rf-corridor',
            ].contains(run['status']),
          )
          ? 'completed-with-unexercised-scenarios'
          : 'completed';
    } on _BenchmarkCancelled {
      status = 'cancelled';
    } catch (failure) {
      metadata['failureStage'] = status;
      metadata['failureCategory'] = benchmarkFailureCategory(failure);
      status = _cancelled ? 'cancelled' : 'failed';
      // Only retain exact, predefined messages. Raw provider/bridge errors
      // may contain source URLs; never display or export them here.
      final startStage = benchmarkStartFailureStage(failure);
      final terrainFailure = benchmarkTerrainFailure(failure);
      if (!_cancelled && startStage != null) {
        metadata['flightStartFailureStage'] = startStage;
      }
      error = _cancelled
          ? null
          : startStage != null
          ? 'Benchmark flight start failed: $startStage.'
          : terrainFailure ??
                'Benchmark interrupted (${metadata['failureStage']}). Check route, terrain, replay and sample limits.';
    } finally {
      final cleanupErrors = <String>[];
      if (!await resources.keepScreenOn(false) &&
          metadata['keepScreenOnApplied'] == true) {
        cleanupErrors.add('keep-screen-on');
      }
      if (globe.isReady) {
        try {
          await globe.scenePerformance(action: 'stop');
        } catch (_) {
          cleanupErrors.add('profiler');
        }
      }
      // Stop flight, restore RF, then release the renderer's temporary session.
      if (globe.isReady) {
        try {
          await globe.exitSimulation();
        } catch (_) {
          cleanupErrors.add('navigation');
        }
      }
      try {
        await globe.liveRadio.configure(originalRadio);
      } catch (_) {
        cleanupErrors.add('radio');
      }
      try {
        await globe.endBenchmark();
      } catch (_) {
        cleanupErrors.add('renderer');
      }
      if (cleanupErrors.isNotEmpty) {
        status = 'cleanup-failed';
        error =
            'Could not confirm restoration: ${cleanupErrors.join(', ')}. Reload the renderer before continuing.';
      }
      if (runs.isNotEmpty &&
          ['warming', 'measuring'].contains(runs.last['status'])) {
        runs.last['status'] = status;
        runs.last['sampleCount'] =
            recording.count - (runs.last['firstSample'] as int);
      }
      if (status == 'cancelled' &&
          [
            'renderer-hidden',
            'renderer-visibility-unverified',
          ].contains(_lifecycle['cancelReason'])) {
        error = 'Benchmark interrupted: renderer visibility could not be maintained. Keep the Windows window visible.';
      }
      metadata['status'] = status;
      metadata['cleanupErrors'] = cleanupErrors;
      recording.stop();
      await _checkpoint(metadata);
      // Do not retain developer measurements after developer mode is disabled.
      WidgetsBinding.instance.removeObserver(this);
      _lifecycleClock.stop();
      if (!globe.developerMenusEnabled || _disposed) {
        portableRfHints = [];
        recording.clear();
        runs.clear();
        status = 'idle';
        error = null;
      }
      active = false;
      progress = 0;
      _notify();
    }
  }

  /// Separate stationary diagnostic; its samples never enter the FPS matrix.
  Future<Map<String, Object?>> _stationaryRotation() async {
    await globe.controlRoutePlayback('pause');
    await globe.benchmarkRotationPose(0, 0);
    await globe.scenePerformance(action: 'stop');
    await _scenePerformance(action: 'start');
    final samples = <Map<String, Object?>>[];
    Map<dynamic, dynamic> supportData(Map<String, dynamic> scene) =>
        scene['bridgeSupports'] is Map
        ? scene['bridgeSupports'] as Map
        : const {};
    Map<dynamic, dynamic> baseline = const {};
    try {
      // Allow the first source-backed supports to arrive, but do not spin forever.
      for (var i = 0; i < 20; i++) {
        check();
        baseline = supportData(await _scenePerformance());
        if ((baseline['visibleSupports'] as num? ?? 0) > 0 &&
            baseline['geometryReady'] == true) {
          break;
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      }
      if ((baseline['visibleSupports'] as num? ?? 0) == 0 ||
          baseline['geometryReady'] != true) {
        return {
          'status': 'unverified-no-baseline',
          'baselineCount': 0,
          'samples': samples,
        };
      }
      for (var i = 0; i <= 12; i++) {
        check();
        final heading = (i % 12) * 30.0;
        final pitch = i == 12 ? 0.0 : [0.0, 20.0, -20.0][i % 3];
        await globe.benchmarkRotationPose(heading, pitch);
        await Future<void>.delayed(const Duration(milliseconds: 650));
        check();
        final support = supportData(await _scenePerformance());
        samples.add({
          'heading': heading,
          'pitch': pitch,
          for (final key in [
            'visibleSupports',
            'supportTransformHash',
            'supportRemovedDuringDraw',
            'supportCleared',
            'supportPositionChanged',
            'supportHeightChanged',
            'supportRadiusChanged',
            'supportAdded',
            'lastRemovalReason',
            'supportAudit',
            'publishedTransformHash',
            'geometryReady',
            'pendingChunks',
            'queuedChunks',
            'chunkFailures',
          ])
            key: support[key],
        });
      }
      bool unchanged(String key) =>
          baseline[key] is num && samples.every((s) => s[key] == baseline[key]);
      final hasGeometry = (baseline['visibleSupports'] as num? ?? 0) > 0;
      final baselineCount = baseline['visibleSupports'] as num? ?? 0;
      final publishedStable = samples.every((s) {
        final count = s['visibleSupports'] as num? ?? 0;
        return count > baselineCount ||
            (count == baselineCount &&
                s['publishedTransformHash'] ==
                    baseline['publishedTransformHash']);
      });
      return {
        'status': !hasGeometry
            ? 'unverified-no-baseline'
            : [
                    'supportRemovedDuringDraw',
                    'supportCleared',
                    'supportPositionChanged',
                    'supportHeightChanged',
                    'supportRadiusChanged',
                    'chunkFailures',
                  ].every(unchanged) &&
                  publishedStable
            ? 'stable'
            : 'changed',
        'baselineCount': baseline['visibleSupports'],
        'baselineHash': baseline['supportTransformHash'],
        'samples': samples,
      };
    } finally {
      await globe.scenePerformance(action: 'stop');
    }
  }

  Future<void> _waitPass(
    double duration, {
    Future<void> Function()? sample,
    bool allowInitialPaused = false,
    bool allowEarlyFinished = false,
    int sampleIntervalMs = 1000,
  }) async {
    final clock = Stopwatch()..start();
    var nextSampleMs = sampleIntervalMs;
    var seenPlaying = false;
    // Monotonic watchdog: low FPS, hidden window or stalled renderer cannot
    // leave the developer benchmark running indefinitely.
    final limitMs = ((duration * 3 + 15) * 1000).round();
    while (true) {
      check();
      if (clock.elapsedMilliseconds > limitMs) {
        throw StateError('Replay timeout');
      }
      final phase = globe.playbackPhase;
      if (phase == 'playing') seenPlaying = true;
      if (phase == 'finished' && (seenPlaying || allowEarlyFinished)) return;
      if (phase != 'playing') {
        if (!seenPlaying &&
            clock.elapsedMilliseconds < 1500 &&
            [
              'idle',
              'loading',
              'finished',
              if (allowInitialPaused) 'paused',
            ].contains(phase)) {
          await Future<void>.delayed(const Duration(milliseconds: 150));
          continue;
        }
        throw StateError('Replay interrupted: $phase');
      }
      if (progress != globe.playbackProgress) {
        progress = globe.playbackProgress;
        _notify();
      }
      if (sample != null && clock.elapsedMilliseconds >= nextSampleMs) {
        await sample();
        nextSampleMs = clock.elapsedMilliseconds + sampleIntervalMs;
      }
      await Future<void>.delayed(const Duration(milliseconds: 150));
    }
  }

  @override
  void dispose() {
    cancel();
    WidgetsBinding.instance.removeObserver(this);
    _disposed = true;
    recording.clear();
    super.dispose();
  }
}

// Only predefined categories are exported. Raw exception strings may contain
// source URLs, credentials or provider data.
String? benchmarkTerrainFailure(Object failure) {
  if (failure is! StateError) return null;
  switch (failure.message) {
    case 'BKG experimental replay requires terrain-relative AGL waypoints':
      return 'BKG experimental benchmark: use AGL waypoints instead of absolute or recorded heights.';
    case 'Geographic RF qualification requires standard Swiss terrain':
      return 'Geographic RF qualification requires standard Swiss terrain. Use route playback, speed course or Urban for BKG diagnostics.';
    case 'Benchmark terrain changed; prepare the route again':
      return 'Benchmark terrain changed. Wait for terrain to load and start the benchmark again.';
    case 'Benchmark requires ready Swiss or experimental BKG terrain':
      return 'Benchmark requires loaded Swiss or experimental BKG terrain.';
    default:
      return null;
  }
}

String benchmarkFailureCategory(Object failure) {
  if (benchmarkTerrainFailure(failure) != null) return 'benchmark-terrain';
  final start = benchmarkStartFailureStage(failure);
  if (start != null) return 'flight-start-$start';
  if (failure is TimeoutException) {
    if (failure.message == 'Globe command timed out: scene-performance') {
      return 'scene-performance-timeout';
    }
    return 'timeout';
  }
  if (failure is FormatException) return 'invalid-format';
  if (failure is StateError) {
    if (failure.message == 'Globe response exceeds frame limit') {
      return 'response-frame-limit';
    }
    if (failure.message == 'Replay timeout') return 'replay-watchdog';
    if (failure.message.toString().startsWith('Replay interrupted:')) {
      return 'replay-interrupted';
    }
    return 'state-error';
  }
  if (failure is ArgumentError) return 'invalid-argument';
  return 'unexpected-error';
}

String benchmarkReferenceSite(double lat, double lon) {
  if ((lat - 46.70621).abs() < .008 && (lon - 8.59926).abs() < .012) {
    return 'Wassen';
  }
  if ((lat - 46.94757).abs() < .008 && (lon - 7.44767).abs() < .012) {
    return 'Bern Altstadt';
  }
  if ((lat - 46.668).abs() < .008 && (lon - 8.588).abs() < .012) {
    return 'Göschenen';
  }
  return 'custom';
}

String? benchmarkStartFailureStage(Object failure) {
  if (failure is! StateError) return null;
  for (final stage in [
    'terrain',
    'rf-planning',
    'initialization',
    'camera',
    'graphics',
    'activation',
  ]) {
    if (failure.message == 'Benchmark flight start failed: $stage') {
      return stage;
    }
  }
  return null;
}

/// Versioned, explicit effective physics projection. HUD rendering and
/// manual controller mapping do not affect scripted physics inputs.
Map<String, Object?> benchmarkDynamicsProjection(
  Map<String, dynamic> configuration, {
  required Object? rfProfiles,
  required double antennaHeight,
  required bool collisionEnabled,
  Object? wind,
  Map<String, Object>? signal,
  Map<String, Object?>? collisionContext,
}) => {
  for (final key in const [
    'agl',
    'maxSpeed',
    'climbSpeed',
    'acceleration',
    'deceleration',
    'flightMode',
    'physicsModel',
    'physicsStepHz',
    'failsafe',
    'batterySagResistanceOhmsPerCell',
    'batteryProfile',
    'propulsionProfile',
    'acroThrustToWeight',
    'acroThrustCurve',
    'acroMotorTimeConstant',
    'acroTerminalVelocity',
    'aerodynamics',
    'rotation',
    'descentAerodynamics',
    'collisionResponse',
    'acroRollRate',
    'acroPitchRate',
    'acroYawRate',
    'acroRateExpo',
    'controller',
    'lowBatteryCellVoltage',
    'criticalBatteryCellVoltage',
    'batteryUseChemistryThresholds',
  ])
    key: configuration[key],
  'rfProfiles': rfProfiles,
  'antennaHeight': antennaHeight,
  'modelCollisions': collisionEnabled,
  'collisionContext': collisionContext,
  'wind': wind is Map && wind['affectFlight'] == false
      ? const {'affectFlight': false}
      : wind,
  'signal': signal == null
      ? null
      : {
          for (final key in const [
            'frequencyMhz',
            'clearanceFraction',
            'useSurfaces',
            'surfaces',
          ])
            key: signal[key],
        },
};

Object? _canonicalDynamicsValue(Object? value) {
  if (value is Map) {
    final keys = value.keys.cast<String>().toList()..sort();
    return {for (final key in keys) key: _canonicalDynamicsValue(value[key])};
  }
  if (value is List) return value.map(_canonicalDynamicsValue).toList();
  return value;
}

String benchmarkDynamicsHash(Map<String, Object?> value) => sha256
    .convert(utf8.encode(jsonEncode(_canonicalDynamicsValue(value))))
    .toString();

double? benchmarkPercentile(List<double> values, double fraction) {
  if (values.isEmpty) return null;
  final sorted = values.toList()..sort();
  final index = (sorted.length - 1) * fraction;
  final low = index.floor();
  final high = index.ceil();
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}

class _BenchmarkCancelled implements Exception {
  const _BenchmarkCancelled();
}

/// A missing terrain anchor is not a ready model. Verify all currently eligible
/// models, while recording the full requested/eligible population separately.
bool benchmarkObstacleCoverageRevisionMatches(
  Map<dynamic, dynamic> discovery,
  Map<dynamic, dynamic> vectors,
) {
  final revision = discovery['reportedRevision'];
  final report = discovery['reportedReportId'];
  return revision is int &&
      report is int &&
      report > 0 &&
      discovery['reportPending'] == 0 &&
      discovery['localRevision'] == revision &&
      vectors['publishedRevision'] == revision &&
      vectors['protectedRevision'] == revision &&
      vectors['protectedReportId'] == report;
}

bool benchmarkObstacleModelsComplete(Map<dynamic, dynamic> stats) {
  final eligible = stats['eligible'];
  return eligible is num &&
      eligible > 0 &&
      stats['readyEligible'] == eligible &&
      stats['failed'] == 0;
}

/// Requested visibility alone does not demonstrate that a bridge was built.
/// Empty routes are intentionally unverified for bridge performance comparisons.
bool benchmarkSupportGeometryObserved(
  int mode, {
  required Object? computed,
  required Object? visible,
}) {
  final count = mode == 2 ? computed : visible;
  return count is num && count.isFinite && count > 0;
}
