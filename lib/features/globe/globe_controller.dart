import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;

import '../scenery/scenery_manifest.dart';
import '../scenery/scenery_model_import.dart';

import '../scenery/scenery_repository.dart';
import '../scenery/scenery_catalog_controller.dart';
import '../scenery/scenery_alignment_session.dart';
import '../scenery/scenery_collision_import.dart';
import '../scenery/scenery_package.dart';

import '../../core/osint/osint_provider.dart';
import '../../core/osint/osint_dataset.dart';
import '../../core/osint/osint_provider_state.dart';
import '../../core/osint/osint_source.dart';
import '../../core/osint/osint_cache_database.dart';
import '../../core/osint/osint_dataset_store.dart';
import '../../core/osint/cached_osint_provider.dart';
import '../../core/geo/geo_coordinate_service.dart';
import '../../core/localization/app_localizations.dart';
import '../../core/performance/app_lifecycle_probe.dart';
import '../../core/models/user_preferences.dart';
import '../../core/models/activity_profile.dart';
import '../../core/models/outdoor_layer.dart';
import '../observations/observation_controller.dart';
import '../../core/database/repositories/user_preferences_repository.dart';
import '../airspace/data/swiss_uas_provider.dart';
import '../airspace/uas_dataset_assessment.dart';
import '../airspace/uas_zone_details.dart';
import '../airspace/uas_airspace_checker.dart';
import '../../core/osint/geojson_performance.dart';
import '../../core/osint/geojson_osint_provider.dart';
import '../obstacles/obstacle_map_controller.dart';
import '../obstacles/swiss_obstacle_provider.dart';
import 'globe_bridge.dart';
import 'infrastructure_clearance.dart';
import 'route_map_state.dart';
import 'globe_location_controller.dart';
import '../mobility/navigation_location.dart';
import '../simulation/simulation_settings.dart';
import '../simulation/signal_hud_settings.dart';
import '../simulation/failsafe_settings.dart';
import '../simulation/controller_settings.dart';
import '../simulation/flight_recording.dart';
import '../simulation/route_playback.dart';
import '../../core/models/flight_route.dart';
import '../signal/live_radio_controller.dart';
import '../signal/live_sampling_policy.dart';
import '../signal/radio_analysis.dart';
import '../../core/models/scene_time.dart';
import '../weather/wind_field.dart';
import '../weather/wind_field_service.dart';
import '../weather/wind_map_controller.dart';
import '../avalanche/avalanche_provider.dart';
import '../avalanche/avalanche_map_controller.dart';

export 'globe_bridge.dart' show GlobeBridgeOptions, GlobeCommandSender;
export '../airspace/uas_zone_details.dart' show UasZoneDetails;
export '../../core/models/user_preferences.dart'
    show GlobeMapStyle, GlobeOverlay, NavigationEnvironmentMode;

class GlobePoint {
  const GlobePoint({
    required this.latitude,
    required this.longitude,
    required this.altitude,
    this.heightReference = VerticalReference.unverified,
  });

  final double latitude;
  final double longitude;
  final double altitude;
  final VerticalReference heightReference;
}

class TerrainElevation {
  const TerrainElevation({
    required this.latitude,
    required this.longitude,
    required this.elevation,
    required this.samplingMethod,
  });

  final double latitude;
  final double longitude;

  final ReferencedElevation elevation;

  double get heightMeters => elevation.meters;

  /// Method used by Cesium to sample the terrain.
  final String samplingMethod;
}

class SpotMapMarker {
  const SpotMapMarker({
    required this.id,
    required this.name,
    required this.latitude,
    required this.longitude,
  });

  final int id;
  final String name;
  final double latitude;
  final double longitude;

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'latitude': latitude,
    'longitude': longitude,
  };
}

enum GlobeTerrainState { loading, ready, unavailable, offline }

class GlobeController extends ChangeNotifier {
  GlobeController({
    OsintProvider<Map<String, dynamic>>? uasProvider,
    SwissObstacleProvider? obstacleProvider,
    WindFieldService? windService,
    AvalancheProvider? avalancheProvider,
    NavigationLocationSource? locationSource,
    GlobeBridgeOptions bridgeOptions = const GlobeBridgeOptions(),
  }) : _ownsUasProvider = uasProvider == null,
       _bridge = GlobeBridge(options: bridgeOptions) {
    _uasProvider =
        uasProvider ??
        SwissUasProvider(
          persistentCache: JsonOsintDatasetStore(
            database: _sharedCache,
            storageTerms: SwissUasProvider.defaultSource.licenseUri!,
          ),
        );
    _uasProvider.addListener(_handleProviderChanged);
    location = GlobeLocationController(
      source: locationSource,
      send: (command) async {
        if (!_ready || _disposed) throw StateError('Renderer unavailable');
        await _send(command);
      },
    )..addListener(_handleProviderChanged);
    obstacles = ObstacleMapController(
      provider: obstacleProvider,
      cacheFactory: _sharedCache,
      send: (command) async {
        await _bridge.send(command, timeout: _bridge.options.datasetTimeout);
      },
      preferences: () => _preferences,
      savePreferences: _savePreferences,
      canEdit: () => canEditPreferences && _ready,
      onSelected: () {
        _selectedPoint = null;
        _selectedSpotId = null;
        _resetUasSelection();
      },
    )..addListener(_handleProviderChanged);
    wind = WindMapController(
      service: windService,
      send: (command) async {
        if (_ready && !_disposed) await _bridge.send(command);
      },
    )..addListener(_handleProviderChanged);
    recording = FlightRecording((command) => _send(command))
      ..addListener(_handleProviderChanged);
    liveRadio = LiveRadioController(send: _send, sample: _queryLiveRadioTerrain)
      ..addListener(_handleProviderChanged);
    avalanche = AvalancheMapController(
      provider:
          avalancheProvider ??
          AvalancheProvider(
            persistentCache: JsonOsintDatasetStore(
              database: _sharedCache,
              storageTerms: AvalancheProvider.defaultSource.licenseUri!,
            ),
          ),
      send: showSituationalOverlay,
      preferences: () => _preferences,
      savePreferences: _savePreferences,
    )..addListener(_handleProviderChanged);
    observations = ObservationController(
      cacheFactory: _sharedCache,
      send: showSituationalOverlay,
    )..addListener(_handleProviderChanged);
  }

  late final ObstacleMapController obstacles;
  late final GlobeLocationController location;
  Map<String, dynamic>? _searchDestination;

  Future<void> selectSearchDestination({
    required String name,
    required double latitude,
    required double longitude,
  }) async {
    if (name.isEmpty ||
        name.length > 250 ||
        !latitude.isFinite ||
        latitude.abs() > 90 ||
        !longitude.isFinite ||
        longitude.abs() > 180) {
      throw ArgumentError('Invalid search destination');
    }
    await location.setFollowing(false);
    final command = <String, dynamic>{
      'type': 'set-search-destination',
      'name': name,
      'latitude': latitude,
      'longitude': longitude,
    };
    await _send(command);
    _searchDestination = command;
  }

  bool get developerMenusEnabled => _preferences.developerMenusEnabled;
  bool get developerOverlayEnabled =>
      developerMenusEnabled && _preferences.developerOverlayEnabled;

  Future<void> setDeveloperMenusEnabled(bool enabled) async {
    _checkPreferencesEditable();
    await _savePreferences(
      _preferences.copyWith(developerMenusEnabled: enabled),
    );
    if (_disposed) return;
    if (!developerMenusEnabled) {
      obstacles.setDiagnosticsEnabled(false);
      if (liveRadio.diagnosticsEnabled) liveRadio.setDiagnosticsEnabled(false);
      if (_ready) {
        // Visual debugging is independent of navigation and collisions.
        await _request({'type': 'clear-scenery-collision-debug'});
      }
    }
    if (!_disposed) notifyListeners();
  }

  Future<void> setDeveloperOverlayEnabled(bool enabled) async {
    _checkPreferencesEditable();
    await _savePreferences(
      _preferences.copyWith(developerOverlayEnabled: enabled),
    );
    if (!_disposed) notifyListeners();
  }

  bool get touchControlsVisible => _preferences.touchControlsVisible;
  Future<void> setTouchControlsVisible(bool visible) async {
    _checkPreferencesEditable();
    if (_ready) await _send({'type': 'set-touch-controls', 'visible': visible});
    await _savePreferences(
      _preferences.copyWith(touchControlsVisible: visible),
    );
    if (!_disposed) notifyListeners();
  }

  late final WindMapController wind;
  late final FlightRecording recording;
  late final LiveRadioController liveRadio;
  late final AvalancheMapController avalanche;
  late final ObservationController observations;
  VoidCallback? onLiveRadioSettingsRequested;
  Future<List<double>> _queryLiveRadioTerrain(
    List<Wgs84Coordinate> positions,
  ) async {
    if (!_terrainAvailable ||
        positions.isEmpty ||
        positions.length > LiveSamplingPolicy.maximumQueryPoints) {
      throw StateError('TERRAIN_UNAVAILABLE: Live terrain unavailable');
    }
    final epoch = terrainRevision;
    final analysisRequestId = liveRadio.requestId;
    final data = await _request(
      {
        'type': 'query-live-radio-terrain',
        'generation': liveRadio.generation,
        'analysisRequestId': analysisRequestId,
        'motionPriority': liveRadio.motionPriority,
        'positions': [
          for (final p in positions)
            {'latitude': p.latitude, 'longitude': p.longitude},
        ],
      },
      timeout: liveRadio.activeRequestTimeout,
      cancelled: liveRadio.requestCancellation,
    );
    final heights = data['heights'];
    if (!_terrainAvailable ||
        terrainRevision != epoch ||
        liveRadio.requestId != analysisRequestId ||
        data['heightReference'] != 'wgs84Ellipsoid' ||
        data['samplingMethod'] != 'most-detailed-available' ||
        heights is! List ||
        heights.length != positions.length ||
        heights.any((h) => h is! num || !h.isFinite || h.abs() > 100000)) {
      throw const FormatException('Incomplete live terrain');
    }
    if (data['diagnostics'] case final Map<String, dynamic> diagnostics) {
      liveRadio.recordTerrainDiagnostics(diagnostics);
    }
    return heights.map((h) => (h as num).toDouble()).toList(growable: false);
  }

  VoidCallback? onRecordingReviewRequested;
  Future<void> discardFlightRecording() async {
    recording.discard();
    if (_ready) {
      try {
        await _send({
          'type': 'flight-recording-control',
          'action': 'restore',
          'id': 'empty-${DateTime.now().microsecondsSinceEpoch}',
          'count': 0,
        });
      } catch (_) {
        /* The next start clears renderer-only remnants. */
      }
    }
  }

  Future<void> _recordingAction(String action) async {
    if (recording.busy) return;
    try {
      if (action == 'review') {
        if (recording.running) await recording.control('stop');
      } else {
        await recording.control(action);
      }
      if ((action == 'stop' || action == 'review') && recording.hasSamples) {
        onRecordingReviewRequested?.call();
      }
    } catch (_) {
      /* The recording retains its data and exposes the failure. */
    }
  }

  VoidCallback? onWindSettingsRequested;
  Future<void> loadWindAtSelection({
    required WindTimeMode mode,
    DateTime? timeUtc,
    double radiusMeters = 1500,
  }) async {
    final selected = _spotMarkers
        .where((s) => s.id == _selectedSpotId)
        .firstOrNull;
    double? latitude = selected?.latitude ?? _selectedPoint?.latitude,
        longitude = selected?.longitude ?? _selectedPoint?.longitude;
    if (_simulationActive) {
      latitude = null;
      longitude = null;
    }
    if (latitude == null || longitude == null) {
      if (!_ready) throw StateError('Globe is not ready');
      final center = await _bridge.send({'type': 'query-wind-center'});
      final lat = center['latitude'], lon = center['longitude'];
      if (lat is! num || lon is! num || !lat.isFinite || !lon.isFinite) {
        throw StateError('Choose a map point first');
      }
      latitude = lat.toDouble();
      longitude = lon.toDouble();
    }
    await wind.load(
      latitude: latitude,
      longitude: longitude,
      timeMode: mode,
      timeUtc: timeUtc,
      radiusMeters: radiusMeters,
    );
  }

  void _handleProviderChanged() {
    if (!_disposed) notifyListeners();
  }

  late final OsintProvider<Map<String, dynamic>> _uasProvider;
  OsintCacheDatabase? _cache;
  OsintCacheDatabase _sharedCache() => _cache ??= OsintCacheDatabase.open();
  OsintProvider<Map<String, dynamic>> get uasProvider => _uasProvider;
  final bool _ownsUasProvider;
  late final _airspaceChecker = UasAirspaceChecker(_uasProvider);

  Future<UasAirspaceCheck> checkAirspace(
    List<Wgs84Coordinate> positions, {
    bool forceRefresh = false,
  }) async {
    if (_disposed) throw StateError('Globe controller is disposed');
    final result = await _airspaceChecker.check(
      positions,
      forceRefresh: forceRefresh,
    );
    if (_disposed) throw StateError('Globe controller is disposed');
    return result;
  }

  final GlobeBridge _bridge;
  bool _disposed = false;
  int _connectionGeneration = 0;
  int _uasOperation = 0;
  GlobeMapStyle _requestedMapStyle = GlobeMapStyle.satellite;
  double _requestedUasOpacity = 0.20;

  final Map<String, Map<String, dynamic>> _weatherOverlayCommands = {};
  Map<String, dynamic>? _radarCommand;
  Map<String, dynamic>? _datedImageryCommand;
  String _datedImageryStatus = 'off';
  String? _datedImageryError;
  int _datedImageryRevision = 0;
  String get datedImageryStatus => _datedImageryStatus;
  String? get datedImageryError => _datedImageryError;
  bool get datedImageryVisible => _datedImageryCommand != null;
  String? get datedImageryItemId => _datedImageryCommand?['id'] as String?;
  int _radarRevision = 0;
  Map<String, dynamic>? _roadNavigationCommand;
  bool? get roadNavigationFollowing =>
      _roadNavigationCommand?['follow'] as bool?;
  bool _renderingPaused = false;
  bool get canApplyActivityDefaults =>
      _ready &&
      canEditPreferences &&
      !_renderingPaused &&
      !_benchmarkActive &&
      !navigationActive &&
      !_simulationPending &&
      !_groundViewPending &&
      _roadNavigationCommand == null;

  /// Profiles change only normal map defaults. Active modes retain priority.
  /// This deliberately avoids replaying layers, requesting data or moving the camera.
  Future<bool> applyActivityDefaults(ActivityMapDefaults defaults) async {
    if (!canApplyActivityDefaults) return false;
    if (defaults.style != null && defaults.style != _requestedMapStyle) {
      await _send({'type': 'set-map-style', 'style': defaults.style!.name});
      _requestedMapStyle = defaults.style!;
    }
    if (!canApplyActivityDefaults) return false;
    if (defaults.savedPlaces != null &&
        defaults.savedPlaces != _savedSpotsVisible) {
      await _send({
        'type': 'set-spots-visible',
        'visible': defaults.savedPlaces,
      });
      _savedSpotsVisible = defaults.savedPlaces!;
    }
    if (!canApplyActivityDefaults) return false;
    if (defaults.lighting != null && defaults.lighting != realisticLighting) {
      await _send({..._sceneCommand(), 'lighting': defaults.lighting});
    }
    if (!canApplyActivityDefaults) return false;
    await _savePreferences(
      _preferences.copyWith(
        mapStyle: defaults.style,
        savedSpotsVisible: defaults.savedPlaces,
        realisticLighting: defaults.lighting,
      ),
    );
    if (!_disposed) notifyListeners();
    return true;
  }

  // Test-service consent is session-only. Never persist this alongside map
  // preferences or offline regions. Test-only APK builds may opt in explicitly.
  bool _bkg3dTestEnabled = const bool.fromEnvironment('FPV_REGIONAL_3D_TEST');
  bool get bkg3dTestEnabled => _bkg3dTestEnabled;

  Future<void> setBkg3dTestEnabled(bool enabled) async {
    _checkPreferencesEditable();
    if (_ready) {
      final result = await _request({
        'type': 'set-bkg-3d-test',
        'enabled': enabled,
      });
      if (result['enabled'] != enabled) {
        throw StateError('BKG 3D test toggle was not acknowledged');
      }
    }
    _bkg3dTestEnabled = enabled;
    if (!_disposed) notifyListeners();
  }

  final Map<String, String> _sceneLayerStates = {};
  bool get buildings3dVisible => _preferences.buildings3dVisible;
  bool get vegetation3dVisible => _preferences.vegetation3dVisible;
  bool get structures3dVisible => _preferences.structures3dVisible;
  bool get sceneModelCollisionsEnabled =>
      _benchmarkModelCollisionsOverride ??
      _preferences.sceneModelCollisionsEnabled;
  BuildingAppearance get buildingAppearance => _preferences.buildingAppearance;
  double get structuresOpacity => _preferences.structuresOpacity;
  double get tunnelRoutesOpacity => _preferences.tunnelRoutesOpacity;
  // Retired overlays remain readable in older preference snapshots, but must
  // never reappear without controls after restoring or changing a profile.
  bool get tunnelRoutesVisible => false;
  bool get schematicTunnel3dEnabled => _preferences.schematicTunnel3dEnabled;
  int _schematicTunnelMeshCount = 0;
  int get schematicTunnelMeshCount => _schematicTunnelMeshCount;
  int _schematicTunnelMeshBudget = 56;
  int get schematicTunnelMeshBudget => _schematicTunnelMeshBudget;
  int _schematicTunnelConsidered = 0;
  int get schematicTunnelConsidered => _schematicTunnelConsidered;
  int _schematicTunnelSkipped = 0;
  int get schematicTunnelSkipped => _schematicTunnelSkipped;
  int _schematicTunnelClipped = 0;
  int get schematicTunnelClipped => _schematicTunnelClipped;
  String? _schematicTunnelMeshError;
  String? get schematicTunnelMeshError => _schematicTunnelMeshError;
  String _tunnelAutoState = 'hidden';
  String get tunnelAutoState => _tunnelAutoState;
  int _tunnelAutoCount = 0;
  int get tunnelAutoCount => _tunnelAutoCount;
  bool _tunnelAutoIncomplete = true;
  bool get tunnelAutoIncomplete => _tunnelAutoIncomplete;
  String? _tunnelAutoMessage;
  String? get tunnelAutoMessage => _tunnelAutoMessage;
  bool get tunnelExplorationEnabled => false;
  bool get realisticLighting => _preferences.realisticLighting;
  NavigationEnvironmentMode get navigationBuildings =>
      _preferences.navigationBuildings;
  NavigationEnvironmentMode get navigationVegetation =>
      _preferences.navigationVegetation;

  Map<String, dynamic> get _navigationSceneCommand => {
    'type': 'set-navigation-environment',
    'active': _roadNavigationCommand != null,
    'buildings': navigationBuildings.override,
    'vegetation': navigationVegetation.override,
  };

  Future<void> setNavigationEnvironment({
    NavigationEnvironmentMode? buildings,
    NavigationEnvironmentMode? vegetation,
  }) async {
    _checkPreferencesEditable();
    await _savePreferences(
      _preferences.copyWith(
        navigationBuildings: buildings,
        navigationVegetation: vegetation,
      ),
    );
    if (_ready) await _send(_navigationSceneCommand);
    if (!_disposed) notifyListeners();
  }

  String sceneLayerStatus(String key) => _sceneLayerStates[key] ?? 'hidden';

  List<Map<String, dynamic>> _tunnelRoutes = const [];
  List<Map<String, dynamic>> get tunnelRoutes =>
      List.unmodifiable(_tunnelRoutes);
  String? _tunnelScanError;
  String? get tunnelScanError => _tunnelScanError;
  bool _tunnelScanPending = false;
  bool get tunnelScanPending => _tunnelScanPending;
  bool _tunnelScanIncomplete = false;
  bool get tunnelScanIncomplete => _tunnelScanIncomplete;
  bool _tunnelExploring = false;
  bool get tunnelExploring => _tunnelExploring;
  String? _tunnelExploreMessage;
  String? get tunnelExploreMessage => _tunnelExploreMessage;
  Map<String, dynamic>? _selectedInfrastructure;
  Map<String, dynamic>? get selectedInfrastructure => _selectedInfrastructure;
  int _tunnelScanSequence = 0;
  bool _tunnelModelReady = false;
  bool get tunnelModelReady => _tunnelModelReady;
  bool _tunnelModelCanFly = false;
  bool get tunnelModelCanFly => _tunnelModelCanFly;
  int? _tunnelMeshTriangles;
  int? get tunnelMeshTriangles => _tunnelMeshTriangles;
  int? _tunnelCollisionTriangles;
  int? get tunnelCollisionTriangles => _tunnelCollisionTriangles;
  bool _tunnelModelPending = false;
  bool get tunnelModelPending => _tunnelModelPending;
  String? _tunnelModelQuality;
  String? get tunnelModelQuality => _tunnelModelQuality;
  String? _tunnelModelSource;
  String? get tunnelModelSource => _tunnelModelSource;
  String? _tunnelModelError;
  String? get tunnelModelError => _tunnelModelError;
  bool _tunnelFlightActive = false;
  bool get tunnelFlightActive => _tunnelFlightActive;

  Map<String, dynamic> get _tunnelCommand => {
    'type': 'set-tunnel-infrastructure',
    'routesVisible': tunnelRoutesVisible,
    'autoModels': _effectiveSchematicTunnel3dEnabled,
    'explorationAllowed': tunnelExplorationEnabled,
    'opacity': tunnelRoutesOpacity,
  };

  Future<void> setTunnelInfrastructure({
    bool? routesVisible,
    bool? autoModels,
    bool? explorationAllowed,
    double? opacity,
  }) async {
    if (opacity != null && (!opacity.isFinite || opacity < .2 || opacity > 1)) {
      throw ArgumentError.value(opacity, 'opacity');
    }
    _checkPreferencesEditable();
    await _savePreferences(
      _preferences.copyWith(
        tunnelRoutesVisible: false,
        schematicTunnel3dEnabled: autoModels,
        tunnelExplorationEnabled: false,
        tunnelRoutesOpacity: opacity,
      ),
    );
    if (!tunnelRoutesVisible && !schematicTunnel3dEnabled) {
      _tunnelRoutes = const [];
      _tunnelScanError = null;
      _tunnelExploring = false;
      _tunnelScanSequence++;
    }
    if (_ready) await _send(_tunnelCommand);
    if (!_disposed) notifyListeners();
  }

  Future<void> scanTunnelRoutes({int radiusMeters = 600}) async {
    // An explicit catalogue search remains available in the advanced tools;
    // it does not enable the retired axis overlay or surface exploration.
    if (_tunnelScanPending) return;
    if (radiusMeters < 150 || radiusMeters > 1500) {
      throw ArgumentError.value(radiusMeters, 'radiusMeters');
    }
    final seq = ++_tunnelScanSequence;
    final generation = _connectionGeneration;
    _tunnelScanPending = true;
    _tunnelScanError = null;
    notifyListeners();
    try {
      final result = await _request({
        'type': 'scan-tunnel-infrastructure',
        'radiusMeters': radiusMeters,
      }, timeout: const Duration(seconds: 20));
      if (seq != _tunnelScanSequence ||
          generation != _connectionGeneration ||
          _disposed) {
        return;
      }
      final raw = result['routes'];
      if (raw is! List || raw.length > 160) {
        throw const FormatException('Invalid tunnel search result');
      }
      final parsed = <Map<String, dynamic>>[];
      for (final item in raw) {
        if (item is! Map<String, dynamic> ||
            item['id'] is! String ||
            (item['id'] as String).length > 150 ||
            item['name'] is! String ||
            item['kind'] is! String ||
            item['source'] is! String) {
          throw const FormatException('Invalid tunnel route metadata');
        }
        parsed.add(item);
      }
      _tunnelRoutes = List.unmodifiable(parsed);
      _tunnelScanIncomplete = result['incomplete'] == true;
    } catch (error) {
      if (seq == _tunnelScanSequence && !_disposed) {
        _tunnelScanError = error.toString();
        _tunnelRoutes = const [];
      }
    } finally {
      if (seq == _tunnelScanSequence && !_disposed) {
        _tunnelScanPending = false;
        notifyListeners();
      }
    }
  }

  Future<void> focusTunnelRoute(String id, {bool end = false}) =>
      _send({'type': 'focus-tunnel-route', 'routeId': id, 'end': end});

  Future<void> exploreTunnelRoute(String id) =>
      _send({'type': 'explore-tunnel-route', 'routeId': id});

  Future<void> exitTunnelExploration() =>
      _send({'type': 'exit-tunnel-exploration'});

  /// Creates only an explicitly synthetic tunnel. Axes are not surveyed portals.
  Future<void> prepareTunnelModel(
    String id, {
    double? widthMeters,
    double? heightMeters,
    String? profile,
  }) async {
    if (!_ready || !_terrainAvailable || _tunnelModelPending) {
      throw StateError('Detailed terrain is required for simulated tunnels');
    }
    Map<String, dynamic>? route;
    for (final item in _tunnelRoutes) {
      if (item['id'] == id) {
        route = item;
        break;
      }
    }
    if (route == null && _selectedInfrastructure?['id'] == id) {
      route = _selectedInfrastructure;
    }
    if (route?['generationAllowed'] == false) {
      throw StateError('Route is not eligible for synthetic tunnel geometry');
    }
    final sourceWidth = route?['widthMeters'];
    final sourceHeight = route?['heightMeters'];
    final sourceProfile = route?['profile'];
    widthMeters ??= sourceWidth is num ? sourceWidth.toDouble() : 6;
    heightMeters ??= sourceHeight is num ? sourceHeight.toDouble() : 5;
    profile ??= sourceProfile is String ? sourceProfile : 'vaulted';
    if (!widthMeters.isFinite ||
        !heightMeters.isFinite ||
        widthMeters < 1.5 ||
        widthMeters > 15 ||
        heightMeters < 1.5 ||
        heightMeters > 12) {
      throw ArgumentError('Unsupported simulated tunnel dimensions');
    }
    if (profile != 'vaulted' &&
        profile != 'rectangular' &&
        profile != 'circular') {
      throw ArgumentError('Unsupported tunnel cross-section profile');
    }
    _tunnelModelPending = true;
    notifyListeners();
    try {
      await _bridge.send({
        'type': 'prepare-tunnel-model',
        'routeId': id,
        'widthMeters': widthMeters,
        'heightMeters': heightMeters,
        'profile': profile,
      }, timeout: _bridge.options.terrainTimeout);
    } finally {
      _tunnelModelPending = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> enterTunnelFlight({String mode = 'gps'}) async {
    if (!_tunnelModelReady ||
        !_tunnelModelCanFly ||
        !{'gps', 'angle', 'acro'}.contains(mode)) {
      throw StateError('Tunnel fly-through requires a complete flight profile');
    }
    await _bridge.send({
      'type': 'enter-tunnel-flight',
      'flightMode': mode,
    }, timeout: _bridge.options.terrainTimeout);
  }

  Future<void> importTunnelModel(Map<String, dynamic> document) async {
    if (!_ready || _tunnelModelPending) {
      throw StateError('Tunnel renderer is not ready');
    }
    final source = document['source'];
    final version = document['version'];
    if (document['elevationReference'] != 'WGS84_ELLIPSOID' ||
        source is! String ||
        source.trim().isEmpty ||
        source.length > 256 ||
        !(version == 1 &&
                document['sections'] is List &&
                (document['sections'] as List).length <= 96 ||
            version == 2 &&
                document['format'] == 'fpvmanager-georeferenced-trimesh' &&
                document['coordinateReference'] == 'EPSG:4979' &&
                document['visualMesh'] is Map &&
                document['collisionMesh'] is Map)) {
      throw const FormatException(
        'Expected cross sections (v1) or explicitly georeferenced mesh (v2)',
      );
    }
    final encodedLength = jsonEncode(document).length;
    if (encodedLength > 2097152) {
      throw const FormatException('Tunnel mesh exceeds 2 MiB');
    }
    await _bridge.send({
      'type': 'import-tunnel-model',
      'document': document,
    }, timeout: _bridge.options.datasetTimeout);
  }

  Future<void> removeTunnelModel() => _send({'type': 'remove-tunnel-model'});

  int _infrastructureRevision = 0;
  int get infrastructureRevision => _infrastructureRevision;
  int _infrastructureSurfaceCount = 0;
  int get infrastructureSurfaceCount => _infrastructureSurfaceCount;

  /// Session-local external geometry. Source claims are not an independent
  /// verification of bridge dimensions or real-world clearance.
  Future<void> importInfrastructureGeometry(
    Map<String, dynamic> document,
  ) async {
    if (!_ready || _disposed) throw StateError('Globe not ready');
    if (document['version'] != 1 ||
        document['elevationReference'] != 'WGS84_ELLIPSOID' ||
        document['source'] is! String ||
        document['surfaces'] is! List ||
        (document['surfaces'] as List).length > 48) {
      throw const FormatException('Unsupported infrastructure geometry input');
    }
    final result = await _request({
      'type': 'import-infrastructure-clearance',
      'document': document,
    }, timeout: _bridge.options.terrainTimeout);
    if (result['count'] is! int) {
      throw const FormatException(
        'Invalid infrastructure import acknowledgement',
      );
    }
    _infrastructureSurfaceCount = result['count'] as int;
    ++_infrastructureRevision;
    if (!_disposed) notifyListeners();
  }

  Future<void> showInfrastructureClearance(
    bool visible, {
    bool clearReport = false,
  }) async {
    if (!_ready || _disposed) return;
    await _send({
      'type': 'set-infrastructure-clearance-layer',
      'visible': visible,
      if (clearReport) 'clearReport': true,
    });
  }

  /// Only sampled WGS84 ellipsoidal heights are accepted. Missing elevations
  /// remain null; neither absent geometry nor no findings imply clearance.
  Future<InfrastructureClearanceReport> queryInfrastructureClearance(
    List<InfrastructureRoutePoint> points, {
    double droneRadiusMeters = 0.25,
    bool truncated = false,
  }) async {
    if (points.length < 2 ||
        points.length > 4096 ||
        !droneRadiusMeters.isFinite ||
        droneRadiusMeters < 0.05 ||
        droneRadiusMeters > 2 ||
        points.any(
          (p) =>
              !p.latitude.isFinite ||
              !p.longitude.isFinite ||
              p.latitude.abs() > 90 ||
              p.longitude.abs() > 180 ||
              (p.heightMetersWgs84 != null && !p.heightMetersWgs84!.isFinite) ||
              p.segment < 0 ||
              p.segment > 1000,
        )) {
      throw ArgumentError('Invalid bounded infrastructure route');
    }
    final revision = _infrastructureRevision;
    final result = await _request({
      'type': 'query-infrastructure-clearance',
      'samples': [for (final p in points) p.toJson()],
      'radiusMeters': droneRadiusMeters,
      'truncated': truncated,
    }, timeout: _bridge.options.terrainTimeout);
    if (!_ready || _disposed || revision != _infrastructureRevision) {
      throw StateError(
        'Infrastructure data or renderer changed during assessment',
      );
    }
    return InfrastructureClearanceReport.fromJson(result);
  }

  SceneTime? _simulationSceneTime;
  SceneTime? get simulationSceneTime => _simulationSceneTime;

  Map<String, dynamic> _sceneCommand({String? retry}) => {
    'type': 'set-scene-environment',
    'buildings': buildings3dVisible,
    'vegetation': vegetation3dVisible,
    'structures': structures3dVisible,
    'modelCollisions': sceneModelCollisionsEnabled,
    'structuresOpacity': structuresOpacity,
    'buildingAppearance': buildingAppearance.name,
    'lighting': realisticLighting,
    'retry': ?retry,
  };

  Future<void> setSceneEnvironment({
    bool? buildings,
    BuildingAppearance? buildingAppearance,
    bool? vegetation,
    bool? structures,
    bool? modelCollisions,
    double? structuresOpacity,
    bool? lighting,
    String? retry,
  }) async {
    _checkPreferencesEditable();
    if (retry != null &&
        !['buildings', 'vegetation', 'structures'].contains(retry)) {
      throw ArgumentError('Unknown 3D layer');
    }
    if (structuresOpacity != null &&
        (!structuresOpacity.isFinite ||
            structuresOpacity < .2 ||
            structuresOpacity > 1)) {
      throw ArgumentError.value(structuresOpacity, 'structuresOpacity');
    }
    if (buildings != null ||
        buildingAppearance != null ||
        vegetation != null ||
        structures != null ||
        modelCollisions != null ||
        structuresOpacity != null ||
        lighting != null) {
      await _savePreferences(
        _preferences.copyWith(
          buildings3dVisible: buildings,
          buildingAppearance: buildingAppearance,
          vegetation3dVisible: vegetation,
          structures3dVisible: structures,
          sceneModelCollisionsEnabled: modelCollisions,
          structuresOpacity: structuresOpacity,
          realisticLighting: lighting,
        ),
      );
    }
    if (_ready) await _send(_sceneCommand(retry: retry));
    if (!_disposed) notifyListeners();
  }

  Future<void> clearRouteTimePreview() async {
    if (_disposed) return;
    if (_routeEditorState != null) {
      _routeEditorState = {
        ..._routeEditorState!,
        'sceneTime': const SceneTime().toJson(),
      };
    }
    if (_ready) {
      await _send({
        'type': 'set-scene-time',
        'scope': 'route',
        ...const SceneTime().toJson(),
      });
    }
  }

  Future<int?> trimSceneMemory() async {
    if (!_ready || _disposed) return null;
    try {
      final result = await _request({'type': 'trim-scene-memory'});
      final epoch = result['pressureEpoch'];
      return result['pressureActive'] == true && epoch is int ? epoch : null;
    } catch (_) {
      // The WebView may already have been reclaimed or be restarting.
      return null;
    }
  }

  Future<Map<String, dynamic>?> reportSceneMemoryHeadroom(
    int pressureEpoch,
    Map<String, Object?>? headroom,
  ) async {
    if (!_ready || _disposed) return null;
    try {
      return await _request({
        'type': 'recover-scene-memory',
        'pressureEpoch': pressureEpoch,
        'headroom': headroom,
      });
    } catch (_) {
      return null;
    }
  }

  Future<void> setRenderingPaused(bool paused) async {
    if (_disposed) return;
    _renderingPaused = paused;
    wind.rendering(!paused);
    if (_ready) await _send({'type': 'set-rendering-paused', 'paused': paused});
    if (!_disposed) notifyListeners();
  }

  Future<void> setRoadNavigation({
    required bool active,
    required bool follow,
    double? latitude,
    double? longitude,
    double heading = 0,
    double cameraDistanceMeters = 550,
  }) async {
    if (!cameraDistanceMeters.isFinite ||
        cameraDistanceMeters < 60 ||
        cameraDistanceMeters > 1800 ||
        (latitude == null) != (longitude == null) ||
        !heading.isFinite ||
        heading < 0 ||
        heading >= 360 ||
        (latitude != null &&
            (!latitude.isFinite ||
                latitude.abs() > 90 ||
                !longitude!.isFinite ||
                longitude.abs() > 180))) {
      throw ArgumentError('Invalid road navigation fix');
    }
    final command = <String, dynamic>{
      'type': 'set-road-navigation',
      'active': active,
      'follow': follow,
      'cameraDistanceMeters': cameraDistanceMeters,
      'position': latitude == null
          ? null
          : {'latitude': latitude, 'longitude': longitude, 'heading': heading},
    };
    _roadNavigationCommand = active ? command : null;
    if (_ready) await _send(command);
  }

  final Map<String, Map<String, dynamic>> _situationalCommands = {};
  final Map<String, String> _situationalStatus = {};
  String? situationalStatus(String id) => _situationalStatus[id];
  OutdoorLayerPreference outdoorPreference(OutdoorLayer layer) =>
      _preferences.outdoorLayers[layer] ?? const OutdoorLayerPreference();
  Future<void> setOutdoorLayer(
    OutdoorLayer layer, {
    bool? visible,
    double? opacity,
    bool retry = false,
  }) async {
    _checkPreferencesEditable();
    final next = outdoorPreference(layer)
        .copyWith(visible: visible, opacity: opacity);
    final settings = {..._preferences.outdoorLayers, layer: next};
    encodeOutdoorPreferences(settings);
    await _savePreferences(_preferences.copyWith(outdoorLayers: settings));
    await showSituationalOverlay({
      'id': layer.rendererId,
      'visible': next.visible,
      'opacity': next.opacity,
      'retry': retry,
    });
  }

  bool situationalVisible(String id) => _situationalCommands.containsKey(id);
  double situationalOpacity(String id) =>
      (_situationalCommands[id]?['opacity'] as num?)?.toDouble() ?? .75;
  ({String name, String detail})? _situationalSelection;
  ({String name, String detail})? get situationalSelection =>
      _situationalSelection;
  int _situationalSelectionRevision = 0;
  int get situationalSelectionRevision => _situationalSelectionRevision;
  Future<void> showSituationalOverlay(Map<String, dynamic> value) async {
    final id = value['id'];
    if (!{
          'road',
          'roads',
          'traffic',
          'traffic-counters',
          'osm-poi',
          'ev-charging',
          'mobile-sites',
          'aircraft',
          'heliports',
          'wildfire',
          'wildfire-prevention',
          'drought-warning',
          'drought-index',
          'vegetation-vhi',
          'vegetation-vhi-all',
          'avalanche',
          'outdoor-context',
          'meteo-stations',
          'hydro-stations',
          'ground-route',
          ...OutdoorLayer.values.map((l) => l.rendererId),
        }.contains(id) ||
        value['visible'] is! bool) {
      throw ArgumentError('Invalid situational overlay');
    }
    final command = {...value, 'type': 'set-situational-overlay'};
    if (value['visible'] == true) {
      _situationalCommands[id as String] = command;
    } else {
      _situationalCommands.remove(id);
      _situationalStatus.remove(id);
    }
    if (!_disposed) notifyListeners();
    if (_ready) await _send(command);
  }

  /// Weather presentation is independent of Swiss airspace restrictions.
  Future<void> showWeatherOverlay(Map<String, dynamic> command) async {
    if (command['type'] != 'set-weather-overlay') {
      throw ArgumentError('Invalid weather overlay');
    }
    final kind = command['kind'];
    if (kind is! String ||
        !{
          'wind',
          'precipitation',
          'cloudCover',
          'rain',
          'snowfall',
          'snowDepth',
          'temperature',
        }.contains(kind)) {
      throw ArgumentError('Unsupported weather variable');
    }
    if (_weatherOverlayCommands.values.any(
      (c) => c['kind'] != kind && c['timestampUtc'] != command['timestampUtc'],
    )) {
      throw StateError(
        'Sichtbare Wetterraster benötigen dieselbe Prognosezeit. Bitte bisherige Raster entfernen oder die Zeit angleichen.',
      );
    }
    _weatherOverlayCommands[kind] = Map<String, dynamic>.unmodifiable(command);
    if (_ready) await _send(command);
    if (!_disposed) notifyListeners();
  }

  Future<void> clearWeatherOverlay({String? kind}) async {
    if (kind == null) {
      _weatherOverlayCommands.clear();
    } else {
      _weatherOverlayCommands.remove(kind);
    }
    if (_ready) await _send({'type': 'clear-weather-overlay', 'kind': ?kind});
    if (!_disposed) notifyListeners();
  }

  /// A dated image overlays but never replaces the user's chosen base map.
  /// Only a STAC-verified item and a supported rendering mode are permitted.
  Future<void> showDatedImagery(Map<String, dynamic> command) async {
    if (command['type'] != 'set-dated-imagery' ||
        command['visible'] != true ||
        !{
          'ch.swisstopo.swisseo_s2-sr_v200',
          'ch.swisstopo.spezialbefliegungen',
        }.contains(command['product']) ||
        command['id'] is! String ||
        (command['id'] as String).length > 160 ||
        command['bbox'] is! List ||
        (command['bbox'] as List).length != 4 ||
        command['opacity'] is! num ||
        (command['opacity'] as num) < 0 ||
        (command['opacity'] as num) > 1) {
      throw ArgumentError('Invalid dated imagery command');
    }
    if (!_ready || _disposed) throw StateError('Globe is not ready');
    final revision = ++_datedImageryRevision;
    _datedImageryCommand = null;
    _datedImageryStatus = 'loading';
    _datedImageryError = null;
    notifyListeners();
    try {
      final result = await _bridge.send(
        command,
        timeout: const Duration(seconds: 45),
      );
      if (revision != _datedImageryRevision || result['superseded'] == true) {
        return;
      }
      _datedImageryCommand = Map<String, dynamic>.unmodifiable(command);
      _datedImageryStatus = 'ready';
    } catch (_) {
      if (revision == _datedImageryRevision) {
        _datedImageryStatus = 'failed';
      }
      rethrow;
    } finally {
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> clearDatedImagery() async {
    ++_datedImageryRevision;
    _datedImageryCommand = null;
    _datedImageryStatus = 'off';
    _datedImageryError = null;
    if (_ready && !_disposed) {
      await _send({'type': 'clear-dated-imagery'});
    }
    if (!_disposed) notifyListeners();
  }

  /// MeteoSwiss observations are independent of weather-forecast sample times.
  Future<void> showMeteoSwissRadar(Map<String, dynamic> command) async {
    if (command['type'] != 'set-meteoswiss-radar' ||
        !{'RZC', 'CPC'}.contains(command['product'])) {
      throw ArgumentError('Invalid MeteoSwiss radar frame');
    }
    if (!_ready || _disposed) throw StateError('Globe is not ready');
    final revision = ++_radarRevision;
    final result = await _bridge.send(
      command,
      timeout: _bridge.options.datasetTimeout,
    );
    if (revision != _radarRevision || result['superseded'] == true) return;
    _radarCommand = Map<String, dynamic>.unmodifiable(command);
    if (!_disposed) notifyListeners();
  }

  Future<void> clearMeteoSwissRadar() async {
    _radarRevision++;
    _radarCommand = null;
    if (_ready && !_disposed) {
      await _send({'type': 'clear-meteoswiss-radar'});
    }
    if (!_disposed) notifyListeners();
  }

  bool get weatherOverlayVisible => _weatherOverlayCommands.isNotEmpty;
  Map<String, Map<String, dynamic>> get weatherOverlays =>
      Map.unmodifiable(_weatherOverlayCommands);
  Future<void> setWeatherOpacity(String kind, double opacity) async {
    if (!opacity.isFinite || opacity < 0 || opacity > 1) {
      throw ArgumentError('Invalid weather opacity');
    }
    final command = _weatherOverlayCommands[kind];
    if (command != null) {
      await showWeatherOverlay({...command, 'opacity': opacity});
    }
  }

  bool _uasDatasetSentToRenderer = false;
  // Clearing the local cache hides but does not destroy the Cesium source.
  // Force the next import to replace that potentially old source.
  bool _uasReplaceAfterCacheClear = false;
  OsintDataset<Map<String, dynamic>>? _uasDisplayedDataset;
  bool _uasRequestedVisible = false;
  bool _ready = false;
  AppLanguage? _language;

  void setLanguage(AppLanguage language) {
    if (_disposed || _language == language) return;
    _language = language;
    if (_ready) unawaited(_sendLanguage());
  }

  Future<void> _sendLanguage() async {
    final language = _language;
    if (language == null || !_ready || _disposed) return;
    try {
      await _send({'type': 'set-language', 'language': language.code});
    } catch (_) {
      // A replaced renderer session receives the setting at its next ready.
    }
  }

  bool _groundViewActive = false, _groundViewPending = false;
  bool _simulationActive = false,
      _simulationPending = false,
      _navigationFocused = false;
  String? _simulationMessage;
  bool get simulationActive => _simulationActive;
  bool get simulationPending => _simulationPending;
  bool get navigationFocused => _navigationFocused;
  String? get simulationMessage => _simulationMessage;
  double? _simulationCameraTiltDegrees;
  double? get simulationCameraTiltDegrees => _simulationCameraTiltDegrees;
  double? _simulationCameraFovDegrees;
  double? get simulationCameraFovDegrees => _simulationCameraFovDegrees;
  SimulationGraphicsProfile? _simulationGraphicsProfile;
  SimulationGraphicsProfile? get simulationGraphicsProfile =>
      _simulationGraphicsProfile;
  SimulationHudStyle? _simulationHudStyle;
  SimulationHudStyle? get simulationHudStyle => _simulationHudStyle;
  SimulationSettings get simulationSettings =>
      _preferences.simulation.withCameraTilt(
        _preferences.simulation.cameraTiltDegrees,
        signalHud: _preferences.signalHud,
        failsafe: _preferences.failsafe,
      );

  Future<void> setSimulationSettings(SimulationSettings value) async {
    _checkPreferencesEditable();
    value.validate();
    await _savePreferences(
      _preferences.copyWith(
        simulation: value,
        signalHud: value.signalHud,
        failsafe: value.failsafe,
      ),
    );
  }

  FailsafeSettings get simulationFailsafe => _preferences.failsafe;
  Future<void> setSimulationFailsafe(FailsafeSettings value) async {
    value.validate();
    await _savePreferences(_preferences.copyWith(failsafe: value));
  }

  SignalHudSettings get simulationSignalHud => _preferences.signalHud;
  Future<void> setSimulationSignalHud(SignalHudSettings value) async {
    value.validate();
    await _savePreferences(_preferences.copyWith(signalHud: value));
  }

  bool? _simulationShowCoordinates;
  bool? get simulationShowCoordinates => _simulationShowCoordinates;
  bool? _simulationShowBatteryVoltage, _simulationShowBatteryCellVoltage;
  bool? get simulationShowBatteryVoltage => _simulationShowBatteryVoltage;
  bool? get simulationShowBatteryCellVoltage =>
      _simulationShowBatteryCellVoltage;
  double? _simulationLowBatteryCellVoltage,
      _simulationCriticalBatteryCellVoltage;
  double? get simulationLowBatteryCellVoltage =>
      _simulationLowBatteryCellVoltage;
  double? get simulationCriticalBatteryCellVoltage =>
      _simulationCriticalBatteryCellVoltage;
  ControllerSettings? _simulationController;
  ControllerSettings? get simulationController => _simulationController;
  bool get navigationActive => _simulationActive || _groundViewActive;

  Future<void> enterSimulation(
    SimulationSettings settings, {
    double? latitude,
    double? longitude,
  }) async {
    if (!_ready || !_terrainAvailable || _simulationPending) {
      throw StateError('Detailed terrain is required');
    }
    settings.validate();
    if ((latitude == null) != (longitude == null) ||
        latitude != null && (!latitude.isFinite || latitude.abs() >= 89.9) ||
        longitude != null && (!longitude.isFinite || longitude.abs() > 180)) {
      throw ArgumentError('Invalid simulation spawn position');
    }
    await _bridge.send({
      'type': 'enter-simulation',
      ...settings.toCommand(),
      'latitude': ?latitude,
      'longitude': ?longitude,
    }, timeout: _bridge.options.terrainTimeout);
  }

  /// Clean recording view: hides only the simulation UI (not required map credits).
  /// The controller still receives input and telemetry while capture is enabled.
  Future<void> setCaptureMode(bool enabled) async {
    if (enabled && (!_ready || !_simulationActive)) {
      throw StateError('An active simulation is required for capture mode');
    }
    if (!_ready) return;
    await _bridge.send({'type': 'set-capture-mode', 'enabled': enabled});
  }

  /// Runs a saved route only inside Cesium's virtual simulator. No commands
  /// are ever forwarded to a physical aircraft or controller.
  Future<void> startRoutePlayback(
    FlightRoute route,
    SimulationSettings settings,
  ) async {
    if (!_ready || !_terrainAvailable || _simulationPending) {
      throw StateError('Detailed terrain is required for route playback');
    }
    final request = RoutePlaybackRequest(route, settings);
    await _bridge.send(
      request.command,
      timeout: _bridge.options.terrainTimeout,
    );
  }

  // Temporary developer-only state. Never write benchmark overrides to user preferences.
  bool _benchmarkActive = false;
  bool get benchmarkActive => _benchmarkActive;
  bool? _benchmarkExtrasOverride;
  bool? _benchmarkModelCollisionsOverride;
  bool get _effectiveSchematicTunnel3dEnabled =>
      _benchmarkExtrasOverride ?? schematicTunnel3dEnabled;

  Map<String, Object?> get benchmarkMapSettings => {
    'mapStyle': mapStyle.name,
    'tunnelRoutes': tunnelRoutesVisible,
    'schematicTunnels': _effectiveSchematicTunnel3dEnabled,
    'obstacleWms': obstacles.wmsVisible,
    'obstacleVectors': obstacles.vectorsVisible,
    'obstacleModels': obstacles.modelsVisible,
    'hazardAreas': obstacles.hazardsVisible,
    'obstacleCategories':
        (obstacles.categories.map((c) => c.name).toList()..sort()).join(','),
    'obstacleBufferMeters': obstacles.bufferMeters,
    'obstacleWmsOpacity': obstacles.wmsOpacity,
    'structuresOpacity': structuresOpacity,
    'buildingAppearance': buildingAppearance.name,
    'preferredBuildings': buildings3dVisible,
    'preferredStructures': structures3dVisible,
    'preferredVegetation': vegetation3dVisible,
    'tunnelOpacity': tunnelRoutesOpacity,
    'modelCollisions': sceneModelCollisionsEnabled,
    'roads': roadsVisible,
    'labels': labelsVisible,
    'uasZones': uasZonesVisible,
    'savedSpots': savedSpotsVisible,
    'weatherOverlay': weatherOverlayVisible,
    'datedImagery': datedImageryVisible,
    'outdoorLayers': {
      for (final layer in OutdoorLayer.values)
        layer.name: outdoorPreference(layer).toJson(),
    },
    'navigationBuildings': navigationBuildings.name,
    'navigationVegetation': navigationVegetation.name,
  };

  Future<void> setBenchmarkExtras(
    bool enabled, {
    bool? obstaclesEnabled,
    bool? obstacleModelsEnabled,
    bool? modelCollisionsEnabled,
  }) async {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    if (tunnelModelReady || _tunnelModelPending) {
      throw StateError('Remove custom tunnel before standardizing layers');
    }
    _benchmarkExtrasOverride = enabled;
    await _request({..._tunnelCommand, 'routesVisible': false});
    await obstacles.setBenchmarkExtras(
      obstaclesEnabled ?? enabled,
      modelsEnabled: obstacleModelsEnabled,
    );
    if (_benchmarkModelCollisionsOverride != modelCollisionsEnabled) {
      _benchmarkModelCollisionsOverride = modelCollisionsEnabled;
      await _request(_sceneCommand());
    }
  }

  Future<Map<String, dynamic>> benchmarkRotationPose(
    double heading,
    double pitch,
  ) {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    return _request({
      'type': 'benchmark-rotation-pose',
      'heading': heading,
      'pitch': pitch,
    });
  }

  void beginBenchmark({bool offline = false}) {
    if (!developerMenusEnabled ||
        !_ready ||
        (!offline && !_terrainAvailable) ||
        navigationActive ||
        simulationPending ||
        groundViewPending ||
        recording.running ||
        recording.busy ||
        _benchmarkActive) {
      throw StateError(
        'Benchmark requires an idle, ready globe and developer mode',
      );
    }
    _benchmarkActive = true;
    notifyListeners();
  }

  Future<Map<String, dynamic>> runFixedReferenceBenchmark() {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    return _request({
      'type': 'benchmark-fixed-reference',
    }, timeout: const Duration(seconds: 125));
  }

  Future<void> cancelFixedReferenceBenchmark() async {
    if (_ready && !_disposed) {
      await _request({'type': 'benchmark-fixed-cancel'});
    }
  }

  Future<Map<String, dynamic>> prepareBenchmark(
    FlightRoute route,
    SimulationSettings settings, {
    required int limitSeconds,
    bool acroPhysics = false,
  }) {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    return _request({
      ...RoutePlaybackRequest(route, settings).command,
      'type': 'benchmark-prepare',
      'benchmarkLimitSeconds': limitSeconds,
      if (acroPhysics) 'activeAcroBenchmark': true,
    }, timeout: _bridge.options.terrainTimeout);
  }

  Future<void> setBenchmarkRfHints(List<Map<String, dynamic>> hints) async {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    await _request({'type': 'benchmark-rf-package', 'hints': hints});
  }

  Future<void> setBenchmarkCooldown(bool enabled) async {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    await _request({'type': 'benchmark-cooldown', 'enabled': enabled});
  }

  Future<void> setBenchmarkLayers(
    Map<String, bool> layers, {
    Map<String, Object>? structureTuning,
    bool adaptive = false,
    bool preserveStructures = false,
    String? mobileBuildingCacheMode,
  }) async {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    await _request({
      'type': 'benchmark-layers',
      'layers': layers,
      if (adaptive) 'adaptive': true,
      if (preserveStructures) 'preserveStructures': true,
      'structureTuning': ?structureTuning,
      'mobileBuildingCacheMode': ?mobileBuildingCacheMode,
    });
  }

  Future<void> startBenchmarkPlayback(
    FlightRoute route,
    SimulationSettings settings, {
    bool activePhysics = false,
    bool acroPhysics = false,
    String physicsScenario = 'maneuvers',
    int? rfDistance,
    bool rfFailsafe = false,
    bool rfRescue = false,
    bool thermalAdaptive = false,
  }) async {
    if (!_benchmarkActive || !developerMenusEnabled) {
      throw StateError('Benchmark inactive');
    }
    await _request(
      {
        ...RoutePlaybackRequest(route, settings).command,
        'benchmark': true,
        if (activePhysics) 'activePhysics': true,
        if (activePhysics && thermalAdaptive) 'benchmarkThermalAdaptive': true,
        if (activePhysics && acroPhysics)
          'physicsInputScript': 'acro-targeted-v2',
        if (activePhysics && acroPhysics) 'physicsScenario': physicsScenario,
        if (activePhysics && acroPhysics && rfDistance != null)
          'benchmarkRfDistance': rfDistance,
        if (activePhysics && acroPhysics && rfFailsafe)
          'benchmarkRfFailsafe': true,
        if (activePhysics && acroPhysics && rfRescue) 'benchmarkRfRescue': true,
        if (activePhysics && acroPhysics)
          'benchmarkAntennaHeight': liveRadio.settings.signal.antennaHeight,
        if (activePhysics && acroPhysics && rfDistance != null)
          'benchmarkRfProfiles': liveRadio.settings.rfProfiles.toJson(),
        if (activePhysics && acroPhysics && rfDistance != null)
          'benchmarkSignalGeometry': {
            'frequencyMhz': liveRadio.settings.signal.frequencyMhz,
            'clearanceFraction': liveRadio.settings.signal.clearanceFraction,
          },
      },
      timeout:
          rfDistance != null ||
              const [
                'speed-course',
                'speed-slow-course',
                'speed-probe-control',
                'speed-terrain-course',
                'native-slow-contact',
                'native-fast-contact',
                'native-structure-slow-contact',
                'native-structure-fast-contact',
                'native-roof-contact',
                'native-deck-contact',
                'bridge-pier-contact',
              ].contains(physicsScenario)
          ? const Duration(seconds: 120)
          : _bridge.options.terrainTimeout,
    );
  }

  Future<void> endBenchmark({bool offline = false}) async {
    try {
      if (!offline && _ready && !_disposed) {
        try {
          await exitSimulation();
        } finally {
          await _request({'type': 'benchmark-clear'});
        }
      }
    } finally {
      try {
        if (_benchmarkExtrasOverride != null) {
          _benchmarkExtrasOverride = null;
          try {
            if (_ready && !_disposed) await _request(_tunnelCommand);
          } finally {
            try {
              await obstacles.setBenchmarkExtras(null);
            } finally {
              if (_benchmarkModelCollisionsOverride != null) {
                _benchmarkModelCollisionsOverride = null;
                if (_ready && !_disposed) await _request(_sceneCommand());
              }
            }
          }
        }
      } finally {
        _benchmarkActive = false;
        _simulationSceneTime = _preferences.simulation.sceneTime;
        if (!_disposed) notifyListeners();
      }
    }
  }

  String _playbackPhase = 'idle';
  String get playbackPhase => _playbackPhase;
  double get playbackProgress => _playbackProgress;
  double _playbackProgress = 0;
  String? _playbackMessage;
  String? get playbackMessage => _playbackMessage;

  Future<void> controlRoutePlayback(String action, {double? speed}) async {
    if (!{'pause', 'resume', 'restart', 'stop', 'speed'}.contains(action)) {
      throw ArgumentError.value(action, 'action');
    }
    if (action == 'speed' && !{.25, .5, 1.0, 2.0, 4.0}.contains(speed)) {
      throw ArgumentError.value(speed, 'speed');
    }
    await _send({
      'type': 'route-playback-control',
      'action': action,
      'speed': ?speed,
    });
  }

  Future<void> exitSimulation() => _send({'type': 'exit-simulation'});
  Future<void> exitNavigation() async {
    if (_groundViewActive || _groundViewPending) await exitGroundView();
    if (_simulationActive || _simulationPending) await exitSimulation();
  }

  Future<void> sendNavigationInput(Map<String, dynamic> frame) async {
    if (!_ready || !navigationActive || !_navigationFocused) return;
    await _send({...frame, 'type': 'navigation-input'});
  }

  String? _groundViewMessage;
  Map<String, dynamic>? _routeEditorState;
  Map<String, dynamic>? _visibleRoutesState;
  int _visibleRoutesRevision = 0;
  String? _routePreviewError;
  String? get routePreviewError => _routePreviewError;
  int _routeEditorRevision = 0;
  final _routeActions = StreamController<RouteMapAction>.broadcast(sync: true);
  Stream<RouteMapAction> get routeActions => _routeActions.stream;
  bool get groundViewActive => _groundViewActive;
  bool get groundViewPending => _groundViewPending;
  String? get groundViewMessage => _groundViewMessage;

  Future<void> enterGroundView({
    required double latitude,
    required double longitude,
  }) async {
    if (!_ready || !_terrainAvailable || _groundViewPending) {
      throw StateError('Detailed terrain is required');
    }
    if (!latitude.isFinite ||
        !longitude.isFinite ||
        latitude.abs() >= 89.9 ||
        longitude.abs() > 180) {
      throw ArgumentError('Invalid ground-view position');
    }
    await _bridge.send({
      'type': 'enter-ground-view',
      'latitude': latitude,
      'longitude': longitude,
    }, timeout: _bridge.options.terrainTimeout);
  }

  Future<void> exitGroundView() => _send({'type': 'exit-ground-view'});

  Future<void> setRouteEditor({
    required String editorId,
    required List<RouteMapPoint> points,
    int? selectedId,
    int? moveId,
    bool interactive = true,
    SceneTime sceneTime = const SceneTime(),
  }) async {
    sceneTime.validate();
    final ids = points.map((p) => p.id).toSet();
    if (editorId.isEmpty ||
        editorId.length > 120 ||
        points.length > 1000 ||
        ids.length != points.length ||
        points.any(
          (p) =>
              p.id <= 0 ||
              !p.position.latitude.isFinite ||
              !p.position.longitude.isFinite ||
              p.position.latitude.abs() > 90 ||
              p.position.longitude.abs() > 180,
        ) ||
        (selectedId != null && !ids.contains(selectedId)) ||
        (moveId != null && !ids.contains(moveId))) {
      throw ArgumentError('Invalid route map state');
    }
    final state = _routeEditorState = {
      'type': 'set-route-editor',
      'editorId': editorId,
      'revision': ++_routeEditorRevision,
      'enabled': true,
      'interactive': interactive,
      'sceneTime': sceneTime.toJson(),
      'selectedId': selectedId,
      'moveId': moveId,
      'waypoints': points.map((p) => p.toJson()).toList(),
    };
    if (_ready) {
      await _bridge.send(state, timeout: _bridge.options.terrainTimeout);
    }
  }

  Future<void> frameRoute() async {
    await _bridge.send({
      'type': 'frame-route',
    }, timeout: _bridge.options.terrainTimeout);
  }

  Future<void> setVisibleRoutes(List<VisibleMapRoute> routes) async {
    if (routes.length > 20 ||
        routes.map((r) => r.id).toSet().length != routes.length ||
        routes.any(
          (route) =>
              route.id <= 0 ||
              route.name.length > 120 ||
              route.points.length > 1000 ||
              route.points.map((p) => p.id).toSet().length !=
                  route.points.length ||
              route.points.any(
                (point) =>
                    point.id <= 0 ||
                    !point.position.latitude.isFinite ||
                    !point.position.longitude.isFinite ||
                    point.position.latitude.abs() > 90 ||
                    point.position.longitude.abs() > 180,
              ),
        )) {
      throw ArgumentError('Invalid visible routes');
    }
    final state = _visibleRoutesState = {
      'type': 'set-visible-routes',
      'revision': ++_visibleRoutesRevision,
      'routes': routes.map((route) => route.toJson()).toList(),
    };
    _routePreviewError = null;
    if (_ready) {
      await _bridge.send(state, timeout: _bridge.options.terrainTimeout);
    }
    if (!_disposed) notifyListeners();
  }

  Future<void> frameVisibleRoute(int id) async {
    if (id <= 0) throw ArgumentError('Invalid route ID');
    await _bridge.send({
      'type': 'frame-visible-routes',
      'routeId': id,
    }, timeout: _bridge.options.terrainTimeout);
  }

  void _handleRouteAction(Map<String, dynamic> data) {
    final state = _routeEditorState;
    if (state == null ||
        state['interactive'] != true ||
        data['editorId'] != state['editorId'] ||
        data['revision'] != state['revision']) {
      return;
    }
    final kind = RouteMapActionKind.values
        .where((kind) => kind.name == data['action'])
        .firstOrNull;
    if (kind == null) return;
    final id = data['id'];
    if (kind != RouteMapActionKind.add &&
        (id is! int ||
            !(state['waypoints'] as List).any((p) => p['id'] == id))) {
      return;
    }
    Wgs84Coordinate? position;
    if (kind == RouteMapActionKind.add || kind == RouteMapActionKind.move) {
      final lat = data['latitude'], lon = data['longitude'];
      if (lat is! num ||
          lon is! num ||
          !lat.isFinite ||
          !lon.isFinite ||
          lat.abs() > 90 ||
          lon.abs() > 180) {
        return;
      }
      position = Wgs84Coordinate(
        latitude: lat.toDouble(),
        longitude: lon.toDouble(),
      );
    }
    _routeActions.add(
      RouteMapAction(kind, id: id is int ? id : null, position: position),
    );
  }

  bool _terrainAvailable = false;
  GlobeTerrainState _terrainState = GlobeTerrainState.loading;
  String? _terrainReason;
  bool _terrainResourceWarning = false;
  bool _terrainRetrying = false;
  int _terrainEpoch = 0;
  int _terrainRetryOperation = 0;
  GlobeMapStyle _mapStyle = GlobeMapStyle.satellite;
  GlobePoint? _selectedPoint;
  String? _error;
  bool _uasZonesVisible = false;
  bool _uasZonesLoading = false;
  String? _uasZonesError;
  UasZoneDetails? _selectedUasZone;
  List<UasZoneDetails> _selectedUasZones = const [];
  int _selectedUasZoneIndex = 0;
  int _uasSelectionOperation = 0;
  String? _uasSelectionError;
  UasDatasetAssessment? _uasDatasetAssessment;
  OsintDataset<Map<String, dynamic>>? _uasRejectedDataset;
  double _uasZonesFillOpacity = 0.20;
  DateTime? _uasZonesDownloadedAt;
  int? _uasZonesFeatureCount;
  UasRenderMetrics? _uasRenderMetrics;
  GlobeTransferMetrics? _uasLastTransferMetrics;
  Duration? _uasAssessmentTime;
  UasBridgeDecodeMetrics? _uasBridgeDecodeMetrics;
  UasRenderMetrics? get uasRenderMetrics => _uasRenderMetrics;
  Duration? get uasAssessmentTime => _uasAssessmentTime;
  UasBridgeDecodeMetrics? get uasBridgeDecodeMetrics => _uasBridgeDecodeMetrics;
  List<SpotMapMarker> _spotMarkers = const [];
  int? _selectedSpotId;
  int _spotMarkerRevision = 0;
  bool _savedSpotsVisible = true;
  List<GlobeOverlay> _overlayOrder = const [
    GlobeOverlay.uasZones,
    GlobeOverlay.savedSpots,
  ];
  UserPreferencesRepository? _preferencesRepository;
  SceneryCatalogController? _sceneryCatalog;
  SceneryAlignmentSession? _sceneryAlignment;
  Future<PreparedSceneryCollision> generateSceneryCollider(
    SceneryManifest expected,
    String assetId,
  ) async {
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before preparing collision geometry');
    }
    final current = (await sceneryDefinitions())
        .where((m) => m.id == expected.id)
        .firstOrNull;
    if (current == null ||
        jsonEncode(current.toJson()) != jsonEncode(expected.toJson())) {
      throw StateError('Scenery changed');
    }
    final asset = current.assets.firstWhere(
      (a) => a.id == assetId && a.role == 'visual' && a.format == 'glb',
    );
    final Uint8List? bytes;
    if (asset.provider == 'managed') {
      bytes = await _sceneryCatalog!.readManagedModel(asset.uri);
    } else if (asset.provider == 'bundled') {
      bytes = (await rootBundle.load('web/assets/scenery/${asset.uri}')).buffer
          .asUint8List();
    } else {
      throw StateError(
        'This visual provider cannot generate a static collider',
      );
    }
    if (bytes == null) {
      throw StateError('Local model is unavailable; reimport it');
    }
    final mesh = await generateSceneryCollision(bytes);
    if (navigationActive || !_ready || _disposed) {
      throw StateError(
        'Navigation or renderer changed while preparing geometry',
      );
    }
    return mesh;
  }

  Future<void> saveSceneryReplacement(
    SceneryManifest expected,
    Object? replacement,
  ) async {
    if (navigationActive || !_ready || _disposed || _sceneryCatalog == null) {
      throw StateError('Stop navigation before changing replacement regions');
    }
    await _sceneryCatalog!.saveReplacement(expected, replacement);
  }

  Future<void> saveSceneryCollision(
    SceneryManifest expected,
    SceneryManifest draft,
    List<PreparedSceneryCollision> pending,
  ) async {
    if (navigationActive || !_ready || _disposed || _sceneryCatalog == null) {
      throw StateError('Stop navigation before changing collision geometry');
    }
    final doc = draft.toJson();
    for (final asset in (doc['assets'] as List).cast<Map<String, dynamic>>()) {
      if (asset['role'] == 'collision' &&
          asset['provider'] == 'bundled' &&
          asset['model'] == null) {
        final data = await rootBundle.load(
          'web/assets/scenery/${asset['uri']}',
        );
        asset['model'] = await compute(
          validateSceneryCollision,
          data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
        );
      }
    }
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Navigation changed while preparing geometry');
    }
    await _sceneryCatalog!.saveCollision(
      expected,
      SceneryManifest.fromJson(doc),
      pending,
    );
  }

  Future<void> previewSceneryCollision(String id, bool enabled) async {
    if (navigationActive) {
      throw StateError(
        'Stop navigation before changing collision visualization',
      );
    }
    await _request({
      'type': 'set-scenery-collision-debug',
      'id': id,
      'enabled': enabled,
    });
  }

  Future<void> alignScenery({String? id, required bool german}) async {
    final catalog = _sceneryCatalog;
    if (catalog == null) throw StateError('Scenery storage unavailable');
    _sceneryAlignment ??= SceneryAlignmentSession(
      catalog: catalog,
      send: _request,
      canSend: () => _ready && !_disposed && !navigationActive,
    );
    await _sceneryAlignment!.begin(id: id, german: german);
  }

  Future<Uint8List?> readManagedScenery(String key) async =>
      _sceneryCatalog?.readManagedModel(key);
  Future<void> importSceneryModel(
    SceneryManifest manifest,
    PreparedSceneryModel model,
  ) async {
    final catalog = _sceneryCatalog;
    if (catalog == null) throw StateError('Scenery database unavailable');
    if (navigationActive) {
      throw StateError('Stop the flight before importing scenery');
    }
    await catalog.importModel(manifest, model);
  }

  UserPreferences _preferences = const UserPreferences();
  Future<void>? _preferencesLoad;
  Future<void>? _preferencesWrites;
  bool _preferencesLoading = false;
  bool _preferencesLoaded = false;
  String? _preferencesError;
  int _preferencesWriteRevision = 0;

  bool get savedSpotsVisible => _savedSpotsVisible;
  List<GlobeOverlay> get overlayOrder => _overlayOrder;
  bool get preferencesLoading => _preferencesLoading;
  bool get preferencesLoadFailed =>
      _preferencesRepository != null &&
      !_preferencesLoaded &&
      !_preferencesLoading;
  bool get canEditPreferences =>
      !_preferencesLoading &&
      (_preferencesRepository == null || _preferencesLoaded);
  String? get preferencesError => _preferencesError;

  /// Finish local I/O before the owner closes its database.
  Future<void> get preferencesSettled async {
    if (_preferencesLoading) await _preferencesLoad;
    await _preferencesWrites;
    if (_disposed) {
      await _sceneryCatalog?.storageSettled;
    } else {
      await _sceneryCatalog?.settled;
    }
  }

  Future<void> initializePreferences(UserPreferencesRepository repository) {
    if (_preferencesRepository != null) {
      return _preferencesLoad ?? Future.value();
    }
    _preferencesRepository = repository;
    if (repository is DriftUserPreferencesRepository) {
      _sceneryCatalog = SceneryCatalogController(
        repository: SceneryRepository(repository.database),
        send: _request,
        loadBundled: () async {
          final result = await _request({'type': 'scenery-catalog'});
          if (result['catalog'] is! Map<String, dynamic>) {
            throw const FormatException('Scenery catalog unavailable');
          }
          return jsonEncode(result['catalog']);
        },
        canSend: () => _ready && !_disposed && !navigationActive,
      );
    }
    return retryLoadingPreferences();
  }

  Future<void> retryLoadingPreferences() {
    if (_preferencesLoading || _disposed) {
      return _preferencesLoad ?? Future.value();
    }
    return _preferencesLoad = _loadPreferences(reset: false);
  }

  Future<void> resetPreferences() {
    if (_preferencesLoading || _disposed) {
      return _preferencesLoad ?? Future.value();
    }
    return _preferencesLoad = _loadPreferences(reset: true);
  }

  Future<void> _loadPreferences({required bool reset}) async {
    final repository = _preferencesRepository;
    if (repository == null) return;
    _preferencesLoading = true;
    _preferencesError = null;
    notifyListeners();
    try {
      if (reset) await repository.resetPreferences();
      final preferences = await repository.getPreferences();
      if (_disposed) return;
      UserPreferences.validateOverlayOrder(preferences.overlayOrder);
      final roadsWereVisible = situationalVisible('roads');
      _preferences = preferences.copyWith();
      for (final layer in OutdoorLayer.values) {
        final config = outdoorPreference(layer);
        final wasVisible = _situationalCommands.containsKey(layer.rendererId);
        if (config.visible) {
          _situationalCommands[layer.rendererId] = {
            'type': 'set-situational-overlay',
            'id': layer.rendererId,
            'visible': true,
            'opacity': config.opacity,
          };
        } else {
          _situationalCommands.remove(layer.rendererId);
          if (_ready && wasVisible) {
            await _send({
              'type': 'set-situational-overlay',
              'id': layer.rendererId,
              'visible': false,
              'opacity': config.opacity,
            });
          }
        }
      }
      await avalanche.restore(
        preferences.avalancheVisible,
        preferences.avalancheOpacity,
      );
      if (preferences.roadsVisible) {
        _situationalCommands['roads'] = {
          'type': 'set-situational-overlay',
          'id': 'roads',
          'visible': true,
          'opacity': preferences.roadsOpacity,
        };
      } else {
        _situationalCommands.remove('roads');
        if (_ready && roadsWereVisible) {
          await _send({
            'type': 'set-situational-overlay',
            'id': 'roads',
            'visible': false,
            'opacity': preferences.roadsOpacity,
          });
        }
      }
      _requestedMapStyle = preferences.mapStyle;
      _requestedUasOpacity = preferences.uasZonesFillOpacity;
      _uasRequestedVisible = preferences.uasZonesVisible;
      _savedSpotsVisible = preferences.savedSpotsVisible;
      _overlayOrder = _preferences.overlayOrder;
      _preferencesLoaded = true;
      if (_ready) {
        await _restoreRendererState(_connectionGeneration, forceSettings: true);
      }
    } catch (error) {
      if (!_disposed) {
        _preferencesError = 'Unable to load map preferences: $error';
      }
    } finally {
      _preferencesLoading = false;
      if (!_disposed) notifyListeners();
    }
  }

  void _checkPreferencesEditable() {
    if (!canEditPreferences) {
      throw StateError('Map preferences are not available');
    }
  }

  Future<void> _savePreferences(UserPreferences preferences) {
    if (_disposed) return Future.value();
    _preferences = preferences.copyWith();
    final repository = _preferencesRepository;
    if (repository == null || !_preferencesLoaded) return Future.value();
    final snapshot = _preferences;
    final revision = ++_preferencesWriteRevision;
    // A slow earlier write must never overwrite a later UI choice.
    return _preferencesWrites = (_preferencesWrites ?? Future<void>.value())
        .then((_) async {
          try {
            await repository.savePreferences(snapshot);
            if (!_disposed && revision == _preferencesWriteRevision) {
              _preferencesError = null;
            }
          } catch (error) {
            if (!_disposed && revision == _preferencesWriteRevision) {
              _preferencesError = 'Map changes are not saved: $error';
            }
          }
          if (revision == _preferencesWriteRevision) _preferencesWrites = null;
          if (!_disposed) notifyListeners();
        });
  }

  Future<void> retrySavingPreferences() => _savePreferences(_preferences);

  Future<void> setSavedSpotsVisible(bool visible) async {
    _checkPreferencesEditable();
    await _send({'type': 'set-spots-visible', 'visible': visible});
    if (_disposed) return;
    _savedSpotsVisible = visible;
    if (!visible) _selectedSpotId = null;
    notifyListeners();
    await _savePreferences(_preferences.copyWith(savedSpotsVisible: visible));
  }

  Future<void> setOverlayOrder(List<GlobeOverlay> order) async {
    _checkPreferencesEditable();
    UserPreferences.validateOverlayOrder(order);
    final snapshot = List<GlobeOverlay>.unmodifiable(order);
    await _send({
      'type': 'set-overlay-order',
      'order': snapshot.map((item) => item.name).toList(),
    });
    if (_disposed) return;
    _overlayOrder = snapshot;
    notifyListeners();
    await _savePreferences(_preferences.copyWith(overlayOrder: snapshot));
  }

  bool get uasZonesVisible => _uasZonesVisible;
  bool get uasRequestedVisible => _uasRequestedVisible;
  bool get canClearUasCache {
    final provider = _uasProvider;
    return provider is CachedOsintProvider<Map<String, dynamic>> &&
        !provider.isClearing &&
        !_uasZonesLoading &&
        uasProviderStatus.update != OsintUpdateState.loading;
  }

  OsintProviderState<Map<String, dynamic>> get uasDisplayedStatus =>
      OsintProviderState(
        update: uasProviderStatus.update,
        freshness: uasDataFreshness,
        checkedAtUtc: uasProviderStatus.checkedAtUtc,
        dataset: _uasDisplayedDataset,
        error:
            uasProviderStatus.error ??
            (_uasZonesError == null
                ? null
                : OsintProviderException(
                    providerId: _uasProvider.id,
                    kind: OsintFailureKind.unknown,
                    message: _uasZonesError!,
                  )),
        servedFromCache: uasProviderStatus.servedFromCache,
        cacheError: uasProviderStatus.cacheError,
      );
  bool get uasZonesLoading => _uasZonesLoading;
  String? get uasZonesError => _uasZonesError;
  bool get isReady => _ready;
  bool get terrainAvailable => _terrainAvailable;

  /// Invalidates calculations when terrain or renderer state changes.
  int _sceneryRfRevision = 0;
  int get sceneryRfRevision => _sceneryRfRevision;
  (int, int) get terrainRevision => (_connectionGeneration, _terrainEpoch);
  OsintSource get uasSource =>
      _uasDisplayedDataset?.source ?? _uasProvider.source;
  OsintDataset<Map<String, dynamic>>? get uasDisplayedDataset =>
      _uasDisplayedDataset;
  GeoJsonDownloadMetrics? get uasNetworkMetrics =>
      _uasProvider is GeoJsonOsintProvider
      ? _uasProvider.lastDownloadMetrics
      : null;

  /// Last completed UAS import (other globe commands cannot overwrite it).
  GlobeTransferMetrics? get uasTransferMetrics => _uasLastTransferMetrics;
  OsintProviderState<Map<String, dynamic>> get uasProviderStatus =>
      _uasProvider.status;
  OsintFreshness get uasDataFreshness =>
      _uasDisplayedDataset?.freshnessAt(_uasProvider.status.checkedAtUtc) ??
      OsintFreshness.notLoaded;
  GlobeTerrainState get terrainState => _terrainState;
  String? get terrainReason => _terrainReason;
  bool get terrainResourceWarning => _terrainResourceWarning;
  bool get terrainRetrying => _terrainRetrying;
  bool get canRetryTerrain =>
      _ready &&
      !_terrainRetrying &&
      _terrainState != GlobeTerrainState.loading &&
      (_terrainState != GlobeTerrainState.ready || _terrainResourceWarning) &&
      _terrainReason != 'diagnosticOffline';
  GlobeMapStyle get mapStyle => _mapStyle;

  /// The active raw map point. Saved spots and UAS zones are separate,
  /// mutually exclusive selections and clear this value when selected.
  GlobePoint? get selectedPoint => _selectedPoint;
  String? get error => _error;
  UasZoneDetails? get selectedUasZone => _selectedUasZone;
  List<UasZoneDetails> get selectedUasZones => _selectedUasZones;
  int get selectedUasZoneIndex => _selectedUasZoneIndex;
  String? get uasSelectionError => _uasSelectionError;
  UasDatasetAssessment? get uasDatasetAssessment => _uasDatasetAssessment;
  double get uasZonesFillOpacity => _uasZonesFillOpacity;
  DateTime? get uasZonesDownloadedAt => _uasZonesDownloadedAt;
  int? get uasZonesFeatureCount => _uasZonesFeatureCount;
  int? get selectedSpotId => _selectedSpotId;

  void clearSelectedSpot() {
    if (_selectedSpotId == null) return;
    _selectedSpotId = null;
    notifyListeners();
  }

  Future<void> setSpotMarkers(List<SpotMapMarker> markers) async {
    final ids = <int>{};

    if (markers.length > 10000) {
      throw ArgumentError('Too many spot markers');
    }

    for (final marker in markers) {
      if (marker.id <= 0 ||
          !ids.add(marker.id) ||
          marker.name.trim().isEmpty ||
          !marker.latitude.isFinite ||
          !marker.longitude.isFinite ||
          marker.latitude < -90 ||
          marker.latitude > 90 ||
          marker.longitude < -180 ||
          marker.longitude > 180) {
        throw ArgumentError('Invalid spot marker');
      }
    }

    _spotMarkers = List.unmodifiable(markers);

    if (_selectedSpotId != null &&
        !_spotMarkers.any((spot) => spot.id == _selectedSpotId)) {
      clearSelectedSpot();
    }

    if (_ready) {
      await _pushSpotMarkers();
    }
  }

  Future<void> _pushSpotMarkers() {
    return _send({
      'type': 'set-spot-markers',
      'revision': ++_spotMarkerRevision,
      'spots': _spotMarkers.map((spot) => spot.toJson()).toList(),
    });
  }

  void clearSelectedUasZone() {
    if (_selectedUasZone == null) return;

    _resetUasSelection();
    notifyListeners();
  }

  void _resetUasSelection() {
    _uasSelectionOperation++;
    _selectedUasZone = null;
    _selectedUasZones = const [];
    _selectedUasZoneIndex = 0;
    _uasSelectionError = null;
  }

  void selectUasZone(int index) {
    if (index < 0 || index >= _selectedUasZones.length) return;
    _selectedUasZoneIndex = index;
    _selectedUasZone = _selectedUasZones[index];
    notifyListeners();
  }

  Future<void> _inspectOverlappingZones(
    double latitude,
    double longitude,
  ) async {
    final dataset = _uasDisplayedDataset;
    if (dataset == null) return;
    final operation = _uasSelectionOperation;
    final generation = _connectionGeneration;
    bool current() =>
        !_disposed &&
        operation == _uasSelectionOperation &&
        generation == _connectionGeneration &&
        identical(dataset, _uasDisplayedDataset);
    try {
      final zones = await UasAirspaceChecker.zonesAt(
        dataset,
        Wgs84Coordinate(latitude: latitude, longitude: longitude),
      );
      if (!current()) return;
      if (zones.isEmpty) {
        _uasSelectionError =
            'Other overlapping zones could not be verified at this position.';
      } else {
        _selectedUasZones = zones;
        _selectedUasZoneIndex = 0;
        _selectedUasZone = zones.first;
      }
      notifyListeners();
    } catch (_) {
      if (!current()) return;
      _uasSelectionError =
          'Unable to inspect overlapping zones. Select the position again.';
      notifyListeners();
    }
  }

  void attach(GlobeCommandSender sender) {
    _bridge.attach(sender);
    _connectionGeneration++;
    _ready = false;
  }

  void detach() {
    _bridge.detach();
    _resetConnection();
  }

  void rendererLoading() {
    AppLifecycleProbe.rendererLoading();
    _bridge.endSession();
    _resetConnection();
  }

  void suspend() {
    _bridge.cancelPending();
    _resetConnection();
  }

  void _resetConnection() {
    _playbackPhase = 'idle';
    _playbackProgress = 0;
    _playbackMessage = 'Renderer disconnected; replay stopped.';
    _labelsState = labelsVisible ? 'loading' : 'off';
    obstacles.rendererLost();
    _situationalSelection = null;
    _datedImageryStatus = _datedImageryCommand == null ? 'off' : 'loading';
    _datedImageryError = null;
    _situationalStatus.clear();
    for (final id in [
      'heliports',
      'wildfire',
      'wildfire-prevention',
      'drought-warning',
      'drought-index',
      'vegetation-vhi',
      'vegetation-vhi-all',
    ]) {
      if (_situationalCommands.containsKey(id)) {
        _situationalStatus[id] = 'loading';
      }
    }
    _groundViewActive = _groundViewPending = false;
    _simulationActive = _simulationPending = _navigationFocused = false;
    _simulationMessage = null;
    _groundViewMessage = null;
    _connectionGeneration++;
    _uasOperation++;
    _spotFocusSequence++;
    _ready = false;
    _terrainAvailable = false;
    _terrainState = GlobeTerrainState.loading;
    _terrainResourceWarning = false;
    _terrainReason = null;
    _terrainRetrying = false;
    _terrainEpoch++;
    _terrainRetryOperation++;
    _uasDatasetSentToRenderer = false;
    _uasDisplayedDataset = null;
    _uasDatasetAssessment = null;
    _uasRenderMetrics = null;
    _uasBridgeDecodeMetrics = null;
    _uasLastTransferMetrics = null;
    _uasAssessmentTime = null;
    _uasZonesVisible = false;
    _uasZonesLoading = false;
    _error = null;
    _uasZonesError = null;
    _selectedPoint = null;
    _selectedSpotId = null;
    _resetUasSelection();
    recording.rendererLost();
    liveRadio.renderer(false);
    if (!_disposed) notifyListeners();
  }

  Future<({List<double> heights, String samplingMethod})> queryRouteTerrain(
    List<Wgs84Coordinate> positions,
  ) async {
    if (positions.isEmpty ||
        positions.length > 256 ||
        positions.any(
          (p) =>
              !p.latitude.isFinite ||
              !p.longitude.isFinite ||
              p.latitude.abs() > 90 ||
              p.longitude.abs() > 180,
        )) {
      throw ArgumentError('Invalid terrain sample batch');
    }
    if (!_ready || !_terrainAvailable) {
      throw StateError('Detailed terrain unavailable');
    }
    final revision = terrainRevision;
    final result = await _request({
      'type': 'query-route-terrain',
      'positions': [
        for (final p in positions)
          {'latitude': p.latitude, 'longitude': p.longitude},
      ],
    }, timeout: _bridge.options.terrainTimeout);
    if (_disposed ||
        !_ready ||
        !_terrainAvailable ||
        revision != terrainRevision) {
      throw StateError('Terrain changed during profile calculation');
    }
    final heights = result['heights'];
    if (result['heightReference'] != 'wgs84Ellipsoid' ||
        !const [
          'most-detailed',
          'level-12',
        ].contains(result['samplingMethod']) ||
        heights is! List ||
        heights.length != positions.length ||
        heights.any((h) => h is! num || !h.isFinite || h.abs() > 100000)) {
      throw const FormatException('Incomplete terrain profile');
    }
    return (
      heights: List<double>.unmodifiable(
        heights.map((h) => (h as num).toDouble()),
      ),
      samplingMethod: result['samplingMethod'] as String,
    );
  }

  /// Session-only, explicitly imported RF proxies. No automatic network access.
  Future<Map<String, dynamic>> buildingRfStatus() =>
      _request({'type': 'building-rf-status'});

  Future<Map<String, dynamic>> configureBuildingRf(bool enabled) =>
      _request({'type': 'configure-building-rf', 'enabled': enabled});

  Future<Map<String, dynamic>> installBuildingRf(Map<String, dynamic> region) =>
      _request({'type': 'install-building-rf', 'region': region});

  Future<Map<String, dynamic>> clearBuildingRf() =>
      _request({'type': 'clear-building-rf'});

  /// FPC geometry is renderer-resident. No download or physics tick is needed.
  Future<List<SceneryRadioReport>> querySceneryRadio({
    required Wgs84Coordinate pilot,
    required double pilotHeight,
    required double frequencyMhz,
    required double fraction,
    required List<RadioPathResult> paths,
  }) async {
    if (paths.isEmpty ||
        paths.length > 16 ||
        paths.any((p) => p.altitude == null)) {
      throw ArgumentError('Invalid scenery radio batch');
    }
    final revision = terrainRevision;
    final result = await _request({
      'type': 'query-scenery-radio',
      'pilot': {
        'latitude': pilot.latitude,
        'longitude': pilot.longitude,
        'height': pilotHeight,
      },
      'frequencyMhz': frequencyMhz,
      'fraction': fraction,
      'rays': [
        for (final path in paths)
          {
            'latitude': path.target.latitude,
            'longitude': path.target.longitude,
            'height': path.altitude,
          },
      ],
    });
    final reports = result['paths'];
    if (!_ready ||
        _disposed ||
        revision != terrainRevision ||
        reports is! List ||
        reports.length != paths.length) {
      throw const FormatException('Incomplete scenery radio batch');
    }
    return reports.map(SceneryRadioReport.fromJson).toList(growable: false);
  }

  /// Ephemeral analysis: never replayed against a replaced terrain/renderer.
  Future<void> setSignalAnalysis(Map<String, Object?> state) async {
    final rays = state['rays'];
    if (rays is! List || rays.length > 128) {
      throw ArgumentError('Invalid radio paths');
    }
    if (_disposed || !_ready) return;
    await _bridge.send({'type': 'set-signal-analysis', ...state});
  }

  Future<TerrainElevation> queryTerrainElevation({
    required double latitude,
    required double longitude,
  }) async {
    if (!latitude.isFinite ||
        !longitude.isFinite ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180) {
      throw ArgumentError('Invalid terrain coordinates');
    }

    if (!_ready) {
      throw StateError('Globe is not ready');
    }

    if (!_terrainAvailable) {
      throw StateError('Detailed terrain data unavailable');
    }
    final terrainEpoch = _terrainEpoch;

    final result = await _request({
      'type': 'query-terrain-elevation',
      'latitude': latitude,
      'longitude': longitude,
    }, timeout: _bridge.options.terrainTimeout);
    if (_disposed || !_terrainAvailable || terrainEpoch != _terrainEpoch) {
      throw StateError('Terrain changed during the request');
    }
    final height = result['heightMeters'];
    final method = result['samplingMethod'];
    if (result['latitude'] != latitude ||
        result['longitude'] != longitude ||
        result['heightReference'] != VerticalReference.wgs84Ellipsoid.name ||
        height is! num ||
        !height.isFinite ||
        method is! String ||
        method.isEmpty ||
        method.length > 80) {
      throw const FormatException('Invalid terrain elevation response');
    }
    return TerrainElevation(
      latitude: latitude,
      longitude: longitude,
      elevation: ReferencedElevation(
        meters: height.toDouble(),
        reference: VerticalReference.wgs84Ellipsoid,
      ),
      samplingMethod: method,
    );
  }

  Future<Map<String, dynamic>> _request(
    Map<String, dynamic> command, {
    Duration? timeout,
    Future<void>? cancelled,
  }) {
    if (!_ready || _disposed) {
      return Future.error(StateError('Globe is not ready'));
    }
    final result = _bridge.send(
      command,
      timeout: timeout,
      cancelled: cancelled,
    );
    if (const {
      'replace-scenery-catalog',
      'set-scenery-edit',
      'set-scenery-enabled',
      'restore-scenery-edits',
      'restore-scenery-preferences',
      'retry-scenery',
      'configure-building-rf',
      'install-building-rf',
      'clear-building-rf',
    }.contains(command['type'])) {
      return result.then((value) {
        if (!_disposed) {
          _sceneryRfRevision++;
          notifyListeners();
        }
        return value;
      });
    }
    return result;
  }

  Future<void> _send(Map<String, dynamic> command) async {
    await _request(command);
  }

  Future<Map<String, dynamic>> sceneryStatus() async {
    if (_sceneryCatalog != null &&
        !navigationActive &&
        _sceneryAlignment?.active != true) {
      await _sceneryCatalog!.synchronize();
    }
    return _request({'type': 'scenery-status'});
  }

  Future<List<SceneryManifest>> sceneryDefinitions() async =>
      _sceneryCatalog?.definitions() ?? Future.value(<SceneryManifest>[]);

  Future<List<SceneryManifest>> sceneryTemplates() async =>
      _sceneryCatalog?.templates() ?? Future.value(<SceneryManifest>[]);

  Future<Map<String, dynamic>> probeSceneryTileset(
    String url,
    String cachePolicy,
  ) async {
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before checking a provider');
    }
    final response = await _request({
      'type': 'probe-scenery-tileset',
      'url': url,
      'cachePolicy': cachePolicy,
    }, timeout: const Duration(seconds: 60));
    final metadata = response['tileset'];
    if (metadata is! Map<String, dynamic>) {
      throw const FormatException('Tileset validation did not return metadata');
    }
    return metadata;
  }

  Future<Map<String, dynamic>> saveSceneryDefinition(
    SceneryManifest manifest, {
    required bool create,
  }) {
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before changing scenery');
    }
    final catalog = _sceneryCatalog;
    if (catalog == null) throw StateError('Scenery storage unavailable');
    return catalog.save(manifest, create: create);
  }

  Future<void> importSceneryPackage(
    SceneryPackage package,
    bool replace,
  ) async {
    if (navigationActive || !_ready || _disposed || _sceneryCatalog == null) {
      throw StateError('Stop navigation before importing scenery');
    }
    await _sceneryCatalog!.importPackage(package, replace: replace);
  }

  Future<Uint8List> exportSceneryPackage(
    String id,
    bool metadataOnly,
    bool redistributionAllowed,
    int revision,
  ) {
    final catalog = _sceneryCatalog;
    if (catalog == null || navigationActive || _disposed) {
      throw StateError('Scenery storage unavailable');
    }
    return catalog.exportPackage(
      id,
      metadataOnly: metadataOnly,
      redistributionAllowed: redistributionAllowed,
      revision: revision,
    );
  }

  Future<Map<String, dynamic>> removeSceneryDefinition(String id) {
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before changing scenery');
    }
    final catalog = _sceneryCatalog;
    if (catalog == null) throw StateError('Scenery storage unavailable');
    return catalog.remove(id);
  }

  Future<Map<String, dynamic>> beginSceneryBridgeHeightMatch(String id) =>
      _request({'type': 'begin-scenery-bridge-height-match', 'id': id});

  Future<Map<String, dynamic>> cancelSceneryBridgeHeightMatch() =>
      _request({'type': 'cancel-scenery-bridge-height-match'});

  Future<Map<String, dynamic>> setSceneryEnabled(
    String id,
    bool enabled,
  ) async {
    if (_sceneryCatalog != null) {
      if (navigationActive) {
        throw StateError('Stop navigation before changing scenery');
      }
      return _sceneryCatalog!.setEnabled(id, enabled);
    }
    final result = await _request({
      'type': 'set-scenery-enabled',
      'id': id,
      'enabled': enabled,
    });
    final repository = _preferencesRepository;
    if (repository is DriftUserPreferencesRepository) {
      await repository.saveSceneryPreference(id, enabled);
    }
    return result;
  }

  Future<Map<String, dynamic>> setSceneryEdit(
    String id,
    Map<String, dynamic>? edit,
  ) async {
    if (_sceneryCatalog != null) {
      if (navigationActive) {
        throw StateError('Stop navigation before editing scenery');
      }
      return _sceneryCatalog!.setEdit(id, edit);
    }
    final result = await _request({
      'type': 'set-scenery-edit',
      'id': id,
      'edit': edit,
    });
    final repository = _preferencesRepository;
    if (repository is DriftUserPreferencesRepository) {
      Map<String, dynamic>? canonical;
      if (edit != null) {
        final items = (result['sceneries'] as List<dynamic>)
            .whereType<Map<String, dynamic>>();
        final item = items.firstWhere((value) => value['id'] == id);
        canonical = {
          for (final key in [
            'alignment',
            'heightOffsetM',
            'bkgHeightOffsetM',
            'buildingRegions',
            'terrainRegions',
            'replaceBuildings',
            'clipTerrain',
          ])
            key: item[key],
          if (item['terrainBaseOffsetM'] is num)
            'terrainBaseOffsetM': item['terrainBaseOffsetM'],
        };
      }
      await repository.saveSceneryEdit(id, canonical);
    }
    return result;
  }

  Future<void> restoreSurveyScenery(SceneryManifest expected) async {
    final catalog = _sceneryCatalog;
    if (catalog == null || navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before restoring survey placement');
    }
    await catalog.restoreSurveyAlignment(expected);
  }

  Future<Map<String, dynamic>> restoreBundledScenery(String id) {
    final catalog = _sceneryCatalog;
    if (catalog == null || navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before restoring scenery');
    }
    return catalog.restoreBundled(id);
  }

  Future<Map<String, dynamic>> retryScenery(String id) async {
    if (navigationActive || !_ready || _disposed) {
      throw StateError('Stop navigation before retrying scenery');
    }
    // Invalid persisted entries are not in the renderer's active entry map.
    // Retry synchronization before attempting an asset reload.
    final catalog = _sceneryCatalog;
    if (catalog != null) {
      final response = await catalog.synchronize();
      final items = response['sceneries'];
      if (items is List &&
          items.any(
            (item) =>
                item is Map &&
                item['id'] == id &&
                item['errorCategory'] == 'INVALID_CATALOG_ENTRY',
          )) {
        return response;
      }
    }
    return _request({'type': 'retry-scenery', 'id': id});
  }

  Future<void> resetCamera() {
    return _send({'type': 'reset-camera'});
  }

  /// On-demand frame pacing measurements. Off until `start`; no per-frame
  /// Flutter messages or location collection. `stop` detaches JS listeners.
  /// CPU callback timings are not actual GPU execution times.
  Future<void> setAdaptiveThermalStatus(int? status) async {
    if (!_ready || _disposed) return;
    await _request({'type': 'adaptive-thermal-status', 'status': status});
  }

  Future<Map<String, dynamic>> scenePerformance({
    String action = 'snapshot',
    bool gpuTiming = true,
    bool benchmarkWarmup = false,
    bool physicsPhases = true,
    bool protectedObstacleIds = false,
  }) async {
    if (!{'start', 'stop', 'snapshot'}.contains(action)) {
      throw ArgumentError.value(action, 'action');
    }
    if (action == 'stop') obstacles.setDiagnosticsEnabled(false);
    final response = await _request({
      'type': 'scene-performance',
      'action': action,
      if (action == 'start' && !gpuTiming) 'gpuTiming': false,
      if (action == 'start' && !physicsPhases) 'physicsPhases': false,
      if (action == 'start' && benchmarkWarmup) 'benchmarkWarmup': true,
    });
    if (action == 'start' && response['running'] == true) {
      obstacles.setDiagnosticsEnabled(true);
    }
    if (action == 'snapshot' && protectedObstacleIds) {
      final flight = await _request({
        'type': 'scene-performance',
        'action': 'snapshot',
        'benchmarkEvidence': 'flight',
      });
      final coverage = await _request({
        'type': 'scene-performance',
        'action': 'snapshot',
        'benchmarkEvidence': 'coverage',
      });
      response.addAll(flight);
      response.addAll(coverage);
    }
    if (protectedObstacleIds && response['protectedObstacleIds'] is Map) {
      final report = Map<String, dynamic>.from(
        response['protectedObstacleIds'] as Map,
      );
      final ids = (report['ids'] as List? ?? const []).whereType<String>();
      final local = obstacles.performanceDiagnostics;
      final matches =
          local != null &&
          local['localRevision'] == report['publishedRevision'] &&
          local['reportedRevision'] == report['protectedRevision'] &&
          local['reportedReportId'] == report['protectedReportId'] &&
          local['reportPending'] == 0;
      response['protectedObstacleIds'] = {
        ...report,
        'dataset': obstacles.datasetIdentity,
        'features': matches
            ? obstacles.protectedFeatureFingerprints(ids)
            : <Object>[],
        'localRevision': local?['localRevision'],
        'revisionMatches': matches,
      };
    }
    final local = obstacles.performanceDiagnostics;
    if (response['running'] == true && local != null) {
      return {
        ...response,
        'infrastructure': {
          if (response['infrastructure'] is Map)
            ...(response['infrastructure'] as Map),
          'obstacleDiscovery': local,
        },
      };
    }
    return response;
  }

  /// On-demand, local-only simulator timing metrics; never broadcast every
  /// physics tick over the Flutter bridge. Values are modeled, not telemetry.
  Future<Map<String, dynamic>> flightPhysicsDiagnostics() =>
      _request({'type': 'flight-physics-diagnostics'});

  /// Local, on-demand tunnel diagnostics. Contains public OSM way IDs and
  /// bounded schematic section endpoints; no automatic upload or tracking.
  Future<Map<String, dynamic>> tunnelDiagnostics() =>
      _request({'type': 'tunnel-runtime-diagnostics'});

  Future<void> reloadRenderer() => _send({'type': 'reload-renderer'});

  Future<void> retryTerrain() async {
    if (_terrainRetrying) return;
    if (!_ready) throw StateError('Globe is not ready');
    if (!canRetryTerrain) return;
    final operation = ++_terrainRetryOperation;
    final generation = _connectionGeneration;
    _terrainRetrying = true;
    notifyListeners();
    try {
      await _send({'type': 'retry-terrain'});
    } catch (_) {
      if (!_disposed &&
          generation == _connectionGeneration &&
          operation == _terrainRetryOperation &&
          _terrainState == GlobeTerrainState.loading) {
        _applyTerrainStatus('unavailable', 'connectionFailed');
      }
      rethrow;
    } finally {
      if (!_disposed && operation == _terrainRetryOperation) {
        _terrainRetrying = false;
        notifyListeners();
      }
    }
  }

  void _applyTerrainStatus(Object? state, Object? reason) {
    final next = switch (state) {
      'loading' => GlobeTerrainState.loading,
      'ready' => GlobeTerrainState.ready,
      'unavailable' => GlobeTerrainState.unavailable,
      'offline' => GlobeTerrainState.offline,
      _ => null,
    };
    if (next == null) return;
    final validReason = switch (next) {
      GlobeTerrainState.ready || GlobeTerrainState.loading => reason == null,
      GlobeTerrainState.offline =>
        reason == 'networkOffline' || reason == 'diagnosticOffline',
      GlobeTerrainState.unavailable =>
        reason == 'connectionFailed' ||
            reason == 'tileFailed' ||
            reason == 'networkRestored',
    };
    if (!validReason || (_terrainState == next && _terrainReason == reason)) {
      return;
    }
    _terrainState = next;
    _terrainResourceWarning = false;
    _terrainReason = reason as String?;
    _terrainAvailable = next == GlobeTerrainState.ready;
    _terrainEpoch++;
    _spotFocusSequence++;
    _selectedPoint = null;
    liveRadio.terrainChanged(_terrainAvailable);
    notifyListeners();
  }

  Future<void> flyTo({
    required double latitude,
    required double longitude,
    double altitude = 12000,
  }) {
    if (!latitude.isFinite ||
        !longitude.isFinite ||
        !altitude.isFinite ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180 ||
        altitude <= 0) {
      throw ArgumentError('Invalid camera coordinates');
    }

    return _send({
      'type': 'fly-to',
      'latitude': latitude,
      'longitude': longitude,
      'altitude': altitude,
    });
  }

  Future<void> setMapStyle(GlobeMapStyle style) async {
    _checkPreferencesEditable();
    await _send({'type': 'set-map-style', 'style': style.name});
    _requestedMapStyle = style;
    await _savePreferences(_preferences.copyWith(mapStyle: style));
  }

  bool get roadsVisible => _preferences.roadsVisible;
  bool get labelsVisible => _preferences.labelsVisible;
  String _labelsState = 'off';
  String get labelsState => _labelsState;
  Future<void> setMapLabels(bool visible, {bool retry = false}) async {
    _checkPreferencesEditable();
    if (_ready) {
      await _send({
        'type': 'set-map-labels',
        'visible': visible,
        'retry': retry,
      });
    }
    await _savePreferences(_preferences.copyWith(labelsVisible: visible));
    if (!_disposed) notifyListeners();
  }

  double get roadsOpacity => _preferences.roadsOpacity;
  Future<void> setRoadsOverlay({
    bool? visible,
    double? opacity,
    bool retry = false,
  }) async {
    _checkPreferencesEditable();
    final next = _preferences.copyWith(
      roadsVisible: visible,
      roadsOpacity: opacity,
    );
    if (!next.roadsOpacity.isFinite ||
        next.roadsOpacity < 0 ||
        next.roadsOpacity > 1) {
      throw ArgumentError('Invalid roads opacity');
    }
    final command = {
      'type': 'set-situational-overlay',
      'id': 'roads',
      'visible': next.roadsVisible,
      'opacity': next.roadsOpacity,
      'retry': retry,
    };
    if (_ready) await _send(command);
    if (_disposed) return;
    if (next.roadsVisible) {
      _situationalCommands['roads'] = command;
    } else {
      _situationalCommands.remove('roads');
      _situationalStatus.remove('roads');
    }
    await _savePreferences(
      _preferences.copyWith(
        roadsVisible: next.roadsVisible,
        roadsOpacity: next.roadsOpacity,
      ),
    );
    notifyListeners();
  }

  Future<void> setUasZonesVisible(bool visible) async {
    _checkPreferencesEditable();
    final previous = _uasRequestedVisible;
    _uasRequestedVisible = visible;
    final update = _updateUas(forceRefresh: false);
    final operation = _uasOperation;
    try {
      await update;
    } catch (_) {
      if (operation == _uasOperation) _uasRequestedVisible = previous;
      rethrow;
    }
    if (operation != _uasOperation || _disposed) return;
    await _savePreferences(_preferences.copyWith(uasZonesVisible: visible));
  }

  Future<void> refreshUasZones() => _updateUas(forceRefresh: true);

  Future<void> clearUasCache() async {
    final provider = _uasProvider;
    if (provider is! CachedOsintProvider<Map<String, dynamic>> ||
        !canClearUasCache) {
      return;
    }
    _uasOperation++;
    if (_ready) await _send({'type': 'set-uas-zones', 'visible': false});
    await provider.clearCache();
    if (_disposed) return;
    _uasRequestedVisible = false;
    _uasZonesVisible = false;
    _uasDatasetSentToRenderer = false;
    _uasReplaceAfterCacheClear = true;
    _uasDisplayedDataset = null;
    _uasDatasetAssessment = null;
    _uasRejectedDataset = null;
    _uasZonesDownloadedAt = null;
    _uasZonesFeatureCount = null;
    _uasZonesError = null;
    _uasLastTransferMetrics = null;
    _uasAssessmentTime = null;
    _uasBridgeDecodeMetrics = null;
    _uasRenderMetrics = null;
    clearSelectedUasZone();
    await _savePreferences(_preferences.copyWith(uasZonesVisible: false));
    notifyListeners();
  }

  Future<void> _updateUas({required bool forceRefresh}) async {
    if (!_ready) throw StateError('Globe is not ready');
    final operation = ++_uasOperation;
    final generation = _connectionGeneration;
    bool current() =>
        !_disposed &&
        operation == _uasOperation &&
        generation == _connectionGeneration;
    if (!_uasRequestedVisible && !forceRefresh) {
      await _send({'type': 'set-uas-zones', 'visible': false});
      return;
    }
    _uasZonesLoading = true;
    _uasZonesError = null;
    notifyListeners();
    try {
      if (_uasDatasetSentToRenderer &&
          _uasRejectedDataset == null &&
          !forceRefresh &&
          uasDataFreshness == OsintFreshness.fresh) {
        await _send({'type': 'set-uas-zones', 'visible': true});
      } else {
        final dataset = await _uasProvider.fetch(
          forceRefresh:
              forceRefresh ||
              _uasRejectedDataset != null &&
                  identical(_uasRejectedDataset, _uasProvider.status.dataset),
        );
        if (!current()) return;
        // HTTP 304 returns the same data object with refreshed HTTP/cache
        // metadata. Revalidating it must not resend megabytes or rebuild
        // Cesium entities; the existing source and selection remain intact.
        if (_uasDatasetSentToRenderer &&
            _uasRejectedDataset == null &&
            identical(dataset.data, _uasDisplayedDataset?.data)) {
          await _send({
            'type': 'set-uas-zones',
            'visible': _uasRequestedVisible,
          });
          if (current()) _uasDisplayedDataset = dataset;
          return;
        }
        late UasDatasetAssessment assessment;
        final assessmentClock = Stopwatch()..start();
        try {
          final provider = _uasProvider;
          assessment = provider is SwissUasProvider
              ? provider.assessDataset(dataset.data)
              : UasDatasetAssessment.inspect(dataset.data);
          _uasRejectedDataset = null;
        } on FormatException {
          _uasRejectedDataset = dataset;
          rethrow;
        } finally {
          assessmentClock.stop();
        }
        if (!current()) return;
        // Clear import metrics only when a new dataset really needs rendering.
        _uasAssessmentTime = assessmentClock.elapsed;
        _uasRenderMetrics = null;
        _uasBridgeDecodeMetrics = null;
        _uasLastTransferMetrics = null;
        await _request({
          'type':
              forceRefresh ||
                  _uasDatasetSentToRenderer ||
                  _uasReplaceAfterCacheClear
              ? 'replace-uas-zones'
              : 'set-uas-zones',
          'visible': _uasRequestedVisible,
          'geojson': assessment.geoJson,
          'downloadedAtUtc': dataset.fetchedAtUtc.toIso8601String(),
          'sourceAttribution':
              dataset.source.attribution ?? dataset.source.publisher,
        }, timeout: _bridge.options.datasetTimeout);
        if (current()) {
          final transfer = _bridge.lastTransferMetrics;
          if (transfer != null &&
              (transfer.type == 'set-uas-zones' ||
                  transfer.type == 'replace-uas-zones')) {
            _uasLastTransferMetrics = transfer;
          }
          _uasDatasetSentToRenderer = true;
          _uasReplaceAfterCacheClear = false;
          _resetUasSelection();
          _uasDisplayedDataset = dataset;
          _uasDatasetAssessment = assessment;
        }
      }
    } catch (error) {
      if (!current()) return;
      _uasZonesError = error.toString();
      rethrow;
    } finally {
      if (current()) {
        _uasZonesLoading = false;
        notifyListeners();
      }
    }
  }

  Future<void> setUasZonesFillOpacity(double opacity) async {
    _checkPreferencesEditable();
    if (!opacity.isFinite || opacity < 0 || opacity > 1) {
      throw ArgumentError.value(opacity, 'opacity', 'Must be between 0 and 1');
    }

    await _send({'type': 'set-uas-opacity', 'opacity': opacity});
    _requestedUasOpacity = opacity;
    await _savePreferences(_preferences.copyWith(uasZonesFillOpacity: opacity));
  }

  void handleEvent(String message) {
    if (_disposed) return;
    final previousSession = _bridge.session;
    final data = _bridge.receive(message);
    if (data == null) return;
    if (!_ready &&
        data['type'] != 'globe-ready' &&
        data['type'] != 'renderer-loading' &&
        data['type'] != 'globe-error') {
      return;
    }

    if (recording.handle(data)) return;
    if (obstacles.handleEvent(data)) return;
    if (data['type'] == 'scenery-alignment-submit' ||
        data['type'] == 'scenery-alignment-cancel') {
      unawaited(_sceneryAlignment?.event(data) ?? Future<void>.value());
      return;
    }
    switch (data['type']) {
      case 'route-playback-state':
        final phase = data['phase'];
        if (phase is String &&
            {
              'idle',
              'loading',
              'playing',
              'paused',
              'stopped',
              'finished',
            }.contains(phase)) {
          _playbackPhase = phase;
          final progress = data['progress'];
          if (progress is num && progress.isFinite) {
            _playbackProgress = progress.toDouble().clamp(0.0, 1.0).toDouble();
          }
          final reason = data['reason'];
          _playbackMessage = reason is String
              ? reason.substring(0, reason.length.clamp(0, 160))
              : null;
          notifyListeners();
        }

      case 'flight-radio-position':
        liveRadio.telemetry(data);
      case 'flight-radio-settings-request':
        if (!_benchmarkActive) onLiveRadioSettingsRequested?.call();
      case 'flight-radio-toggle':
        if (!_benchmarkActive && data['enabled'] is bool) {
          final s = liveRadio.settings;
          unawaited(
            liveRadio
                .configure(
                  LiveRadioSettings(
                    enabled: data['enabled'] as bool,
                    useSpawn: s.useSpawn,
                    showGroundStationMarker: s.showGroundStationMarker,
                    showSignalPath: s.showSignalPath,
                    signal: s.signal,
                    rfProfiles: s.rfProfiles,
                  ),
                )
                .catchError((Object _) {}),
          );
        }
      case 'flight-recording-action':
        if (_benchmarkActive) return;
        final action = data['action'];
        if (action is String &&
            {'start', 'pause', 'resume', 'stop', 'review'}.contains(action)) {
          unawaited(_recordingAction(action));
        }
      case 'road-navigation-follow':
        if (data['follow'] is bool && _roadNavigationCommand != null) {
          _roadNavigationCommand = {
            ..._roadNavigationCommand!,
            'follow': data['follow'],
          };
          notifyListeners();
        }
      case 'dated-imagery-status':
        final status = data['state'];
        if (status is String &&
            {'off', 'loading', 'ready', 'failed'}.contains(status)) {
          _datedImageryStatus = status;
          final reason = data['reason'];
          _datedImageryError = reason is String
              ? (reason.length > 160 ? reason.substring(0, 160) : reason)
              : null;
          notifyListeners();
        }
      case 'situational-status':
        final id = data['id'], state = data['state'];
        if (id is String &&
            {
              'heliports',
              'wildfire',
              'wildfire-prevention',
              'drought-warning',
              'drought-index',
              'vegetation-vhi',
              'vegetation-vhi-all',
              ...OutdoorLayer.values.map((l) => l.rendererId),
            }.contains(id) &&
            state is String &&
            {'off', 'loading', 'ready', 'failed'}.contains(state)) {
          _situationalStatus[id] = state;
          notifyListeners();
        }
      case 'situational-selected':
        final name = data['name'], detail = data['detail'];
        if (name is String &&
            detail is String &&
            name.length <= 200 &&
            detail.length <= (data['id'] == 'avalanche' ? 16000 : 1200)) {
          _situationalSelection = (name: name, detail: detail);
          _situationalSelectionRevision++;
          _selectedPoint = null;
          _selectedSpotId = null;
          _resetUasSelection();
          notifyListeners();
        }
      case 'navigation-focus':
        if (data['focused'] is! bool) return;
        _navigationFocused = data['focused'] as bool;
        notifyListeners();
      case 'location-follow-changed':
        if (data['following'] == false) unawaited(location.setFollowing(false));
      case 'touch-controls-changed':
        if (!_benchmarkActive &&
            data['visible'] is bool &&
            canEditPreferences) {
          unawaited(
            setTouchControlsVisible(data['visible'] as bool)
                .catchError((Object _) {}),
          );
        }
      case 'simulation-state':
        if (data['active'] is! bool || data['pending'] is! bool) return;
        _simulationActive = data['active'] as bool;
        unawaited(location.suspended(navigationActive));
        if (!_simulationActive) {
          recording.rendererLost(
            'Flight ended. Recording retained for review.',
          );
        }
        _simulationPending = data['pending'] as bool;
        final tilt = data['cameraTiltDegrees'];
        final fov = data['cameraFovDegrees'];
        final graphics = data['graphicsProfile'];
        final profile = SimulationGraphicsProfile.values
            .where((p) => p.name == graphics)
            .firstOrNull;
        if (profile != null) _simulationGraphicsProfile = profile;
        final hud = SimulationHudStyle.values
            .where((p) => p.name == data['hudStyle'])
            .firstOrNull;
        if (hud != null) _simulationHudStyle = hud;
        final rawFailsafe = data['failsafe'];
        if (rawFailsafe is Map<String, dynamic>) {
          try {
            final next = FailsafeSettings.fromJson(rawFailsafe);
            if (!_benchmarkActive &&
                _simulationActive &&
                jsonEncode(next.toJson()) !=
                    jsonEncode(_preferences.failsafe.toJson())) {
              unawaited(setSimulationFailsafe(next).catchError((Object _) {}));
            }
          } catch (_) {
            // Invalid WebView input cannot overwrite user preferences.
          }
        }
        final rawSignalHud = data['signalHud'];
        if (rawSignalHud is Map<String, dynamic>) {
          try {
            final next = SignalHudSettings.fromJson(rawSignalHud);
            if (!_benchmarkActive &&
                _simulationActive &&
                jsonEncode(next.toJson()) !=
                    jsonEncode(_preferences.signalHud.toJson())) {
              unawaited(setSimulationSignalHud(next).catchError((Object _) {}));
            }
          } catch (_) {
            // Malformed WebView input must not alter persisted settings.
          }
        }
        if (data['showCoordinates'] is bool) {
          _simulationShowCoordinates = data['showCoordinates'] as bool;
        }
        if (data['showBatteryVoltage'] is bool) {
          _simulationShowBatteryVoltage = data['showBatteryVoltage'] as bool;
        }
        if (data['showBatteryCellVoltage'] is bool) {
          _simulationShowBatteryCellVoltage =
              data['showBatteryCellVoltage'] as bool;
        }
        final lowCell = data['lowBatteryCellVoltage'];
        final criticalCell = data['criticalBatteryCellVoltage'];
        if (lowCell is num &&
            lowCell.isFinite &&
            lowCell >= .6 &&
            lowCell <= 4.5) {
          _simulationLowBatteryCellVoltage = lowCell.toDouble();
        }
        if (criticalCell is num &&
            criticalCell.isFinite &&
            criticalCell >= .5 &&
            criticalCell <= 4.4) {
          _simulationCriticalBatteryCellVoltage = criticalCell.toDouble();
        }
        final controller = ControllerSettings.tryParse(data['controller']);
        if (controller != null) _simulationController = controller;
        if (tilt is num && tilt.isFinite && tilt >= 0 && tilt <= 80) {
          _simulationCameraTiltDegrees = tilt.toDouble();
        }
        if (fov is num && fov.isFinite && fov >= 50 && fov <= 140) {
          _simulationCameraFovDegrees = fov.toDouble();
        }
        try {
          final current = simulationSettings;
          final next = current.withCameraTilt(
            tilt is num && tilt.isFinite && tilt >= 0 && tilt <= 80
                ? tilt.toDouble()
                : current.cameraTiltDegrees,
            cameraFovDegrees:
                fov is num && fov.isFinite && fov >= 50 && fov <= 140
                ? fov.toDouble()
                : null,
            graphicsProfile: profile,
            msaaMode: SimulationMsaa.values
                .where((mode) => mode.name == data['msaaMode'])
                .firstOrNull,
            terrainHorizon: TerrainHorizon.values
                .where((mode) => mode.name == data['terrainHorizon'])
                .firstOrNull,
            flightStreaming: FlightStreaming.values
                .where((mode) => mode.name == data['flightStreaming'])
                .firstOrNull,
            modelProbes: ModelProbes.values
                .where((mode) => mode.name == data['modelProbes'])
                .firstOrNull,
            hudStyle: hud,
            showCoordinates: data['showCoordinates'] is bool
                ? data['showCoordinates'] as bool
                : null,
            showBatteryVoltage: data['showBatteryVoltage'] is bool
                ? data['showBatteryVoltage'] as bool
                : null,
            showBatteryCellVoltage: data['showBatteryCellVoltage'] is bool
                ? data['showBatteryCellVoltage'] as bool
                : null,
            lowBatteryCellVoltage:
                lowCell is num &&
                    lowCell.isFinite &&
                    lowCell >= .6 &&
                    lowCell <= 4.5
                ? lowCell.toDouble()
                : null,
            criticalBatteryCellVoltage:
                criticalCell is num &&
                    criticalCell.isFinite &&
                    criticalCell >= .5 &&
                    criticalCell <= 4.4
                ? criticalCell.toDouble()
                : null,
            controller: controller,
          );
          next.validate();
          if (!_benchmarkActive &&
              _simulationActive &&
              jsonEncode(next.toJson()) != jsonEncode(current.toJson())) {
            unawaited(setSimulationSettings(next).catchError((Object _) {}));
          }
        } catch (_) {
          // Invalid renderer settings cannot overwrite the saved configuration.
        }
        final reason = data['reason'];
        _simulationMessage = reason is String
            ? reason.substring(0, reason.length.clamp(0, 180))
            : null;
        notifyListeners();
      case 'ground-view-state':
        if (data['active'] is! bool || data['pending'] is! bool) return;
        _groundViewActive = data['active'] as bool;
        unawaited(location.suspended(navigationActive));
        _groundViewPending = data['pending'] as bool;
        final reason = data['reason'];
        _groundViewMessage = reason is String
            ? reason.substring(0, reason.length.clamp(0, 180))
            : null;
        notifyListeners();
      case 'route-map-action':
        _handleRouteAction(data);
      case 'route-preview-error':
        _routePreviewError = data['message'] is String
            ? (data['message'] as String).substring(
                0,
                (data['message'] as String).length.clamp(0, 300),
              )
            : 'Route preview unavailable';
        notifyListeners();
      case 'renderer-loading':
        _sceneryAlignment?.invalidate();
        ++_infrastructureRevision;
        _infrastructureSurfaceCount = 0;
        _tunnelScanSequence++;
        _tunnelRoutes = const [];
        _tunnelAutoState = 'hidden';
        _tunnelAutoCount = 0;
        _tunnelAutoIncomplete = true;
        _tunnelAutoMessage = null;
        _schematicTunnelMeshCount = 0;
        _schematicTunnelMeshError = null;
        _selectedInfrastructure = null;
        _tunnelExploring = false;
        _tunnelScanPending = false;
        _tunnelModelReady = _tunnelModelPending = _tunnelFlightActive = false;
        _tunnelModelQuality = _tunnelModelError = _tunnelModelSource = null;
        _tunnelModelCanFly = false;
        _tunnelMeshTriangles = _tunnelCollisionTriangles = null;
        _tunnelScanError = null;
        _playbackPhase = 'idle';
        _playbackProgress = 0;
        _playbackMessage = 'Renderer restarted; replay stopped.';
        _resetConnection();

      case 'globe-ready':
        ++_infrastructureRevision;
        _infrastructureSurfaceCount = 0;
        _tunnelModelReady = _tunnelModelPending = _tunnelFlightActive = false;
        _tunnelModelQuality = _tunnelModelError = _tunnelModelSource = null;
        _tunnelModelCanFly = false;
        _tunnelMeshTriangles = _tunnelCollisionTriangles = null;
        _tunnelScanSequence++;
        _tunnelRoutes = const [];
        _tunnelAutoState = 'hidden';
        _tunnelAutoCount = 0;
        _tunnelAutoIncomplete = true;
        _tunnelAutoMessage = null;
        _schematicTunnelMeshCount = 0;
        _schematicTunnelMeshError = null;
        _tunnelScanPending = false;
        _tunnelExploring = false;
        _tunnelScanError = null;
        _tunnelScanIncomplete = false;
        _selectedInfrastructure = null;
        if (_ready && previousSession == _bridge.session) return;
        _sceneryAlignment?.invalidate();
        obstacles.rendererLost();
        _groundViewActive = _groundViewPending = false;
        _simulationActive = _simulationPending = _navigationFocused = false;
        _playbackPhase = 'idle';
        _playbackProgress = 0;
        unawaited(location.suspended(false));
        _simulationMessage = null;
        _groundViewMessage = null;
        _connectionGeneration++;
        _uasOperation++;
        _ready = true;
        AppLifecycleProbe.rendererReady(
          terrainAvailable: data['terrainAvailable'] == true,
        );
        _sceneLayerStates.clear();
        _error = null;
        _terrainAvailable = data['terrainAvailable'] == true;
        _terrainState = _terrainAvailable
            ? GlobeTerrainState.ready
            : GlobeTerrainState.unavailable;
        liveRadio.renderer(_terrainAvailable);
        _terrainReason = _terrainAvailable ? null : 'connectionFailed';
        _terrainEpoch++;
        _uasDatasetSentToRenderer = false;
        _uasDisplayedDataset = null;
        _uasZonesVisible = false;
        _uasZonesLoading = false;
        _uasRenderMetrics = null;
        _selectedPoint = null;
        _selectedSpotId = null;
        _resetUasSelection();
        final generation = _connectionGeneration;
        unawaited(_sendLanguage());
        if (recording.id != null) {
          recording.rendererLost();
          unawaited(recording.restore().catchError((Object _) {}));
        }
        unawaited(_restoreRendererState(generation));
        notifyListeners();

      case 'terrain-resource-warning':
        if (data['active'] is bool && _terrainAvailable) {
          _terrainResourceWarning = data['active'] as bool;
          notifyListeners();
        }
      case 'labels-layer-status':
        if ({
          'off',
          'loading',
          'ready',
          'partial',
          'failed',
          'offline',
          'zoomIn',
          'outside',
        }.contains(data['state'])) {
          _labelsState = data['state'] as String;
          notifyListeners();
        }
      case 'tunnel-auto-status':
        if ([
              'hidden',
              'waiting',
              'loading',
              'ready',
              'partial',
              'failed',
              'offline',
              'outside',
            ].contains(data['state']) &&
            data['count'] is int &&
            (data['count'] as int) >= 0 &&
            (data['count'] as int) <= 160 &&
            data['incomplete'] is bool) {
          _tunnelAutoState = data['state'] as String;
          _tunnelAutoCount = data['count'] as int;
          _tunnelAutoIncomplete = data['incomplete'] as bool;
          _tunnelAutoMessage = data['message'] is String
              ? (data['message'] as String).substring(
                  0,
                  (data['message'] as String).length.clamp(0, 160),
                )
              : null;
          notifyListeners();
        }
      case 'tunnel-routes-loaded':
        final routes = data['routes'];
        if (routes is List &&
            routes.length <= 160 &&
            data['incomplete'] is bool &&
            (tunnelRoutesVisible || _effectiveSchematicTunnel3dEnabled)) {
          final checked = <Map<String, dynamic>>[];
          for (final entry in routes) {
            if (entry is! Map ||
                entry['id'] is! String ||
                (entry['id'] as String).length > 150 ||
                entry['name'] is! String ||
                entry['kind'] is! String ||
                entry['source'] is! String ||
                !((entry['source'] as String).startsWith('ch.swisstopo.') ||
                    entry['source'] == 'OpenStreetMap (Overpass fallback)' ||
                    entry['source'] ==
                        'OpenStreetMap (Geofabrik Switzerland extract)')) {
              checked.clear();
              break;
            }
            checked.add(Map<String, dynamic>.from(entry));
          }
          if (checked.length == routes.length) {
            _tunnelRoutes = List.unmodifiable(checked);
            _tunnelScanIncomplete = data['incomplete'] as bool;
            notifyListeners();
          }
        }
      case 'tunnel-auto-mesh-status':
        if (data['count'] is int &&
            data['active'] is bool &&
            (data['count'] as int) >= 0 &&
            (data['count'] as int) <= 96) {
          if (data['budget'] is int &&
              [10, 16, 28, 56, 96].contains(data['budget'])) {
            _schematicTunnelMeshBudget = data['budget'] as int;
          }
          if (data['considered'] is int &&
              (data['considered'] as int) >= 0 &&
              (data['considered'] as int) <= 160) {
            _schematicTunnelConsidered = data['considered'] as int;
          }
          if (data['skipped'] is int &&
              (data['skipped'] as int) >= 0 &&
              (data['skipped'] as int) <= 160) {
            _schematicTunnelSkipped = data['skipped'] as int;
          }
          if (data['clipped'] is int &&
              (data['clipped'] as int) >= 0 &&
              (data['clipped'] as int) <= 8) {
            _schematicTunnelClipped = data['clipped'] as int;
          }
          _schematicTunnelMeshCount = data['count'] as int;
          _schematicTunnelMeshError = data['error'] is String
              ? (data['error'] as String).substring(
                  0,
                  (data['error'] as String).length.clamp(0, 160),
                )
              : null;
          notifyListeners();
        }
      case 'infrastructure-selected':
        // `source` identifies the trusted bridge envelope; dataset provenance
        // must be a separate field or events will fail validation.
        if (data['datasetSource'] is String &&
            (data['datasetSource'] as String).startsWith('ch.swisstopo.') &&
            data.length <= 16) {
          _selectedInfrastructure = Map.unmodifiable(data);
          notifyListeners();
        }
      case 'tunnel-model-state':
        if (data['ready'] is bool && data['flight'] is bool) {
          _tunnelModelReady = data['ready'] as bool;
          _tunnelFlightActive = data['flight'] as bool;
          // Old renderer versions do not advertise a flight capability.
          _tunnelModelCanFly = data['canFly'] is bool
              ? data['canFly'] as bool
              : _tunnelModelReady &&
                    data['quality'] != 'external-mesh-unverified';
          _tunnelMeshTriangles = data['visualTriangles'] is int
              ? data['visualTriangles'] as int
              : null;
          _tunnelCollisionTriangles = data['collisionTriangles'] is int
              ? data['collisionTriangles'] as int
              : null;
          _tunnelModelSource = data['datasetSource'] is String
              ? (data['datasetSource'] as String).substring(
                  0,
                  (data['datasetSource'] as String).length.clamp(0, 256),
                )
              : null;
          _tunnelModelQuality = data['quality'] is String
              ? (data['quality'] as String).substring(
                  0,
                  (data['quality'] as String).length.clamp(0, 60),
                )
              : null;
          _tunnelModelError = data['error'] is String
              ? (data['error'] as String).substring(
                  0,
                  (data['error'] as String).length.clamp(0, 200),
                )
              : null;
          notifyListeners();
        }
      case 'infrastructure-exploration-status':
        if (data['active'] is bool) {
          _tunnelExploring = data['active'] as bool;
          _tunnelExploreMessage = data['message'] is String
              ? (data['message'] as String).substring(
                  0,
                  (data['message'] as String).length.clamp(0, 200),
                )
              : null;
          notifyListeners();
        }
      case 'scene-layer-status':
        if (['buildings', 'vegetation', 'structures'].contains(data['layer']) &&
            [
              'hidden',
              'loading',
              'ready',
              'partial',
              'failed',
              'offline',
            ].contains(data['state'])) {
          _sceneLayerStates[data['layer'] as String] = data['state'] as String;
          notifyListeners();
        }
      case 'wind-settings-request':
        onWindSettingsRequested?.call();
      case 'wind-flags-changed':
        if (data['visible'] is bool && data['affectFlight'] is bool) {
          unawaited(
            wind.flags(
              arrows: data['visible'] as bool,
              physics: data['affectFlight'] as bool,
            ),
          );
        }
      case 'wind-layer-status':
        if ([
          'unavailable',
          'ready',
          'expired',
          'terrainPending',
        ].contains(data['state'])) {
          wind.rendererStatus(data['state'] as String);
        }
      case 'scene-time-state':
        try {
          final time = SceneTime.fromJson(data);
          _simulationSceneTime = time;
          if (!_benchmarkActive &&
              _simulationActive &&
              jsonEncode(time.toJson()) !=
                  jsonEncode(simulationSettings.sceneTime.toJson())) {
            unawaited(
              setSimulationSettings(
                simulationSettings.withCameraTilt(
                  simulationSettings.cameraTiltDegrees,
                  sceneTime: time,
                ),
              ).catchError((Object _) {}),
            );
          }
          notifyListeners();
        } catch (_) {
          /* Ignore invalid renderer state. */
        }
      case 'terrain-status':
        _applyTerrainStatus(data['state'], data['reason']);

      case 'spot-selected':
        final id = data['id'];

        if (!_savedSpotsVisible ||
            id is! int ||
            !_spotMarkers.any((spot) => spot.id == id)) {
          return;
        }

        _selectedSpotId = id;
        obstacles.clearSelection();
        _selectedPoint = null;
        _resetUasSelection();
        notifyListeners();

      case 'spot-cleared':
        clearSelectedSpot();

      case 'point-selected':
        final latitude = data['latitude'];
        final longitude = data['longitude'];
        final altitude = data['altitude'];

        if (latitude is num &&
            longitude is num &&
            altitude is num &&
            latitude.isFinite &&
            longitude.isFinite &&
            altitude.isFinite &&
            latitude >= -90 &&
            latitude <= 90 &&
            longitude >= -180 &&
            longitude <= 180) {
          _selectedSpotId = null;
          _resetUasSelection();
          obstacles.clearSelection();
          _selectedPoint = GlobePoint(
            latitude: latitude.toDouble(),
            longitude: longitude.toDouble(),
            altitude: altitude.toDouble(),
            heightReference:
                _terrainAvailable &&
                    data['heightReference'] ==
                        VerticalReference.wgs84Ellipsoid.name
                ? VerticalReference.wgs84Ellipsoid
                : VerticalReference.unverified,
          );

          notifyListeners();
        }

      case 'map-style-changed':
        final style = data['style'];

        for (final candidate in GlobeMapStyle.values) {
          if (candidate.name == style) {
            _mapStyle = candidate;
            notifyListeners();
            break;
          }
        }

      case 'globe-error':
        unawaited(location.suspended(true));
        liveRadio.renderer(false);
        _error = data['message']?.toString() ?? 'Unknown globe error';
        _uasZonesLoading = false;
        notifyListeners();

      case 'uas-bridge-decode-metrics':
        final type = data['commandType'];
        final size = data['characters'];
        final chunks = data['chunkCount'];
        final decodeMs = data['parseMs'];
        final expandMs = data['decodeMs'] ?? 0;
        final transport = data['transport'] ?? 'json';
        if ((type == 'set-uas-zones' || type == 'replace-uas-zones') &&
            size is int &&
            size >= 0 &&
            size <= 64 * 1024 * 1024 &&
            chunks is int &&
            chunks > 0 &&
            chunks <= 65536 &&
            decodeMs is num &&
            decodeMs.isFinite &&
            decodeMs >= 0 &&
            decodeMs < 600000 &&
            expandMs is num &&
            expandMs.isFinite &&
            expandMs >= 0 &&
            expandMs < 600000 &&
            (transport == 'json' || transport == 'gzip-base64')) {
          _uasBridgeDecodeMetrics = UasBridgeDecodeMetrics(
            characters: size,
            chunkCount: chunks,
            parseMs: decodeMs.toDouble(),
            expandMs: expandMs.toDouble(),
            transport: transport as String,
          );
          notifyListeners();
        }

      case 'uas-render-metrics':
        final loadMs = data['loadMs'];
        final attachMs = data['attachMs'];
        final firstFrameMs = data['firstFrameMs'];
        final count = data['featureCount'];
        if (loadMs is num &&
            attachMs is num &&
            count is int &&
            loadMs.isFinite &&
            attachMs.isFinite &&
            loadMs >= 0 &&
            loadMs < 600000 &&
            attachMs >= 0 &&
            attachMs < 600000 &&
            count >= 0 &&
            count <= 1000000 &&
            (firstFrameMs == null ||
                (firstFrameMs is num &&
                    firstFrameMs.isFinite &&
                    firstFrameMs >= 0 &&
                    firstFrameMs < 600000))) {
          _uasRenderMetrics = UasRenderMetrics(
            featureCount: count,
            loadMs: loadMs.toDouble(),
            attachMs: attachMs.toDouble(),
            firstFrameMs: (firstFrameMs as num?)?.toDouble(),
          );
          notifyListeners();
        }

      case 'uas-zones-status':
        final visible = data['visible'];
        final loading = data['loading'];

        if (visible is! bool || loading is! bool) {
          return;
        }

        _uasZonesVisible = visible;
        _uasZonesLoading = loading;
        _uasZonesError = data['error'] is String
            ? data['error'] as String
            : null;

        if (_uasZonesError != null && !_uasZonesVisible) {
          _uasDatasetSentToRenderer = false;
        }

        final opacity = data['fillOpacity'];

        if (opacity is num) {
          final value = opacity.toDouble();

          if (value.isFinite && value >= 0 && value <= 1) {
            _uasZonesFillOpacity = value;
          }
        }

        final downloadedAt = data['downloadedAtUtc'];

        if (downloadedAt is String) {
          _uasZonesDownloadedAt = DateTime.tryParse(downloadedAt)?.toUtc();
        }

        final featureCount = data['featureCount'];

        if (featureCount is int && featureCount >= 0) {
          _uasZonesFeatureCount = featureCount;
        }

        notifyListeners();

      case 'uas-zone-selected':
        final rawAttributes = data['attributes'];
        final omitted = data['omittedAttributeCount'] ?? 0;
        final shortened = data['truncatedAttributes'] ?? const <String>[];

        if (rawAttributes is! Map<String, dynamic> ||
            rawAttributes.length > 128 ||
            omitted is! int ||
            omitted < 0 ||
            shortened is! List ||
            shortened.length > 128 ||
            shortened.any((key) => key is! String || key.length > 120)) {
          return;
        }

        final attributes = <String, String>{};

        for (final entry in rawAttributes.entries) {
          if (entry.key.length > 120 ||
              entry.value is String && (entry.value as String).length > 8000) {
            return;
          }
          if (entry.value is String) {
            attributes[entry.key] = entry.value as String;
          }
        }

        _selectedPoint = null;
        _selectedSpotId = null;
        _resetUasSelection();
        _selectedUasZone = UasZoneDetails(
          id: data['id']?.toString() ?? '',
          name: data['name']?.toString() ?? 'UAS Zone',
          attributes: Map.unmodifiable(attributes),
          omittedAttributeCount: omitted,
          truncatedAttributes: List<String>.unmodifiable(shortened),
        );
        _selectedUasZones = List.unmodifiable([_selectedUasZone!]);

        final latitude = data['latitude'];
        final longitude = data['longitude'];
        if (latitude is num &&
            longitude is num &&
            latitude.isFinite &&
            longitude.isFinite &&
            latitude >= -90 &&
            latitude <= 90 &&
            longitude >= -180 &&
            longitude <= 180) {
          unawaited(
            _inspectOverlappingZones(latitude.toDouble(), longitude.toDouble()),
          );
        }

        obstacles.clearSelection();

        notifyListeners();

      case 'uas-zone-cleared':
        clearSelectedUasZone();

        notifyListeners();
    }
  }

  Future<void> _restoreSceneryState(int generation) async {
    bool current() =>
        !_disposed &&
        _ready &&
        generation == _connectionGeneration &&
        !navigationActive;
    try {
      if (current()) {
        await _sceneryCatalog?.synchronize(isCurrent: current);
      }
    } catch (_) {
      // Optional scenery recovery must not delay or prevent base-map recovery.
      // An explicit scenery-status request reports persistent/provider errors.
    }
  }

  Future<void> _restoreRendererState(
    int generation, {
    bool forceSettings = false,
  }) async {
    bool current() =>
        !_disposed && _ready && generation == _connectionGeneration;
    final uasOperationAtStart = _uasOperation;
    unawaited(_restoreSceneryState(generation));
    unawaited(obstacles.rendererReady(force: forceSettings));
    unawaited(wind.rendererReady());
    if (location.enabled) unawaited(location.rendererReady());
    try {
      if (!current()) return;
      if (forceSettings || !touchControlsVisible) {
        await _send({
          'type': 'set-touch-controls',
          'visible': touchControlsVisible,
        });
      }
      if (forceSettings || labelsVisible) {
        await _send({'type': 'set-map-labels', 'visible': labelsVisible});
      }
      if (!current()) return;
      if (_searchDestination != null) {
        await _send({..._searchDestination!, 'recenter': false});
      }
      if (forceSettings ||
          _roadNavigationCommand != null ||
          navigationBuildings != NavigationEnvironmentMode.inherit ||
          navigationVegetation != NavigationEnvironmentMode.inherit) {
        await _send(_navigationSceneCommand);
      }
      if (!current()) return;
      // Recover only the active in-memory choice after a renderer reload.
      // Ordinary public builds start with this switched off.
      if (_bkg3dTestEnabled) {
        await _send({'type': 'set-bkg-3d-test', 'enabled': true});
      }
      if (!current()) return;
      if (forceSettings ||
          buildings3dVisible ||
          vegetation3dVisible ||
          structures3dVisible ||
          sceneModelCollisionsEnabled ||
          realisticLighting) {
        await _send(_sceneCommand());
      }
      if (!current()) return;
      if (forceSettings ||
          tunnelRoutesVisible ||
          _effectiveSchematicTunnel3dEnabled ||
          tunnelExplorationEnabled) {
        await _send(_tunnelCommand);
      }
      if (!current()) return;
      if (forceSettings || _requestedMapStyle != GlobeMapStyle.satellite) {
        await _send({
          'type': 'set-map-style',
          'style': _requestedMapStyle.name,
        });
      }
      if (!current()) return;
      if (forceSettings || _requestedUasOpacity != 0.20) {
        await _send({
          'type': 'set-uas-opacity',
          'opacity': _requestedUasOpacity,
        });
      }
      if (!current()) return;
      if (_spotMarkers.isNotEmpty) await _pushSpotMarkers();
      if (!current()) return;
      if (_routeEditorState != null) {
        await _bridge.send(
          _routeEditorState!,
          timeout: _bridge.options.terrainTimeout,
        );
      }
      if (!current()) return;
      if (_visibleRoutesState != null) {
        await _bridge.send(
          _visibleRoutesState!,
          timeout: _bridge.options.terrainTimeout,
        );
      }
      if (!current()) return;
      if (forceSettings || !_savedSpotsVisible) {
        await _send({
          'type': 'set-spots-visible',
          'visible': _savedSpotsVisible,
        });
      }
      if (!current()) return;
      if (forceSettings || _overlayOrder.first != GlobeOverlay.uasZones) {
        await _send({
          'type': 'set-overlay-order',
          'order': _overlayOrder.map((item) => item.name).toList(),
        });
      }
      if (!current()) return;
      final datedCommand = _datedImageryCommand;
      if (datedCommand != null && current()) {
        try {
          await _bridge.send(
            datedCommand,
            timeout: const Duration(seconds: 45),
          );
        } catch (_) {
          _datedImageryStatus = 'failed';
        }
      }
      if (!current()) return;
      final radarCommand = _radarCommand;
      if (radarCommand != null && current()) {
        try {
          await _bridge.send(
            radarCommand,
            timeout: _bridge.options.datasetTimeout,
          );
        } catch (_) {
          // Radar is optional and must never prevent a renderer recovery.
        }
      }
      for (final command in _weatherOverlayCommands.values.toList()) {
        if (!current()) return;
        await _send(command);
      }
      for (final entry in _situationalCommands.entries.toList()) {
        if (!current()) return;
        if ({'meteo-stations', 'hydro-stations'}.contains(entry.key)) continue;
        try {
          await _send(
            entry.key == 'avalanche'
                ? {...avalanche.command(), 'type': 'set-situational-overlay'}
                : entry.value,
          );
        } catch (_) {
          _situationalStatus[entry.key] = 'failed';
        }
      }
      if (current()) await observations.restoreRenderer();
      if (!current()) return;
      if (_roadNavigationCommand != null) await _send(_roadNavigationCommand!);
      if (_renderingPaused) {
        await _send({'type': 'set-rendering-paused', 'paused': true});
      }
      if (_uasRequestedVisible && _uasOperation == uasOperationAtStart) {
        await _updateUas(forceRefresh: false);
      }
      if (current() && forceSettings && !_uasRequestedVisible) {
        await _send({'type': 'set-uas-zones', 'visible': false});
      }
    } catch (error) {
      if (!current()) return;
      _error = 'Unable to restore map state: $error';
      notifyListeners();
    }
  }

  int _spotFocusSequence = 0;

  // Focuses a saved FPV spot on the actual terrain.
  //
  // Unlike flyTo(), this uses the terrain position as
  // the camera's target and an independent zoom distance.
  Future<void> focusSpot({
    required double latitude,
    required double longitude,
    double rangeMeters = 300,
  }) async {
    if (!latitude.isFinite ||
        latitude < -90 ||
        latitude > 90 ||
        !longitude.isFinite ||
        longitude < -180 ||
        longitude > 180) {
      throw ArgumentError('Invalid spot coordinates');
    }

    if (!rangeMeters.isFinite || rangeMeters < 50 || rangeMeters > 10000) {
      throw ArgumentError.value(
        rangeMeters,
        'rangeMeters',
        'Must be between 50 and 10000 meters',
      );
    }

    final sequence = ++_spotFocusSequence;

    // Reuse our existing Cesium terrain elevation query.
    final terrain = await queryTerrainElevation(
      latitude: latitude,
      longitude: longitude,
    );

    // Ignore outdated results when another spot was
    // selected while this request was in progress.
    if (sequence != _spotFocusSequence) {
      return;
    }

    await _send({
      'type': 'focus-spot',
      'latitude': latitude,
      'longitude': longitude,
      'terrainHeightMeters': terrain.heightMeters,
      'rangeMeters': rangeMeters,
    });
  }

  @override
  void dispose() {
    _sceneryCatalog?.dispose();
    _sceneryAlignment?.invalidate();
    final uas = _uasProvider;
    final pending = [
      if (uas is CachedOsintProvider<Map<String, dynamic>>) uas.settled,
      obstacles.provider.settled,
      avalanche.provider.settled,
      observations.settled,
    ];
    obstacles.removeListener(_handleProviderChanged);
    obstacles.dispose();
    location.removeListener(_handleProviderChanged);
    location.dispose();
    wind.removeListener(_handleProviderChanged);
    wind.dispose();
    avalanche.removeListener(_handleProviderChanged);
    avalanche.dispose();
    observations.removeListener(_handleProviderChanged);
    observations.dispose();
    recording.removeListener(_handleProviderChanged);
    recording.dispose();
    liveRadio.removeListener(_handleProviderChanged);
    liveRadio.dispose();
    unawaited(_routeActions.close());
    _uasProvider.removeListener(_handleProviderChanged);
    if (_ownsUasProvider) {
      _uasProvider.dispose();
    }
    _disposed = true;
    _connectionGeneration++;
    _uasOperation++;
    _bridge.detach();
    if (_cache case final cache?) {
      unawaited(Future.wait(pending).then((_) => cache.close()));
    }
    super.dispose();
  }
}

/// Cesium-side measured durations. First-frame time begins after data source
/// attachment; it is distinct from the Flutter bridge acknowledgement time.
class UasRenderMetrics {
  const UasRenderMetrics({
    required this.featureCount,
    required this.loadMs,
    required this.attachMs,
    this.firstFrameMs,
  });
  final int featureCount;
  final double loadMs;
  final double attachMs;
  final double? firstFrameMs;
}

/// Renderer-side decompression and JSON.parse timings for a UAS import.
class UasBridgeDecodeMetrics {
  const UasBridgeDecodeMetrics({
    required this.characters,
    required this.chunkCount,
    required this.parseMs,
    this.expandMs = 0,
    this.transport = 'json',
  });
  final int characters;
  final int chunkCount;
  final double parseMs;
  final double expandMs;
  final String transport;
}
