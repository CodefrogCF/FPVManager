import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show compute, kIsWeb;
import 'package:flutter/services.dart' show Clipboard, ClipboardData;
import 'package:file_selector/file_selector.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../core/localization/app_localizations.dart';
import '../../core/models/application_version.dart' show applicationBuildNumber;

import 'dart:async';
import 'dart:convert';

import '../data_management/data_management_screen.dart';
import '../offline/base_map_cache_preference.dart';
import '../offline/offline_region.dart';

import '../../core/database/fpv_database.dart';
import '../../core/localization/app_language_store.dart';
import '../../core/database/repositories/drone_repository.dart';
import '../../core/database/repositories/battery_repository.dart';
import '../../core/database/repositories/radio_equipment_repository.dart';
import '../../core/osint/osint_provider.dart';
import '../radio/radio_equipment_screen.dart';
import '../../core/database/repositories/flight_plan_repository.dart';
import '../routes/flight_routes_screen.dart';
import '../routes/route_layers_controller.dart';
import '../routes/route_layers_section.dart';
import '../globe/ground_view_button.dart';
import '../batteries/batteries_screen.dart';
import '../../core/database/repositories/user_preferences_repository.dart';
import '../drones/drones_screen.dart';
import '../spots/data/spot_repository.dart';
import '../spots/data/spot_query.dart';
import '../spots/spot_details_screen.dart';
import '../spots/spots_screen.dart';
import '../globe/globe_controller.dart';
import '../globe/globe_location_controls.dart';
import '../weather/weather_screen.dart';
import '../weather/weather_preferences.dart';
import '../weather/wind_settings_sheet.dart';
import '../globe/globe_view.dart';
import '../globe/globe_input_scope.dart';
import '../globe/desktop_globe_interaction_mode.dart';
import '../mobility/mobility_screen.dart';
import '../mobility/mobility_preferences.dart';
import '../mobility/road_routing.dart';
import '../mobility/destination_search.dart';
import '../mobility/situational_layers_section.dart';
import '../globe/map_layers_sheet.dart';
import '../globe/terrain_information_dialog.dart';

import 'coordinates_dialog.dart';
import 'home_navigation_drawer.dart';
import 'map_action_menu.dart';
import 'map_selection_panel.dart';
import 'home_map_workspace.dart';
import 'developer_performance_overlay.dart';
import 'developer_performance_recording.dart';
import 'developer_benchmark.dart';
import 'developer_device_resources.dart';
import 'developer_benchmark_comparison.dart';
import '../scenery/scenery_asset_provider.dart' show sceneryApplicationVersion;
import 'home_map_status.dart';
import '../globe/map_floating_surface.dart';
import '../simulation/simulation_settings.dart';
import '../simulation/simulation_settings_sheet.dart';
import '../simulation/flight_recording_sheet.dart';
import '../signal/live_radio_sheet.dart';
import '../routes/route_editor_screen.dart';
import '../preflight/preflight_screen.dart';
import '../settings/app_settings_screen.dart';
import '../../core/models/activity_profile.dart';
import '../profiles/activity_profiles_repository.dart';
import '../profiles/activity_profiles_screen.dart';
import '../observations/observations_screen.dart';
import '../outdoor/planning_context_picker.dart';
import '../ground_routes/ground_routes_screen.dart';
import '../ground_routes/ground_route_repository.dart';

class FPVHomeScreen extends StatefulWidget {
  const FPVHomeScreen({
    super.key,
    this.spotRepository,
    this.droneRepository,
    this.batteryRepository,
    this.radioEquipmentRepository,
    this.flightPlanRepository,
    this.preferencesRepository,
    this.globeController,
    this.profilesRepository,
    this.onLanguageChanged,
  });

  /// An injected repository remains owned by its caller.
  final SpotRepository? spotRepository;
  final DroneRepository? droneRepository;
  final BatteryRepository? batteryRepository;
  final RadioEquipmentRepository? radioEquipmentRepository;
  final FlightPlanRepository? flightPlanRepository;
  final UserPreferencesRepository? preferencesRepository;
  final GlobeController? globeController;
  final ActivityProfilesRepository? profilesRepository;
  final ValueChanged<AppLanguage>? onLanguageChanged;

  @override
  State<FPVHomeScreen> createState() => _FPVHomeScreenState();
}

class _FPVHomeScreenState extends State<FPVHomeScreen> {
  final _scaffoldKey = GlobalKey<ScaffoldState>();
  ActivityProfilesController? _profiles;
  ActivityMapDefaults? _pendingProfileDefaults;
  bool _applyingProfile = false;
  bool _allToolsExpanded = false;
  Future<void>? _languageOperation;
  // Reuse the caller-owned database when preferences are injected.
  // Only create and later close a database when this screen owns it.
  FpvDatabase get _planningDatabase {
    final repository = widget.preferencesRepository;
    return repository is DriftUserPreferencesRepository
        ? repository.database
        : _database ??= FpvDatabase.open();
  }

  Future<void> _chooseObservationContext() async {
    final db = _planningDatabase;
    final point = _globeController.selectedPoint;
    final path = await choosePlanningContext(
      context,
      database: db,
      spots: _spotRepository ??= widget.spotRepository ?? SpotRepository(db),
      flights: _flightPlanRepository ??=
          widget.flightPlanRepository ?? FlightPlanRepository(db),
      selected: point == null
          ? null
          : MobilityPoint(point.latitude, point.longitude),
    );
    if (path != null && mounted) {
      await _globeController.observations.setContext(path);
    }
  }

  Future<void> _openObservations() async {
    final point = _globeController.selectedPoint;
    if (point != null) {
      await _globeController.observations.setContext([
        MobilityPoint(point.latitude, point.longitude),
      ]);
    }
    if (!mounted) return;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ObservationsScreen(
          controller: _globeController.observations,
          onChooseLocation: _chooseObservationContext,
        ),
      ),
    );
  }

  Future<void> _openGroundRoutes() async {
    final db = _planningDatabase;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => GroundRoutesScreen(
          repository: GroundRouteRepository(db),
          spots: _spotRepository ??=
              widget.spotRepository ?? SpotRepository(db),
          globe: _globeController,
        ),
      ),
    );
  }

  Future<void> _ensureProfiles() async {
    if (_profiles == null) {
      final preferences = widget.preferencesRepository;
      _profiles = ActivityProfilesController(
        widget.profilesRepository ??
            ActivityProfilesRepository(
              preferences is DriftUserPreferencesRepository
                  ? preferences.database
                  : _planningDatabase,
            ),
      );
      _profiles!.addListener(_onProfilesChanged);
      await _profiles!.load();
      if (mounted && _profiles!.selected != null) {
        _pendingProfileDefaults = _profiles!.selected!.map;
        await _tryProfileDefaults();
      }
    } else {
      await _profiles!.settled;
    }
  }

  void _onProfilesChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _activateProfile(ActivityProfile? profile) async {
    _pendingProfileDefaults = profile?.map;
    await _tryProfileDefaults();
    if (mounted && _pendingProfileDefaults != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.localized(
              "Arbeitsbereich gewechselt. Kartenstartwerte folgen nach der laufenden Ansicht.",
              (l10n) => l10n
                  .homeArbeitsbereichGewechseltKartenstartwerteFolgen74793f38,
            ),
          ),
        ),
      );
    }
  }

  Future<void> _tryProfileDefaults() async {
    final pending = _pendingProfileDefaults;
    if (_applyingProfile ||
        pending == null ||
        !_globeController.canApplyActivityDefaults) {
      return;
    }
    _applyingProfile = true;
    try {
      if (await _globeController.applyActivityDefaults(pending) &&
          identical(_pendingProfileDefaults, pending)) {
        _pendingProfileDefaults = null;
      }
    } catch (_) {
      final current = identical(_pendingProfileDefaults, pending);
      if (current) _pendingProfileDefaults = null;
      if (mounted && current) {
        final selectedId = _profiles?.selected?.id;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.localized(
                "Kartenstartwerte konnten nicht übernommen werden.",
                (l10n) =>
                    l10n.homeKartenstartwerteKonntenNichtUebernommen8dd81e2c,
              ),
            ),
            action: SnackBarAction(
              label: 'Erneut versuchen',
              onPressed: () {
                if (_profiles?.selected?.id == selectedId) {
                  _pendingProfileDefaults = pending;
                  unawaited(_tryProfileDefaults());
                }
              },
            ),
          ),
        );
      }
    } finally {
      _applyingProfile = false;
      if (mounted &&
          _pendingProfileDefaults != null &&
          !identical(_pendingProfileDefaults, pending)) {
        unawaited(_tryProfileDefaults());
      }
    }
  }

  Future<void> _openProfiles() async {
    await _ensureProfiles();
    if (!mounted) return;
    await _startPreferences();
    if (!mounted) return;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ActivityProfilesScreen(
          controller: _profiles!,
          onActivate: _activateProfile,
        ),
      ),
    );
  }

  Future<void> _startPreferences() async {
    if (!_preferencesStarted) {
      _preferencesStarted = true;
      await _globeController.initializePreferences(
        widget.preferencesRepository ??
            UserPreferencesRepository(_planningDatabase),
      );
    }
  }

  void _openAllTools() {
    if (_useDesktopWindowsPanels) {
      setState(() {
        _allToolsExpanded = true;
        _drawerOpen = true;
      });
    } else {
      setState(() => _allToolsExpanded = true);
      _scaffoldKey.currentState?.openDrawer();
    }
  }

  Future<void> _profileLayer(ActivityLayer layer) => switch (layer) {
    ActivityLayer.observations => _openObservations(),
    ActivityLayer.outdoor => _openMapLayers(
      initialTab: MapLayerTab.situational,
    ),
    ActivityLayer.airspace => _openMapLayers(initialTab: MapLayerTab.airspace),
    ActivityLayer.obstacles => _openMapLayers(
      initialTab: MapLayerTab.obstacles,
    ),
    ActivityLayer.avalanche => _openMapLayers(
      initialTab: MapLayerTab.situational,
    ),
    ActivityLayer.wind => _openWindSettings(),
    _ => _openMapLayers(),
  };

  Future<void> _profileAction(ActivityAction action) => _runCommand(() async {
    switch (action) {
      case ActivityAction.search:
        await _openCoordinatesDialog();
      case ActivityAction.layers:
        await _openMapLayers();
      case ActivityAction.location:
        await showGlobeLocationSettings(context, _globeController.location);
      case ActivityAction.ground:
        if (_globeController.navigationActive) {
          await _globeController.exitNavigation();
        } else if (_globeController.selectedPoint case final point?) {
          await _globeController.enterGroundView(
            latitude: point.latitude,
            longitude: point.longitude,
          );
        }
      case ActivityAction.simulation:
        await _openSimulation();
      case ActivityAction.weather:
        await _openWeather();
      case ActivityAction.terrain:
        await _showTerrainElevation();
      case ActivityAction.home:
        await _globeController.resetCamera();
    }
  });

  bool _cachedMaps = true, _cachedMapsReady = false;
  Future<void>? _cachedMapsLoad;

  Future<void> _loadCachedMaps() async {
    try {
      _cachedMaps = await BaseMapCachePreference(_planningDatabase).read();
    } catch (_) {
      // An unreadable setting must never start online tile requests.
      _cachedMaps = true;
    }
    if (mounted) setState(() => _cachedMapsReady = true);
  }

  int _mapCacheRevision = 0;
  OfflineRegion? _pendingOfflineRegion;
  bool _awaitOfflineRenderer = false;
  Future<void> _openData() async {
    await _cachedMapsLoad;
    if (!mounted) return;
    await _leaveGroundView();
    if (!mounted) return;
    final database = _planningDatabase;
    try {
      await _globeController.setRenderingPaused(true);
    } catch (_) {
      /* Offline preparation can proceed without a ready renderer. */
    }
    if (!mounted) return;
    try {
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => DataManagementScreen(
            database: database,
            latitude: _globeController.selectedPoint?.latitude ?? 46.8,
            longitude: _globeController.selectedPoint?.longitude ?? 8.3,
            cachedMaps: _cachedMaps,
            prepareOfflineSnapshots: (selected) async {
              final results = <String>[];
              for (final id in selected) {
                final OsintProvider<Object> provider = switch (id) {
                  'uas' => _globeController.uasProvider,
                  'obstacles' => _globeController.obstacles.provider,
                  _ => _globeController.avalanche.provider,
                };
                try {
                  await provider.fetch(forceRefresh: true);
                } catch (_) {
                  /* The provider retains and reports its previous snapshot. */
                }
                final status = provider.status;
                results.add(
                  '${switch (id) {
                    'uas' => 'UAS-Zonen',
                    'obstacles' => 'Vektorhindernisse',
                    _ => 'SLF-Bulletin',
                  }}: ${status.dataset == null
                      ? 'nicht verfügbar'
                      : status.error != null
                      ? 'vorheriger Datenstand; Aktualisierung fehlgeschlagen'
                      : status.cacheError != null
                      ? 'lokale Speicherung fehlgeschlagen; Offline-Verfügbarkeit nicht bestätigt'
                      : 'Datenstand lokal vorhanden; Gültigkeit separat prüfen'}',
                );
              }
              return results.join('\n');
            },
            onCachedMaps: (value) {
              if (mounted) setState(() => _cachedMaps = value);
            },
            onRegionsChanged: (region) {
              if (mounted) {
                setState(() {
                  _pendingOfflineRegion = region;
                  _awaitOfflineRenderer = true;
                  _mapCacheRevision++;
                });
              }
            },
            beforeRestore: () async {
              await _globeController.preferencesSettled;
              await _profiles?.settled;
            },
            onRestored: () async {
              _pendingProfileDefaults = null;
              await _globeController.retryLoadingPreferences();
              await _profiles?.load();
            },
          ),
        ),
      );
    } finally {
      if (mounted) {
        try {
          await _globeController.setRenderingPaused(false);
        } catch (_) {
          /* The requested state is restored when the renderer recovers. */
        }
      }
    }
  }

  bool _drawerOpen = false;

  bool get _useDesktopWindowsPanels => desktopGlobeInteractionEnabled;

  void _closeDesktopMenu() {
    if (!mounted) return;
    setState(() {
      _drawerOpen = false;
      _allToolsExpanded = false;
    });
  }

  void _toggleNavigationMenu(BuildContext context) {
    if (_useDesktopWindowsPanels) {
      setState(() {
        _drawerOpen = !_drawerOpen;
        if (!_drawerOpen) _allToolsExpanded = false;
      });
    } else {
      Scaffold.of(context).openDrawer();
    }
  }

  Future<void> _openPreflight() async {
    await _leaveGroundView();
    if (!mounted) return;
    final database = _planningDatabase;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(builder: (_) => PreflightScreen(database: database)),
    );
  }

  late final GlobeController _globeController =
      widget.globeController ?? GlobeController();
  FpvDatabase? _database;
  SpotRepository? _spotRepository;
  DroneRepository? _droneRepository;
  BatteryRepository? _batteryRepository;
  RadioEquipmentRepository? _radioEquipmentRepository;
  FlightPlanRepository? _flightPlanRepository;
  RouteLayersController? _routeLayers;
  bool _preferencesStarted = false;
  String? _lastGroundReason;
  String? _lastLocationMessage;
  String? _lastSimulationReason;
  String? _lastRecordingMessage;
  SimulationSettings get _simulationSettings =>
      _globeController.simulationSettings;
  bool _captureMode = false;
  bool _captureModeBusy = false;

  Future<void> _setCaptureMode(bool enabled) async {
    if (_captureModeBusy || !mounted || _captureMode == enabled) return;
    if (enabled && !_globeController.simulationActive) return;
    _captureModeBusy = true;
    try {
      await _globeController.setCaptureMode(enabled);
      if (mounted) {
        setState(() {
          _captureMode = enabled && _globeController.simulationActive;
          if (_captureMode) {
            _drawerOpen = false;
            _allToolsExpanded = false;
          }
        });
      }
    } catch (error) {
      if (mounted) {
        // Always let users recover Flutter controls if the bridge is lost.
        if (!enabled) setState(() => _captureMode = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Unable to change capture mode: $error')),
        );
      }
    } finally {
      _captureModeBusy = false;
    }
  }

  bool _recordingReviewOpen = false;
  static const _physicsValidationEnabled = bool.fromEnvironment(
    'FPV_PHYSICS_VALIDATION',
  );
  Timer? _physicsValidationTimer;
  Timer? _adaptiveThermalTimer;
  final _adaptiveResources = DeveloperDeviceResources();
  bool _adaptiveThermalBusy = false;
  void _syncAdaptiveThermalSampling() {
    final wants =
        mounted &&
        _globeController.isReady &&
        _globeController.simulationActive &&
        _simulationSettings.adaptiveRendering &&
        !_benchmark.active &&
        !_globeController.benchmarkActive;
    if (!wants) {
      _adaptiveThermalTimer?.cancel();
      _adaptiveThermalTimer = null;
      return;
    }
    if (_adaptiveThermalTimer != null) return;
    _adaptiveThermalTimer = Timer.periodic(
      const Duration(seconds: 5),
      (_) => unawaited(_sampleAdaptiveThermal()),
    );
    unawaited(_sampleAdaptiveThermal());
  }

  Future<void> _sampleAdaptiveThermal() async {
    if (_adaptiveThermalBusy) return;
    _adaptiveThermalBusy = true;
    try {
      final snapshot = await _adaptiveResources.sample(force: true);
      if (mounted &&
          _adaptiveThermalTimer != null &&
          !_benchmark.active &&
          !_globeController.benchmarkActive) {
        await _globeController.setAdaptiveThermalStatus(
          snapshot?['thermalStatus'] as int?,
        );
      }
    } catch (_) {
      /* diagnostic unavailability is not thermal pressure */
    } finally {
      _adaptiveThermalBusy = false;
    }
  }

  bool _physicsValidationBusy = false;
  bool _physicsValidationRunning = false;

  final _developerSample = ValueNotifier<Map<String, dynamic>?>(null);

  final _performanceRecording = DeveloperPerformanceRecording();
  late final _benchmark = DeveloperBenchmark(_globeController);

  Future<void> _quiesceBenchmarkProfiler() async {
    _physicsValidationTimer?.cancel();
    _physicsValidationTimer = null;
    final deadline = Stopwatch()..start();
    while (_physicsValidationBusy) {
      if (deadline.elapsed > const Duration(seconds: 20)) {
        throw StateError('Profiler is busy');
      }
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    await _globeController.scenePerformance(action: 'stop');
    _physicsValidationRunning = false;
    _developerSample.value = null;
  }

  String _streamingStallsLabel(Map stalls, bool german) {
    final total = stalls['total'];
    final turn = stalls['firstTurn'];
    if (total is! Map || turn is! Map) return '—';
    final count = total['over100Ms'];
    final peak = (total['maxGapMs'] as num?)?.round() ?? 0;
    final curve = (turn['maxGapMs'] as num?)?.round() ?? 0;
    return german
        ? '$count über 100 ms · Max. $peak ms · Erste Kurve $curve ms'
        : '$count over 100 ms · Max $peak ms · First turn $curve ms';
  }

  Future<void> _openBenchmark() async {
    if (!_globeController.developerMenusEnabled ||
        !mounted ||
        _benchmark.active) {
      return;
    }
    final german = Localizations.localeOf(context).languageCode == 'de';
    final navigator = Navigator.of(context);
    final home = ModalRoute.of(context);
    final platform = Theme.of(context).platform.name;
    final repository = _flightPlanRepository ??=
        widget.flightPlanRepository ?? FlightPlanRepository(_planningDatabase);
    final routes = await repository.watchFlightPlanSummaries().first;
    if (!mounted || !_globeController.developerMenusEnabled) return;
    int? selected = routes.firstOrNull?.id;
    var repetitions = 1;
    var matrixSelection = 0;
    var extrasProfile = 0;
    var rotationTest = false;
    var thermalControl = false;
    final choice = await showDialog<(int, int, int, int, bool, bool)>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, refresh) => AlertDialog(
          title: Text(
            german ? 'Automatisierte Benchmarks' : 'Automated benchmarks',
          ),
          content: SizedBox(
            width: 420,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    matrixSelection == 15
                        ? (german
                              ? 'Feste lokale 3D-Szene · identischer Kamerakurs · keine Route erforderlich. Vergleichbar über Plattformen, ohne Karten-Downloads.'
                              : 'Fixed local 3D scene, identical camera path, no saved route or map downloads required.')
                        : matrixSelection == 16
                        ? (german
                              ? 'Gleicher 180-km/h-Kurs ab dem Startpunkt einer gespeicherten Route. Misst den Einfluss jeder nativen 3D-Ebene auf Bildpausen.'
                              : 'Same 180 km/h course from a saved route start. Measures each native 3D layer contribution to frame gaps.')
                        : matrixSelection == 14
                        ? (german
                              ? 'Wähle eine gespeicherte Route für den Startpunkt. Vergleiche die Pausen über 100 ms und die längste Pause in der ersten Rechtskurve. Der langsamere Flug legt in derselben Zeit weniger Strecke zurück.'
                              : 'Choose a saved route for the starting point. Compare gaps over 100 ms and the longest gap in the first right turn. The slower flight covers less ground in the same time.')
                        : german
                        ? 'Wähle eine gespeicherte Route im Schweizer Gelände (mindestens 10 s). Gemessen werden die ersten 60 s, bei mehreren Wiederholungen die ersten 35 s. Alle Varianten verwenden dasselbe Grafikprofil, dieselbe Auflösung und den gleichen Kamerapfad.'
                        : 'Select a saved route in Swiss terrain (at least 10 s). Measure the first 60 s, or 35 s for multiple repetitions. All variants use the same graphics profile, resolution and camera path.',
                  ),
                  const SizedBox(height: 12),
                  Text(
                    matrixSelection == 15
                        ? '1280 × 720 · WebGL2 · MSAA ×1'
                        : (matrixSelection == 14 || matrixSelection == 16)
                        ? 'Balanced · ${german ? 'Profilauflösung' : 'profile resolution'} · ${_simulationSettings.physicsStepHz} Hz'
                        : '${_simulationSettings.graphicsProfile.name} · ${_simulationSettings.renderScale == null ? (german ? 'Profilauflösung' : 'profile resolution') : '${(_simulationSettings.renderScale! * 100).round()} %'} · ${_simulationSettings.physicsStepHz} Hz',
                  ),
                  if (matrixSelection != 15 && routes.isEmpty)
                    Text(
                      german
                          ? 'Erstelle oder importiere zuerst eine Flugroute.'
                          : 'Create or import a flight route first.',
                    )
                  else if (matrixSelection != 15)
                    DropdownButton<int>(
                      key: const ValueKey('benchmark-route'),
                      value: selected,
                      isExpanded: true,
                      items: [
                        for (final route in routes)
                          DropdownMenuItem(
                            value: route.id,
                            child: Text(
                              route.name,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                      ],
                      onChanged: (value) => refresh(() => selected = value),
                    ),
                  DropdownButton<int>(
                    key: const ValueKey('benchmark-matrix'),
                    value: matrixSelection,
                    isExpanded: true,
                    items: [
                      DropdownMenuItem(
                        value: 0,
                        child: Text(
                          german ? 'Layer / Funkanalyse' : 'Layers / radio',
                        ),
                      ),
                      DropdownMenuItem(
                        value: 1,
                        child: Text(
                          german
                              ? 'Structures: LOD / Cache / Pfeiler'
                              : 'Structures: LOD / cache / supports',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 2,
                        child: Text(
                          german
                              ? 'Infrastruktur: Tunnel / Hindernisse / Kollisionen'
                              : 'Infrastructure: tunnels / obstacles / collisions',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 3,
                        child: Text(
                          german
                              ? 'Brücken: Ersterkennung / Wiederholungsflug'
                              : 'Bridges: discovery / revisit',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 4,
                        child: Text(
                          german
                              ? 'Adaptives Rendering: A/B'
                              : 'Adaptive rendering: A/B',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 5,
                        child: Text(
                          german
                              ? 'Aktive Flugphysik: Profiling / Kollisionen'
                              : 'Active flight physics: profiling / collisions',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 6,
                        child: Text(
                          german
                              ? 'Acro: Physik / Kollisionsdiagnostik'
                              : 'Acro: physics / collision diagnostics',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 7,
                        child: Text(
                          german ? 'RF: 100 m bis 50 km' : 'RF: 100 m to 50 km',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 8,
                        child: Text(
                          german
                              ? 'RF: Live-Failsafe / Hold'
                              : 'RF: live failsafe / hold',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 9,
                        child: Text(
                          german
                              ? 'RF: GPS-Rescue-Aktivierung'
                              : 'RF: GPS Rescue activation',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 10,
                        child: Text(
                          german
                              ? 'RF: Kontinuierlicher Flug bis 10 km'
                              : 'RF: Continuous flight up to 10 km',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 12,
                        child: Text(
                          german
                              ? 'Acro: 180 km/h / native Kollisionen / RF'
                              : 'Acro: 180 km/h / native collisions / RF',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 15,
                        child: Text(
                          german
                              ? 'Plattformvergleich · Offline 720p'
                              : 'Cross-platform · offline 720p',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 16,
                        child: Text(
                          german
                              ? '3D-Layer · Freeze-Isolation (180 km/h)'
                              : '3D layers · stall isolation (180 km/h)',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 14,
                        child: Text(
                          german
                              ? 'Ruckler & Streaming · 72 / 180 km/h'
                              : 'Stalls & streaming · 72 / 180 km/h',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 13,
                        child: Text(
                          german
                              ? 'Urban: alle vier Grafikprofile'
                              : 'Urban: all four graphics profiles',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(
                        value: 11,
                        child: Text(
                          german
                              ? 'Thermal: Adaptives Rendering (3 km)'
                              : 'Thermal: Adaptive rendering (3 km)',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                    onChanged: (value) =>
                        refresh(() => matrixSelection = value ?? 0),
                  ),
                  Text(
                    german
                        ? 'Wiederholungen pro Variante'
                        : 'Repetitions per case',
                  ),
                  DropdownButton<int>(
                    value: repetitions,
                    items: const [
                      DropdownMenuItem(value: 1, child: Text('1')),
                      DropdownMenuItem(value: 2, child: Text('2')),
                      DropdownMenuItem(value: 3, child: Text('3')),
                    ],
                    onChanged: (value) =>
                        refresh(() => repetitions = value ?? 1),
                  ),
                  Text(
                    matrixSelection == 15
                        ? (german
                              ? '60 Aufwärm- und 180 Messframes pro Wiederholung. Render-Durchsatz inkl. GPU-Synchronisierung, nicht Bildschirm-FPS. Temperatur und Energiemodus soweit verfügbar protokolliert. Keine Aussage über RF, Physik oder Streaming.'
                              : '60 warmup and 180 measured frames per repetition. Render throughput including GPU synchronization, not display FPS. Thermal and power state recorded when available. Not an RF, physics or streaming test.')
                        : matrixSelection == 16
                        ? (german
                              ? '22 Diagnosevarianten: native Ebenen, Tunnel und Hindernisse getrennt, GPU-Zeitmessung aus, Nahsicht und Sprint separat bzw. kombiniert. Zusätzliche Vergleiche mit begrenzten Modellproben und ohne Modellproben bei weiterhin aktivierter Infrastruktur, vollständige Szene ohne GPU-Proben sowie Nahsicht + Sprint + sparsame Proben. Wiederholte Referenz. Eine Wiederholung reicht zum Start.'
                              : '22 diagnostic cases: independent native layers, tunnels and obstacles, GPU timer off, near horizon and Sprint separately and combined. Extra limited-probe and no-probe controls with infrastructure still enabled, full scene without GPU probes, and Near + Sprint + Limited. Repeated reference. Start with one repetition.')
                        : matrixSelection == 14
                        ? (german
                              ? '11 Varianten mit Aufwärm- und Messflug auf Balanced. Vergleicht Tempo, Fernsicht, Nachladen und GPU-Abfragen. Zwei Diagnoseflüge verzichten jeweils auf GPU-Modellabfragen oder drei 3D-Ebenen. Für den ersten Vergleich reicht eine Wiederholung.'
                              : '11 variants with a warmup and timed flight on Balanced. Compare speed, horizon, streaming and GPU probes. Two diagnostic passes omit model probes or three 3D layers. Start with one repetition.')
                        : matrixSelection == 13
                        ? (german
                              ? 'Vier vollständige Schnellflüge mit identischem Kurs, je Grafikprofil eine Aufwärmrunde und ein Messflug. Cachezustand bleibt dokumentiert.'
                              : 'Four full speed courses, one warmup and measured run per graphics profile. Cache state is recorded.')
                        : matrixSelection == 12
                        ? (german
                              ? 'Neun Physikszenarien: Schnellflug, Geländeflug und native Zielkontakte. Bis 150 s pro Flug. Zielsuche anhand verfügbarer Meshes; RF aktiv, automatische Rettung aus.'
                              : 'Nine physics scenarios: high-speed, terrain-following and native target contacts. Up to 150 s each. Resident mesh target search; RF active, automatic rescue off.')
                        : matrixSelection == 11
                        ? (german
                              ? 'Fünf identische 3-km-Physikflüge: fest, adaptiv 30/60/90/120 FPS. Abkühlphasen automatisch aktiv. Lange Laufzeit.'
                              : 'Five identical 3 km physics flights: fixed, adaptive 30/60/90/120 FPS. Automatic cooldown. Long runtime.')
                        : matrixSelection == 10
                        ? (german
                              ? 'Vier echte Physikflüge mit fester Bodenstation bis 10 km. Lange Laufzeit; zunächst eine Wiederholung verwenden.'
                              : 'Four actual physics flights with a fixed station up to 10 km. Long runtime; start with one repetition.')
                        : matrixSelection == 9
                        ? (german
                              ? 'Start in Entfernung zur simulierten Home-Position. Echte RF-Verdeckung, GPS-Rescue-Aktivierung und Steigphase; kein Nachweis einer vollständigen Rückkehr.'
                              : 'Air-start away from the simulated home. Live RF obstruction, GPS Rescue activation and climb; not a complete return-flight test.')
                        : matrixSelection == 8
                        ? (german
                              ? 'Acht Distanzen: echte Geländeabschattung und Failsafe-Hold. Keine künstlichen RF-Eingaben; Recovery wird separat geprüft.'
                              : 'Eight distances: live terrain obstruction and failsafe hold. No injected RF inputs; recovery is tested separately.')
                        : matrixSelection == 7
                        ? (german
                              ? 'Acht unabhängige RF-Distanzen mit versetzter Bodenstation. Geländeverdeckung und Recovery werden live validiert; kein Longrange-Transferflug.'
                              : 'Eight independent RF ranges using a remote ground station. Live terrain obstruction and recovery; no long-distance transit flight.')
                        : matrixSelection == 6
                        ? (german
                              ? 'Acht Acro-Varianten: Höhengewinn und Manöver, Terrain-Drop, gezielter Modellanflug, Geländekante und kontrollierter RF-Test. 50–60 s je Flug; Zielereignisse werden separat verifiziert.'
                              : 'Eight Acro cases: climb and maneuvers, terrain drop, targeted model approach, ridge passage and controlled RF test. 50–60 s per flight; target events are verified separately.')
                        : matrixSelection == 5
                        ? (german
                              ? 'Vier Varianten mit echter Advanced Physics im GPS-Modus: Detail-Profiling an/aus, Modellkollisionen an/aus. Die Route bestimmt Start und Ausrichtung; feste Steuerinputs bestimmen den Flug. Kein Kamerarotationstest.'
                              : 'Four cases with real Advanced Physics in GPS mode: detailed profiling on/off, model collisions on/off. Route provides spawn and heading; scripted controls determine the flight. No rotation test.')
                        : matrixSelection == 4
                        ? (german
                              ? 'Vier Varianten: fest/adaptiv, jeweils mit und ohne Modellkollisionen; Hindernismodelle an. Ziel-FPS und Qualitätsgrenzen aus den Simulationseinstellungen.'
                              : 'Four cases: fixed/adaptive, with and without model collisions; obstacle models on. Target FPS and quality limits from simulation settings.')
                        : matrixSelection == 3
                        ? (german
                              ? 'Ein Vergleichspaar pro Wiederholung: frisches Structures-Tileset, Erstüberflug und erneuter Flug mit erhaltenem Session-Cache. Tunnel und Hindernisse aus; HTTP-Cache bleibt erhalten.'
                              : 'One pair per repetition: fresh Structures tileset, first pass and revisit with retained session cache. Tunnels and obstacles off; HTTP cache retained.')
                        : matrixSelection == 2
                        ? (german
                              ? '7 Varianten, standardisierte Zusatzlayer je Fall. Modelle ergänzen Vektoren; Modellkollisionen sind beim Playback nur ein Konfigurationsvergleich.'
                              : '7 cases, standardized extras per case. Models add to vectors; playback only compares collision configuration.')
                        : matrixSelection == 1
                        ? (german
                              ? '12 Varianten. Structures wird je Variante neu initialisiert. Aufwärmrunde und Messflug werden getrennt ausgewertet; HTTP-Cache bleibt erhalten. SSE, Cache, Pfeiler (aus, eingefroren, nur Berechnung) und GPU-Zeitmessung werden einzeln variiert.'
                              : '12 cases. Recreate Structures per case; report warmup and measured pass separately; retain the HTTP cache. Vary SSE, cache, supports (off, frozen, compute only) and GPU timing separately.')
                        : (german
                              ? '6 Varianten, je eine Aufwärmrunde und ein Messflug. Cache bleibt erhalten. Messdaten lokal; JSON/CSV danach exportieren.'
                              : '6 cases, one warmup and one measured pass each. Caches retained. Local measurements; export JSON/CSV afterwards.'),
                  ),
                  if (matrixSelection < 2) ...[
                    Text(
                      german
                          ? 'Vergleichsprofil (FOV 100°, Neigung 0°)'
                          : 'Comparison profile (100° FOV, 0° tilt)',
                    ),
                    DropdownButton<int>(
                      isExpanded: true,
                      value: extrasProfile,
                      items: [
                        DropdownMenuItem(
                          value: 0,
                          child: Text(
                            german
                                ? 'Eigene Einstellungen'
                                : 'Current settings',
                          ),
                        ),
                        DropdownMenuItem(
                          value: 1,
                          child: Text(
                            german
                                ? 'Tunnel / Hindernisse aus'
                                : 'Tunnels / obstacles off',
                          ),
                        ),
                        DropdownMenuItem(
                          value: 2,
                          child: Text(
                            german
                                ? '3D-Tunnel / Hindernismodelle an'
                                : '3D tunnels / obstacle models on',
                          ),
                        ),
                        DropdownMenuItem(
                          value: 3,
                          child: Text(
                            german ? 'Nur 3D-Tunnel' : '3D tunnels only',
                          ),
                        ),
                        DropdownMenuItem(
                          value: 4,
                          child: Text(
                            german
                                ? 'Nur Hindernismodelle'
                                : 'Obstacle models only',
                          ),
                        ),
                      ],
                      onChanged: (value) =>
                          refresh(() => extrasProfile = value ?? 0),
                    ),
                  ],
                  if (matrixSelection != 15)
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      value: matrixSelection == 11 || thermalControl,
                      title: Text(
                        german
                            ? 'Thermisch kontrolliert messen'
                            : 'Thermally controlled measurements',
                      ),
                      subtitle: Text(
                        german
                            ? 'Bei Thermal Status > 1 vor jeder Variante und vor aktiven Physik-Messflügen bis zu 3 Minuten abkühlen lassen. Heiße Messungen werden gekennzeichnet.'
                            : 'Wait up to 3 minutes before each case and before measured active-physics passes when thermal status exceeds 1. Hot measurements are flagged.',
                      ),
                      onChanged: matrixSelection == 11
                          ? null
                          : (value) =>
                                refresh(() => thermalControl = value ?? false),
                    ),
                  if (matrixSelection < 5)
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      value: rotationTest,
                      title: Text(
                        german
                            ? 'Stationären Kamerarotationstest ergänzen'
                            : 'Include stationary camera rotation test',
                      ),
                      onChanged: (value) =>
                          refresh(() => rotationTest = value ?? false),
                    ),
                  if (_benchmark.status != 'idle') ...[
                    const SizedBox(height: 12),
                    Text(
                      '${_benchmark.status} · ${_benchmark.recording.count} ${german ? 'Messungen' : 'samples'}',
                    ),
                    if (_benchmark.error != null) Text(_benchmark.error!),
                    if (_benchmark.checkpointFailures > 0)
                      Text(
                        german
                            ? 'Zwischensicherungsfehler: ${_benchmark.checkpointFailures}'
                            : 'Checkpoint failures: ${_benchmark.checkpointFailures}',
                      ),
                    for (final run in _benchmark.runs) ...[
                      Text(
                        '${run['case']} #${run['repetition']}: ${run['status']} (${run['sampleCount'] ?? 0}) · ${(run['medianFps'] as num?)?.toStringAsFixed(1) ?? '—'} ${run['measurementKind'] == 'fixed-renderer-throughput' ? (german ? 'Render+Finish/s (synthetisch)' : 'render+finish/s (synthetic)') : 'FPS'}',
                      ),
                      if (run['fixedReference'] case final Map reference)
                        if (reference['wallFps'] case final num wallFps)
                          Text(
                            '${wallFps.toStringAsFixed(1)} ${german ? 'Frames/s inkl. Wartezeit (kein Anzeige-FPS)' : 'frames/s including yields (not display FPS)'}',
                          ),
                      if (run['targetKmh'] != null && run['frameStalls'] is Map)
                        Text(
                          _streamingStallsLabel(
                            run['frameStalls'] as Map,
                            german,
                          ),
                        ),
                    ],
                    Wrap(
                      children: [
                        for (final format in [
                          'JSON',
                          if (DeveloperPerformanceRecording.checkpointSupported)
                            'JSON.GZ',
                          'CSV',
                        ])
                          TextButton(
                            onPressed: _benchmark.recording.count == 0
                                ? null
                                : () async {
                                    try {
                                      await _benchmark.recording.save(
                                        csv: format == 'CSV',
                                        compressed: format == 'JSON.GZ',
                                      );
                                    } catch (_) {
                                      if (context.mounted) {
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                              SnackBar(
                                                content: Text(
                                                  german
                                                      ? 'Export fehlgeschlagen'
                                                      : 'Export failed',
                                                ),
                                              ),
                                            );
                                      }
                                    }
                                  },
                            child: Text(format),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () {
                Navigator.pop(dialogContext);
                unawaited(_importBenchmarkRfPackage());
              },
              child: Text(
                german ? 'RF-Paket importieren' : 'Import RF package',
              ),
            ),
            TextButton(
              onPressed: _benchmark.runs.isEmpty
                  ? null
                  : () async {
                      try {
                        await DeveloperPerformanceRecording.saveRfPackage(
                          _benchmark.exportRfPackage(),
                        );
                      } catch (_) {
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                german
                                    ? 'RF-Export fehlgeschlagen'
                                    : 'RF export failed',
                              ),
                            ),
                          );
                        }
                      }
                    },
              child: Text(
                german ? 'RF-Paket exportieren' : 'Export RF package',
              ),
            ),
            TextButton(
              onPressed: () {
                Navigator.pop(dialogContext);
                unawaited(_compareBenchmarkExports());
              },
              child: Text(
                german ? 'JSON / GZIP vergleichen' : 'Compare JSON / GZIP',
              ),
            ),
            if (DeveloperPerformanceRecording.checkpointSupported)
              TextButton(
                onPressed: () async {
                  try {
                    final saved =
                        await DeveloperPerformanceRecording.exportCheckpoint();
                    if (!saved && context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            german
                                ? 'Keine Sicherung exportiert'
                                : 'No checkpoint exported',
                          ),
                        ),
                      );
                    }
                  } catch (_) {
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            german
                                ? 'Sicherungsexport fehlgeschlagen'
                                : 'Checkpoint export failed',
                          ),
                        ),
                      );
                    }
                  }
                },
                child: Text(
                  german
                      ? 'Letzte Sicherung exportieren'
                      : 'Export last checkpoint',
                ),
              ),
            if (DeveloperPerformanceRecording.checkpointSupported)
              TextButton(
                onPressed: () async {
                  try {
                    await DeveloperPerformanceRecording.clearCheckpoint();
                  } catch (_) {
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            german
                                ? 'Sicherung konnte nicht gelöscht werden'
                                : 'Checkpoint deletion failed',
                          ),
                        ),
                      );
                    }
                  }
                },
                child: Text(german ? 'Sicherung löschen' : 'Delete checkpoint'),
              ),
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: Text(german ? 'Schließen' : 'Close'),
            ),
            FilledButton(
              key: const ValueKey('benchmark-start'),
              onPressed:
                  (selected == null && matrixSelection != 15) || home == null
                  ? null
                  : () => Navigator.pop(dialogContext, (
                      selected ?? -1,
                      repetitions,
                      matrixSelection,
                      extrasProfile,
                      rotationTest,
                      thermalControl,
                    )),
              child: Text(german ? 'Benchmark starten' : 'Start benchmark'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || choice == null || !_globeController.developerMenusEnabled) {
      return;
    }
    if (_performanceRecording.active ||
        _globeController.navigationActive ||
        _globeController.simulationPending ||
        _globeController.groundViewPending) {
      throw StateError(
        'Stop the current flight or performance recording first',
      );
    }
    final route = choice.$3 == 15 ? null : await repository.getRoute(choice.$1);
    if (!mounted ||
        (route == null && choice.$3 != 15) ||
        !_globeController.developerMenusEnabled) {
      return;
    }
    navigator.popUntil((r) => r == home);
    if (_drawerOpen) {
      if (!_useDesktopWindowsPanels) {
        _scaffoldKey.currentState?.closeDrawer();
      }
      setState(() {
        _drawerOpen = false;
        _allToolsExpanded = false;
      });
    }
    // Do not measure an obscured WebView while the settings route animates out.
    await Future<void>.delayed(const Duration(milliseconds: 500));
    if (!mounted || !_globeController.developerMenusEnabled) return;
    try {
      final operation = choice.$3 == 15
          ? _benchmark.runFixedReference(
              repetitions: choice.$2,
              platform: kIsWeb ? 'web/$platform' : platform,
              quiesceProfiler: _quiesceBenchmarkProfiler,
            )
          : _benchmark.run(
              route!,
              _simulationSettings,
              repetitions: choice.$2,
              structureTuning: choice.$3 == 1,
              infrastructureTuning: choice.$3 == 2,
              discoveryTuning: choice.$3 == 3,
              adaptiveTuning: choice.$3 == 4,
              physicsTuning: choice.$3 >= 5,
              acroPhysics: choice.$3 >= 6,
              rfDistances: choice.$3 == 7,
              rfFailsafe: choice.$3 == 8,
              rfRescue: choice.$3 == 9,
              rfContinuous: choice.$3 == 10,
              thermalAdaptive: choice.$3 == 11,
              speedAcro: choice.$3 == 12 || choice.$3 == 13,
              urbanStreaming: choice.$3 == 13,
              streamingStudy: choice.$3 == 14,
              nativeLayerStudy: choice.$3 == 16,
              standardizeExtras: choice.$4 != 0,
              benchmarkTunnels: choice.$4 == 2 || choice.$4 == 3,
              benchmarkObstacles: choice.$4 == 2 || choice.$4 == 4,
              rotationTest: choice.$5,
              thermalControl: choice.$6,
              platform: platform,
              quiesceProfiler: _quiesceBenchmarkProfiler,
            );
      setState(() {});
      await operation;
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              german
                  ? 'Benchmark konnte nicht gestartet werden.'
                  : 'Unable to start benchmark.',
            ),
          ),
        );
      }
    } finally {
      if (mounted) {
        _syncPerformanceSampling();
        setState(() {});
        if (_globeController.developerMenusEnabled) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                german
                    ? 'Benchmark: ${_benchmark.status}. Export in den Entwickleroptionen.'
                    : 'Benchmark: ${_benchmark.status}. Export in developer options.',
              ),
            ),
          );
        }
      }
    }
  }

  Widget _benchmarkControls() => ListenableBuilder(
    listenable: _benchmark,
    builder: (context, _) {
      if (!_benchmark.active) return const SizedBox.shrink();
      final german = Localizations.localeOf(context).languageCode == 'de';
      return PointerInterceptor(
        child: Stack(
          children: [
            const Positioned.fill(child: ModalBarrier(dismissible: false)),
            Align(
              alignment: Alignment.topCenter,
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(8),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        'Benchmark ${_benchmark.runIndex}/${_benchmark.runCount} · ${_benchmark.status}',
                      ),
                      SizedBox(
                        width: 220,
                        child: LinearProgressIndicator(
                          value: _benchmark.progress,
                        ),
                      ),
                      Text(
                        '${_benchmark.recording.count} / ${_benchmark.recording.sampleLimit} ${german ? 'Messungen' : 'samples'}',
                      ),
                      TextButton(
                        onPressed: _benchmark.cancel,
                        child: Text(german ? 'Abbrechen' : 'Cancel'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      );
    },
  );

  bool get _wantsPerformanceSample =>
      _globeController.developerMenusEnabled &&
      !_globeController.benchmarkActive &&
      !_benchmark.active &&
      (_globeController.developerOverlayEnabled ||
          _performanceRecording.active ||
          (_physicsValidationEnabled && _globeController.simulationActive));

  Future<void> _importBenchmarkRfPackage() async {
    if (!mounted ||
        _benchmark.active ||
        !_globeController.developerMenusEnabled) {
      return;
    }
    final german = Localizations.localeOf(context).languageCode == 'de';
    try {
      final file = await openFile(
        acceptedTypeGroups: const [
          XTypeGroup(
            label: 'RF JSON',
            extensions: ['json'],
            mimeTypes: ['application/json', 'application/octet-stream'],
            uniformTypeIdentifiers: ['public.json'],
          ),
        ],
      );
      if (file == null) return;
      if (await file.length() > 1024 * 1024) {
        throw const FormatException('RF package too large');
      }
      _benchmark.importRfPackage(await file.readAsString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              '${_benchmark.portableRfHints.length} ${german ? 'RF-Kandidaten importiert' : 'RF candidates imported'}',
            ),
          ),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(german ? 'RF-Paket ungültig' : 'Invalid RF package'),
          ),
        );
      }
    }
  }

  Future<void> _compareBenchmarkExports() async {
    if (!_globeController.developerMenusEnabled ||
        _benchmark.active ||
        !mounted) {
      return;
    }
    final german = Localizations.localeOf(context).languageCode == 'de';
    try {
      // Select the baseline separately: multi-select order is platform-dependent.
      const groups = [
        XTypeGroup(
          label: 'FPVManager JSON / GZIP',
          extensions: ['json', 'gz'],
          mimeTypes: [
            'application/json',
            'application/gzip',
            'application/octet-stream',
          ],
          uniformTypeIdentifiers: ['public.json', 'org.gnu.gnu-zip-archive'],
        ),
      ];
      final baseline = await openFile(
        acceptedTypeGroups: groups,
        confirmButtonText: german ? 'Baseline wählen' : 'Select baseline',
      );
      if (baseline == null) return;
      final candidates = await openFiles(
        acceptedTypeGroups: groups,
        confirmButtonText: german ? 'Vergleiche wählen' : 'Select candidates',
      );
      if (candidates.isEmpty) return;
      if (candidates.length > 3) {
        throw const FormatException('Maximum three candidates');
      }
      final reports = <Map<String, dynamic>>[];
      for (final file in [baseline, ...candidates]) {
        if (await file.length() > benchmarkComparisonMaxBytes) {
          throw const FormatException('Benchmark too large');
        }
        reports.add(
          await compute(
            parseBenchmarkBytesForComparison,
            await file.readAsBytes(),
          ),
        );
      }
      final report = await compute(compareBenchmarkReports, reports);
      if (!mounted) return;
      final comparisons = report['comparisons'] as List;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(german ? 'Benchmark-Vergleich' : 'Benchmark comparison'),
          content: SizedBox(
            width: 600,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    german
                        ? 'Performance-Regressionen nur bei vergleichbaren Bedingungen; Unterschiede sind kein Kausalitätsnachweis.'
                        : 'Performance regressions require equivalent conditions; differences do not establish causation.',
                  ),
                  for (final comparison in comparisons) ...[
                    const Divider(),
                    Text(
                      '${comparison['baselineVersion']} → ${comparison['candidateVersion']}'
                      '${comparison['fixedWorkload'] == true ? " · ${comparison['baselinePlatform']} → ${comparison['candidatePlatform']}" : ""}',
                    ),
                    for (final row in comparison['cases'] as List)
                      if (comparison['fixedWorkload'] == true) ...[
                        Text(
                          '${row['case']}: ${row['comparableRepetitions']} ${german ? 'vergleichbare Wiederholungen' : 'comparable repetitions'}',
                        ),
                        if (row['metrics']['throughputFps']
                            case final Map throughput)
                          Text(
                            '${(throughput['beforeMedian'] as num).toStringAsFixed(1)} → ${(throughput['afterMedian'] as num).toStringAsFixed(1)} Render+Finish/s · ${(throughput['deltaPercent'] as num).toStringAsFixed(1)} %',
                          ),
                        if (row['metrics']['p95RenderMs'] case final Map tail)
                          Text(
                            'P95: ${(tail['beforeMedian'] as num).toStringAsFixed(2)} → ${(tail['afterMedian'] as num).toStringAsFixed(2)} ms',
                          ),
                      ] else
                        Text(
                          '${row['case']}: ${row['comparableRepetitions']} ${german ? 'vergleichbare Wiederholungen' : 'comparable repetitions'} · ${row['metrics']['medianFps'] ?? '—'}',
                        ),
                    for (final row in comparison['runs'] as List)
                      if (row['functionalRegression'] == true)
                        Text(
                          '${row['key']}: ${german ? 'funktionale Regression' : 'functional regression'}',
                        ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () async {
                await Clipboard.setData(
                  ClipboardData(
                    text: const JsonEncoder.withIndent('  ').convert(report),
                  ),
                );
              },
              child: Text(german ? 'JSON kopieren' : 'Copy JSON'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(german ? 'Schließen' : 'Close'),
            ),
          ],
        ),
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              german
                  ? 'Benchmark-Vergleich fehlgeschlagen.'
                  : 'Benchmark comparison failed.',
            ),
          ),
        );
      }
    }
  }

  Future<void> _openPerformanceRecording() async {
    if (!_globeController.developerMenusEnabled ||
        !mounted ||
        _benchmark.active) {
      return;
    }
    final german = Localizations.localeOf(context).languageCode == 'de';
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          german ? 'Performance-Aufzeichnung' : 'Performance recording',
        ),
        content: Text(
          german
              ? '${_performanceRecording.count}/600 Messungen · lokal, 1/s. Start ersetzt die vorige Aufzeichnung.'
              : '${_performanceRecording.count}/600 samples · local, 1/s. Start replaces the previous recording.',
        ),
        actions: [
          TextButton(
            onPressed: () {
              if (_performanceRecording.active) {
                _performanceRecording.stop();
              } else {
                _performanceRecording.start();
              }
              _syncPerformanceSampling();
              Navigator.pop(context);
            },
            child: Text(_performanceRecording.active ? 'Stop' : 'Start'),
          ),
          for (final csv in [false, true])
            TextButton(
              onPressed:
                  !_performanceRecording.active &&
                      _performanceRecording.count > 0
                  ? () async {
                      try {
                        await _performanceRecording.save(csv: csv);
                      } catch (_) {
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                german
                                    ? 'Export fehlgeschlagen'
                                    : 'Export failed',
                              ),
                            ),
                          );
                        }
                      }
                    }
                  : null,
              child: Text(csv ? 'CSV' : 'JSON'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(german ? 'Schließen' : 'Close'),
          ),
        ],
      ),
    );
  }

  void _syncPerformanceSampling() {
    if (!mounted) return;
    _syncAdaptiveThermalSampling();
    if (!_globeController.developerMenusEnabled) {
      _performanceRecording.clear();
      if (_benchmark.active) {
        _benchmark.cancel();
      } else if (_benchmark.status != 'idle') {
        _benchmark.recording.clear();
        _benchmark.runs.clear();
        _benchmark.status = 'idle';
        _benchmark.error = null;
      }
    }
    if (_globeController.benchmarkActive || _benchmark.active) {
      _physicsValidationTimer?.cancel();
      _physicsValidationTimer = null;
      return;
    }
    if (!_globeController.developerOverlayEnabled &&
        _developerSample.value != null) {
      _developerSample.value = null;
    }
    if (!_wantsPerformanceSample) {
      _physicsValidationTimer?.cancel();
      _physicsValidationTimer = null;
      if (_physicsValidationRunning) unawaited(_samplePhysicsValidation());
      return;
    }
    if (_physicsValidationTimer == null) {
      _physicsValidationTimer = Timer.periodic(
        const Duration(seconds: 1),
        (_) => unawaited(_samplePhysicsValidation()),
      );
      unawaited(_samplePhysicsValidation());
    }
  }

  Future<void> _samplePhysicsValidation() async {
    if (!mounted ||
        _physicsValidationBusy ||
        _globeController.benchmarkActive ||
        _benchmark.active) {
      return;
    }
    if (!_globeController.isReady) {
      _physicsValidationRunning = false;
      if (_developerSample.value != null) _developerSample.value = null;
      return;
    }
    _physicsValidationBusy = true;
    var stopFailed = false;
    try {
      if (!_wantsPerformanceSample) {
        if (_physicsValidationRunning) {
          await _globeController.scenePerformance(action: 'stop');
          _physicsValidationRunning = false;
        }
        return;
      }
      // Start is idempotent and also recovers a reloaded renderer. There is
      // never a per-frame bridge message or a second concurrent poll.
      // Remember the possible active profiler even if the reply times out.
      _physicsValidationRunning = true;
      final scene = await _globeController.scenePerformance(action: 'start');
      if (!mounted || !_wantsPerformanceSample) return;
      if (_globeController.developerOverlayEnabled ||
          _performanceRecording.active) {
        final rf = _globeController.liveRadio.diagnostics;
        final sample = <String, dynamic>{
          ...scene,
          'terrainState': _globeController.terrainState.name,
          'terrainWarning': _globeController.terrainResourceWarning,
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
              'attempts',
              'successes',
              'queued',
              'validSamples',
              'samples',
              'error',
              'errorDetail',
            ])
              key: rf[key],
          },
        };
        if (_globeController.developerOverlayEnabled) {
          _developerSample.value = sample;
        }
        if (_performanceRecording.active) {
          _performanceRecording.add(sample, {
            'platform': Theme.of(context).platform.name,
            'graphicsProfile':
                (_globeController.simulationActive
                        ? _globeController.simulationGraphicsProfile ??
                              _simulationSettings.graphicsProfile
                        : _simulationSettings.graphicsProfile)
                    .name,
            'physicsHz': _simulationSettings.physicsStepHz,
            'applicationVersion': sceneryApplicationVersion,
            'applicationBuildNumber': applicationBuildNumber,
          });
          if (!_performanceRecording.active) _syncPerformanceSampling();
        }
      }
      if (_physicsValidationEnabled &&
          _globeController.developerMenusEnabled &&
          _globeController.simulationActive) {
        final physics = await _globeController.flightPhysicsDiagnostics();
        if (!mounted) return;
        debugPrint(
          '[FPV physics validation] ${jsonEncode({'physics': physics, 'scene': scene})}',
        );
      }
    } catch (_) {
      stopFailed = !_wantsPerformanceSample;
      // Renderer reloads can interrupt a sample. Never interrupt a flight.
      if (!_globeController.isReady) _physicsValidationRunning = false;
      if (mounted && _developerSample.value != null) {
        _developerSample.value = null;
      }
    } finally {
      _physicsValidationBusy = false;
      if (mounted &&
          !stopFailed &&
          !_wantsPerformanceSample &&
          _physicsValidationRunning &&
          !_globeController.benchmarkActive &&
          !_benchmark.active) {
        unawaited(_samplePhysicsValidation());
      }
    }
  }

  void _recordingReviewHandler() => unawaited(_openRecordingReview());
  Future<void> _openRecordingReview() async {
    if (_recordingReviewOpen ||
        !mounted ||
        !_globeController.recording.hasSamples ||
        _globeController.recording.busy) {
      return;
    }
    _recordingReviewOpen = true;
    try {
      if (_globeController.recording.running) {
        await _runCommand(() => _globeController.recording.control('stop'));
      }
      if (!mounted || !_globeController.recording.hasSamples) return;
      final flight = _globeController.recording.snapshot();
      final repository = _flightPlanRepository ??=
          widget.flightPlanRepository ??
          FlightPlanRepository(_planningDatabase);
      final routeId = await showFlightRecordingReview(
        context,
        flight: flight,
        repository: repository,
        onDiscard: _globeController.discardFlightRecording,
      );
      if (!mounted || routeId == null) return;
      if (_globeController.recording.id == flight.id) {
        await _runCommand(_globeController.discardFlightRecording);
      }
      await _leaveGroundView();
      if (!mounted) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => RouteEditorScreen(
            routeId: routeId,
            repository: repository,
            cachedMaps: _cachedMaps,
            spots: _spotRepository ??=
                widget.spotRepository ?? SpotRepository(_planningDatabase),
            obstacleProvider: _globeController.obstacles.provider,
            uasProvider: _globeController.uasProvider,
            preferencesRepository:
                widget.preferencesRepository ??
                UserPreferencesRepository(_planningDatabase),
          ),
        ),
      );
      if (mounted) await _globeController.retryLoadingPreferences();
    } finally {
      _recordingReviewOpen = false;
    }
  }

  int _lastSituationalRevision = 0;
  Future<void> _openMobility({int? initialSpotId, int initialTab = 0}) async {
    await _leaveGroundView();
    if (!mounted) return;
    final database = _planningDatabase;
    final point = _globeController.selectedPoint;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => MobilityScreen(
          cachedMaps: _cachedMaps,
          initialTab: initialTab,
          spots: _spotRepository ??=
              widget.spotRepository ?? SpotRepository(database),
          preferences: MobilityPreferences(database),
          globe: _globeController,
          initialSpotId: initialSpotId ?? _globeController.selectedSpotId,
          initialCenter: point == null
              ? null
              : MobilityPoint(point.latitude, point.longitude),
        ),
      ),
    );
  }

  Future<void> _openSettings({AppSettingsSection? section}) async {
    if (!_preferencesStarted) {
      _preferencesStarted = true;
      unawaited(
        _globeController.initializePreferences(
          widget.preferencesRepository ??
              UserPreferencesRepository(_planningDatabase),
        ),
      );
    }
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => AppSettingsScreen(
          globe: _globeController,
          section: section,
          onFlightSettings: () => _openSimulation(configureOnly: true),
          onPerformanceRecording: _openPerformanceRecording,
          onBenchmark: _openBenchmark,
          onWeather: _openWeather,
          onTraffic: () => _openMobility(initialTab: 2),
          onAirspace: () => _openMapLayers(initialTab: MapLayerTab.airspace),
          onData: _openData,
          onProfiles: _openProfiles,
          onMapLayers: _openMapLayers,
          onLanguageSelected: widget.onLanguageChanged == null
              ? null
              : _saveLanguage,
        ),
      ),
    );
  }

  Future<void> _openSimulation({bool configureOnly = false}) async {
    await _globeController.initializePreferences(
      widget.preferencesRepository ??
          UserPreferencesRepository(_planningDatabase),
    );
    if (!mounted || !_globeController.canEditPreferences) return;
    final spot = _spotsById[_globeController.selectedSpotId],
        point = _globeController.selectedPoint;
    final settings = await showSimulationSettings(
      context,
      repository: _droneRepository ??=
          widget.droneRepository ?? DroneRepository(_planningDatabase),
      batteryRepository: _batteryRepository ??=
          widget.batteryRepository ?? BatteryRepository(_planningDatabase),
      initial: _simulationSettings,
      hasSelection: spot != null || point != null,
      configureOnly: configureOnly,
      windControls: WindControlsLauncher(globe: _globeController, flight: true),
      radioControls: LiveRadioLauncher(
        globe: _globeController,
        equipment: _radioEquipmentRepository ??=
            widget.radioEquipmentRepository ??
            RadioEquipmentRepository(_planningDatabase),
        spots: _spotRepository ??=
            widget.spotRepository ?? SpotRepository(_planningDatabase),
      ),
    );
    if (settings == null || !mounted) return;
    await _globeController.setSimulationSettings(settings);
    if (configureOnly) return;
    await _runCommand(
      () => _globeController.enterSimulation(
        settings,
        latitude: spot?.latitude ?? point?.latitude,
        longitude: spot?.longitude ?? point?.longitude,
      ),
    );
  }

  StreamSubscription<List<SpotMapEntry>>? _spotsSubscription;
  AppLifecycleListener? _windLifecycle;
  bool _windSheetOpen = false;
  bool _radioSheetOpen = false;
  void _radioRequestHandler() => unawaited(_openRadioPreview());
  Future<void> _openRadioPreview() async {
    if (!mounted || _radioSheetOpen) return;
    _radioSheetOpen = true;
    try {
      await showLiveRadioSettings(
        context,
        _globeController,
        equipment: _radioEquipmentRepository ??=
            widget.radioEquipmentRepository ??
            RadioEquipmentRepository(_planningDatabase),
        spots: _spotRepository ??=
            widget.spotRepository ?? SpotRepository(_planningDatabase),
      );
    } finally {
      _radioSheetOpen = false;
    }
  }

  void _windRequestHandler() => unawaited(_openWindSettings());
  Future<void> _openWindSettings() async {
    if (!mounted || _windSheetOpen) return;
    _windSheetOpen = true;
    try {
      await showWindSettings(context, _globeController);
    } finally {
      _windSheetOpen = false;
    }
  }

  Map<int, SpotMapEntry> _spotsById = const {};

  Future<void> _runCommand(Future<void> Function() command) async {
    try {
      await command();
    } catch (error) {
      if (!mounted) return;

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.localizedWithArgs("Map error: {0}", [
              error,
            ], (l10n, value) => l10n.homeMapError05472eae(value(0))),
          ),
        ),
      );
    }
  }

  Future<void> _openMapLayers({MapLayerTab initialTab = MapLayerTab.map}) {
    final routes = _routeLayers ??= RouteLayersController(
      repository: _flightPlanRepository ??=
          widget.flightPlanRepository ??
          FlightPlanRepository(_planningDatabase),
      globe: _globeController,
    );
    return showMapPanel<void>(
      context,
      builder: (context) => MapLayersSheet(
        initialTab: initialTab,
        controller: _globeController,
        onOpenSettings: () {
          Navigator.pop(context);
          unawaited(_openSettings());
        },
        routeControls: RouteLayersSection(controller: routes),
        situationalControls: SituationalLayersSection(
          globe: _globeController,
          onOpen: () {
            Navigator.pop(context);
            unawaited(_openMobility());
          },
        ),
      ),
    );
  }

  Future<void> _openMapStatus() => showMapPanel<void>(
    context,
    builder: (context) => HomeMapStatusSheet(
      controller: _globeController,
      cachedMaps: _cachedMaps,
      onLayers: (tab) {
        Navigator.pop(context);
        unawaited(_openMapLayers(initialTab: tab));
      },
    ),
  );

  Future<void> _openSpots() async {
    await _leaveGroundView();
    if (!mounted) return;
    _startSpotSynchronization();

    final repository = _spotRepository!;

    final point = _globeController.selectedUasZone == null
        ? _globeController.selectedPoint
        : null;

    final spot = await Navigator.of(context).push<Spot>(
      MaterialPageRoute(
        builder: (context) => SpotsScreen(
          title: _profiles?.selected == null
              ? 'FPV Spots'
              : 'Gespeicherte Orte',
          repository: repository,
          initialLatitude: point?.latitude,
          initialLongitude: point?.longitude,
          onRoadRoute: (id) => _openMobility(initialSpotId: id),
        ),
      ),
    );

    if (!mounted || spot == null) return;

    await _runCommand(
      () => _globeController.focusSpot(
        latitude: spot.latitude,
        longitude: spot.longitude,
        rangeMeters: 300,
      ),
    );
  }

  Future<void> _openWeather() async {
    await _leaveGroundView();
    if (!mounted) return;
    final database = _planningDatabase;
    final spotRepository = _spotRepository ??=
        widget.spotRepository ?? SpotRepository(database);
    final droneRepository = _droneRepository ??=
        widget.droneRepository ?? DroneRepository(database);
    final point = _globeController.selectedPoint;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => WeatherScreen(
          spots: spotRepository,
          drones: droneRepository,
          globe: _globeController,
          preferences: WeatherPreferencesRepository(database),
          initialLatitude: point?.latitude,
          initialLongitude: point?.longitude,
        ),
      ),
    );
  }

  Future<void> _openDrones() async {
    await _leaveGroundView();
    if (!mounted) return;
    final repository = _droneRepository ??=
        widget.droneRepository ?? DroneRepository(_planningDatabase);
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => DronesScreen(repository: repository),
      ),
    );
  }

  Future<void> _openBatteries() async {
    await _leaveGroundView();
    if (!mounted) return;
    final repository = _batteryRepository ??=
        widget.batteryRepository ?? BatteryRepository(_planningDatabase);
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => BatteriesScreen(repository: repository),
      ),
    );
  }

  Future<void> _openRadioEquipment() async {
    await _leaveGroundView();
    if (!mounted) return;
    final repository = _radioEquipmentRepository ??=
        widget.radioEquipmentRepository ??
        RadioEquipmentRepository(_planningDatabase);
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => RadioEquipmentScreen(repository: repository),
      ),
    );
  }

  Future<void> _openCoordinatesDialog() async {
    final result = await showDialog<RoadDestination>(
      context: context,
      builder: (context) => const CoordinatesDialog(),
    );

    if (result == null || !mounted) return;

    await _runCommand(
      () => _globeController.selectSearchDestination(
        name: result.name,
        latitude: result.point.latitude,
        longitude: result.point.longitude,
      ),
    );
  }

  Future<void> _leaveGroundView() async {
    if (_globeController.groundViewActive ||
        _globeController.groundViewPending ||
        _globeController.simulationActive ||
        _globeController.simulationPending) {
      await _runCommand(_globeController.exitNavigation);
    }
  }

  Future<void> _openRoutes() async {
    await _leaveGroundView();
    if (!mounted) return;
    final repository = _flightPlanRepository ??=
        widget.flightPlanRepository ?? FlightPlanRepository(_planningDatabase);
    final playbackId = await Navigator.of(context).push<int>(
      MaterialPageRoute(
        builder: (context) => FlightRoutesScreen(
          cachedMaps: _cachedMaps,
          repository: repository,
          spots: _spotRepository ??=
              widget.spotRepository ?? SpotRepository(_planningDatabase),
          obstacleProvider: _globeController.obstacles.provider,
          uasProvider: _globeController.uasProvider,
          preferencesRepository:
              widget.preferencesRepository ??
              UserPreferencesRepository(_planningDatabase),
        ),
      ),
    );
    if (mounted) await _globeController.retryLoadingPreferences();
    if (!mounted || playbackId == null) return;
    await _runCommand(() async {
      final route = await repository.getRoute(playbackId);
      if (route == null) {
        throw StateError('The selected route no longer exists');
      }
      await _globeController.startRoutePlayback(route, _simulationSettings);
    });
  }

  Future<void> _openSpotDetails(int id) async {
    final spot = await Navigator.of(context).push<Spot>(
      MaterialPageRoute(
        builder: (context) => SpotDetailsScreen(
          repository: _spotRepository!,
          spotId: id,
          onRoadRoute: () => _openMobility(initialSpotId: id),
        ),
      ),
    );
    if (spot == null || !mounted) return;
    await _runCommand(
      () => _globeController.focusSpot(
        latitude: spot.latitude,
        longitude: spot.longitude,
        rangeMeters: 300,
      ),
    );
  }

  Future<void> _showTerrainElevation() async {
    final point = _globeController.selectedPoint;
    if (point == null) return;
    try {
      final result = await _globeController.queryTerrainElevation(
        latitude: point.latitude,
        longitude: point.longitude,
      );
      if (!mounted || !identical(point, _globeController.selectedPoint)) return;
      await showDialog<void>(
        context: context,
        builder: (context) => TerrainInformationDialog(
          terrain: result,
          developerMenusEnabled: _globeController.developerMenusEnabled,
        ),
      );
    } catch (error) {
      if (!mounted || !identical(point, _globeController.selectedPoint)) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.localizedWithArgs("Terrain query failed: {0}", [
              error,
            ], (l10n, value) => l10n.homeTerrainQueryFailed53f78995(value(0))),
          ),
        ),
      );
    }
  }

  @override
  void dispose() {
    _adaptiveThermalTimer?.cancel();
    _adaptiveThermalTimer = null;
    _globeController.removeListener(_onGlobeStateChanged);
    _physicsValidationTimer?.cancel();
    _benchmark.dispose();
    _developerSample.dispose();
    if (_physicsValidationRunning && _globeController.isReady) {
      unawaited(
        _globeController
            .scenePerformance(action: 'stop')
            .then<void>((_) {}, onError: (Object _) {}),
      );
    }
    _profiles?.removeListener(_onProfilesChanged);
    _profiles?.dispose();
    if (_globeController.onLiveRadioSettingsRequested == _radioRequestHandler) {
      _globeController.onLiveRadioSettingsRequested = null;
    }
    _windLifecycle?.dispose();
    unawaited(_globeController.location.foreground(false));
    if (_globeController.onWindSettingsRequested == _windRequestHandler) {
      _globeController.onWindSettingsRequested = null;
    }
    if (_globeController.onRecordingReviewRequested ==
        _recordingReviewHandler) {
      _globeController.onRecordingReviewRequested = null;
    }

    _routeLayers?.dispose();
    unawaited(_closeSpotResources(_spotsSubscription, _database));

    if (widget.globeController == null) _globeController.dispose();
    super.dispose();
  }

  void _startSpotSynchronization() {
    if (_spotsSubscription != null) return;

    final repository = _spotRepository ??=
        widget.spotRepository ?? SpotRepository(_planningDatabase);

    _spotsSubscription = repository.watchMapSpots().listen(
      (spots) {
        if (!mounted) return;

        setState(() {
          _spotsById = {for (final spot in spots) spot.id: spot};
        });

        final markers = spots.map((spot) {
          return SpotMapMarker(
            id: spot.id,
            name: spot.name,
            latitude: spot.latitude,
            longitude: spot.longitude,
          );
        }).toList();

        unawaited(
          _globeController.setSpotMarkers(markers).catchError((
            Object error,
            StackTrace stack,
          ) {
            if (!mounted) return;

            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(
                  context.localizedWithArgs(
                    "Spot marker sync failed: {0}",
                    [error],
                    (l10n, value) =>
                        l10n.homeSpotMarkerSyncFailed5c7dee42(value(0)),
                  ),
                ),
              ),
            );
          }),
        );
      },
      onError: (Object error, StackTrace stack) {
        if (!mounted) return;

        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.localizedWithArgs(
                "Unable to load stored spots: {0}",
                [error],
                (l10n, value) => l10n.homeUnableToLoadStored9e66c17d(value(0)),
              ),
            ),
          ),
        );
      },
    );
  }

  Future<void> _closeSpotResources(
    StreamSubscription<List<SpotMapEntry>>? subscription,
    FpvDatabase? database,
  ) async {
    try {
      await _profiles?.settled;
    } catch (_) {
      /* Reported by the profile editor. */
    }
    await _routeLayers?.settled;
    if (subscription != null) {
      await subscription.cancel();
    }

    if (database != null) {
      await _cachedMapsLoad;
      try {
        await _languageOperation;
      } catch (_) {
        // The settings screen reports write failures.
      }
      await _globeController.preferencesSettled;
      await database.close();
    }
  }

  @override
  void initState() {
    super.initState();
    _cachedMapsLoad = _loadCachedMaps();
    if (widget.onLanguageChanged != null) {
      _languageOperation = _loadLanguage();
    }
    _globeController.addListener(_onGlobeStateChanged);
    _syncPerformanceSampling();
    _globeController.onWindSettingsRequested = _windRequestHandler;
    _globeController.onRecordingReviewRequested = _recordingReviewHandler;
    _globeController.onLiveRadioSettingsRequested = _radioRequestHandler;
    _windLifecycle = AppLifecycleListener(
      onStateChange: (state) {
        _globeController.wind.foreground(state == AppLifecycleState.resumed);
        unawaited(
          _globeController.location.foreground(
            state == AppLifecycleState.resumed,
          ),
        );
      },
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final language = AppLocalizations.maybeOf(context)?.language;
    if (language != null) _globeController.setLanguage(language);
  }

  Future<void> _loadLanguage() async {
    try {
      final language = await AppLanguageStore(_planningDatabase).read();
      if (mounted) widget.onLanguageChanged?.call(language);
    } catch (_) {
      // The startup locale remains usable if local settings cannot be read.
    }
  }

  Future<void> _saveLanguage(AppLanguage language) async {
    await _languageOperation;
    if (!mounted) return;
    final write = AppLanguageStore(_planningDatabase).write(language);
    _languageOperation = write;
    try {
      await write;
      if (mounted) widget.onLanguageChanged?.call(language);
    } finally {
      if (identical(_languageOperation, write)) _languageOperation = null;
    }
  }

  void _onGlobeStateChanged() {
    _syncPerformanceSampling();
    if (_captureMode && !_globeController.simulationActive) {
      // The flight ended (or Cesium reloaded): restore Flutter controls.
      setState(() => _captureMode = false);
      unawaited(
        _globeController.setCaptureMode(false).catchError((Object _) {}),
      );
    }
    if (_globeController.isReady && _profiles == null) {
      unawaited(_ensureProfiles());
    }
    unawaited(_tryProfileDefaults());
    final locationMessage = _globeController.location.message;
    if (locationMessage != null &&
        locationMessage != _lastLocationMessage &&
        mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(locationMessage)));
    }
    _lastLocationMessage = locationMessage;
    final recordingMessage = _globeController.recording.message;
    if (recordingMessage != null &&
        recordingMessage != _lastRecordingMessage &&
        mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(recordingMessage)));
    }
    _lastRecordingMessage = recordingMessage;
    _globeController.wind.flying(_globeController.simulationActive);
    if (!_globeController.isReady) _awaitOfflineRenderer = false;
    if (!_awaitOfflineRenderer &&
        _globeController.isReady &&
        _preferencesStarted &&
        _globeController.canEditPreferences &&
        _pendingOfflineRegion != null) {
      final region = _pendingOfflineRegion!;
      _pendingOfflineRegion = null;
      unawaited(
        _runCommand(() async {
          await _globeController.setMapStyle(
            region.style == 'relief'
                ? GlobeMapStyle.relief
                : GlobeMapStyle.topographic,
          );
          await _globeController.flyTo(
            latitude: (region.south + region.north) / 2,
            longitude: (region.west + region.east) / 2,
          );
        }),
      );
    }
    final selection = _globeController.situationalSelection;
    if (selection != null &&
        _lastSituationalRevision !=
            _globeController.situationalSelectionRevision) {
      _lastSituationalRevision = _globeController.situationalSelectionRevision;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(
          showDialog<void>(
            context: context,
            builder: (context) => AlertDialog(
              title: Text(selection.name),
              content: SingleChildScrollView(
                child: SelectableText(selection.detail),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: Text(
                    context.localized(
                      "Close",
                      (l10n) => l10n.commonClosebbfa773e,
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      });
    }
    final reason = _globeController.groundViewMessage;
    if (reason != null && reason != _lastGroundReason && mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(reason)));
    }
    _lastGroundReason = reason;
    final simulationReason = _globeController.simulationMessage;
    if (simulationReason != null &&
        simulationReason != _lastSimulationReason &&
        mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(simulationReason)));
    }
    _lastSimulationReason = simulationReason;
    if (_globeController.isReady && !_preferencesStarted) {
      _preferencesStarted = true;
      unawaited(
        _globeController.initializePreferences(
          widget.preferencesRepository ??
              UserPreferencesRepository(_planningDatabase),
        ),
      );
    }
    if (_globeController.isReady && _spotsSubscription == null) {
      _startSpotSynchronization();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: _scaffoldKey,
      onDrawerChanged: (open) => setState(() {
        _drawerOpen = open;
        if (!open) _allToolsExpanded = false;
      }),
      drawer: _useDesktopWindowsPanels
          ? null
          : HomeNavigationDrawer(
              onGroundRoutes: _openGroundRoutes,
              onObservations: _openObservations,
              profile: _profiles?.selected,
              onProfiles: _openProfiles,
              onAction: _profileAction,
              onLayer: _profileLayer,
              allToolsExpanded: _allToolsExpanded,
              onSettings: _openSettings,
              onSpots: _openSpots,
              onRoutes: _openRoutes,
              onMobility: _openMobility,
              onPreflight: _openPreflight,
              onWeather: _openWeather,
              onDrones: _openDrones,
              onBatteries: _openBatteries,
              onRadio: _openRadioEquipment,
              onData: _openData,
            ),
      body: PopScope(
        canPop: !_captureMode && !_globeController.benchmarkActive,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop && _captureMode) unawaited(_setCaptureMode(false));
          if (!didPop && _benchmark.active) _benchmark.cancel();
        },
        child: SafeArea(
          child: GlobeInputScope(
            enabled: !_drawerOpen || _useDesktopWindowsPanels,
            child: HomeMapWorkspace(
              benchmarkControls: _benchmarkControls(),
              diagnosticOverlay: ListenableBuilder(
                listenable: _globeController,
                builder: (context, _) =>
                    _globeController.developerOverlayEnabled &&
                        !_globeController.benchmarkActive
                    ? DeveloperPerformanceOverlay(samples: _developerSample)
                    : const SizedBox.shrink(),
              ),
              captureMode: _captureMode && _globeController.simulationActive,
              onExitCapture: () => unawaited(_setCaptureMode(false)),
              sidePanel: _useDesktopWindowsPanels && _drawerOpen
                  ? HomeNavigationDrawer(
                      onClose: _closeDesktopMenu,
                      onGroundRoutes: _openGroundRoutes,
                      onObservations: _openObservations,
                      profile: _profiles?.selected,
                      onProfiles: _openProfiles,
                      onAction: _profileAction,
                      onLayer: _profileLayer,
                      allToolsExpanded: _allToolsExpanded,
                      onSettings: _openSettings,
                      onSpots: _openSpots,
                      onRoutes: _openRoutes,
                      onMobility: _openMobility,
                      onPreflight: _openPreflight,
                      onWeather: _openWeather,
                      onDrones: _openDrones,
                      onBatteries: _openBatteries,
                      onRadio: _openRadioEquipment,
                      onData: _openData,
                    )
                  : null,
              globe: _cachedMapsReady
                  ? GlobeView(
                      menuOpen: _useDesktopWindowsPanels && _drawerOpen,
                      floatingControls: true,
                      cacheRevision: _mapCacheRevision,
                      controller: _globeController,
                      cachedMaps: _cachedMaps,
                    )
                  : const ColoredBox(color: Colors.black),
              navigation: ListenableBuilder(
                listenable: _globeController,
                builder: (context, _) => Builder(
                  builder: (context) => Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: context.localized(
                          "Open navigation menu",
                          (l10n) => l10n.homeOpenNavigationMenu5f83b0b6,
                        ),
                        onPressed: () => _toggleNavigationMenu(context),
                        icon: const Icon(Icons.menu),
                      ),
                      if (!_globeController.navigationActive &&
                          MediaQuery.sizeOf(context).width >= 360)
                        IconButton(
                          tooltip: _profiles?.selected == null
                              ? context.localized(
                                  "Profil wählen",
                                  (l10n) => l10n.homeProfilWaehlencae393b1,
                                )
                              : context.localizedWithArgs(
                                  "Aktivitätsprofil: {0}",
                                  [_profiles!.selected!.name],
                                  (l10n, value) => l10n
                                      .homeAktivitaetsprofilfef983f3(value(0)),
                                ),
                          onPressed: _openProfiles,
                          icon: const Icon(Icons.person_outline),
                        ),
                      if (MediaQuery.sizeOf(context).width >= 900 &&
                          !_globeController.simulationActive)
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 180),
                            child: Text(
                              _profiles?.selected?.name ??
                                  ((_profiles?.catalog?.firstUseDone ?? false)
                                      ? 'FPVManager'
                                      : 'Profil wählen'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                      HomeMapStatusButton(
                        controller: _globeController,
                        cachedMaps: _cachedMaps,
                        onPressed: _openMapStatus,
                      ),
                      if (_globeController.playbackPhase == 'loading')
                        IconButton(
                          tooltip: context.localized(
                            "Cancel route replay preparation",
                            (l10n) =>
                                l10n.homeCancelRouteReplayPreparationb6a2fd00,
                          ),
                          onPressed: () => _runCommand(
                            () => _globeController.controlRoutePlayback('stop'),
                          ),
                          icon: const Icon(Icons.cancel_outlined),
                        ),
                      if (_globeController.simulationActive) ...[
                        IconButton(
                          key: const ValueKey('simulation-capture-mode-toggle'),
                          tooltip:
                              Localizations.localeOf(context).languageCode ==
                                  'de'
                              ? 'Aufnahmemodus: HUD und Menüs ausblenden'
                              : 'Clean capture: hide HUD and menus',
                          onPressed: _captureModeBusy
                              ? null
                              : () => unawaited(_setCaptureMode(true)),
                          icon: const Icon(Icons.videocam_off_outlined),
                        ),
                        _mapActions(compact: true),
                      ],
                    ],
                  ),
                ),
              ),
              actions: ListenableBuilder(
                listenable: _globeController,
                builder: (context, _) => _globeController.simulationActive
                    ? const SizedBox.shrink()
                    : _mapActions(),
              ),
              selection: MapSelectionPanel(
                floating: true,
                controller: _globeController,
                spotsById: _spotsById,
                spotRepository: _spotRepository,
                onSpotDetails: _openSpotDetails,
                onCommand: _runCommand,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _mapActions({bool compact = false}) => MapActionMenu(
    preferredActions: _profiles?.selected?.actions,
    onAllTools: _openAllTools,
    compact: compact,
    controller: _globeController,
    groundButtonBuilder: _groundButton,
    onHome: () => _runCommand(_globeController.resetCamera),
    onCoordinates: _openCoordinatesDialog,
    onTerrain: _showTerrainElevation,
    onLayers: _openMapLayers,
    onWeather: _openWeather,
    onSimulation: _openSimulation,
    onRecordingReview: _openRecordingReview,
    onExitNavigation: () => _runCommand(_globeController.exitNavigation),
    onSettings: _openSettings,
  );

  Widget _groundButton() {
    final spot = _spotsById[_globeController.selectedSpotId];
    return GroundViewButton(
      controller: _globeController,
      onCommand: _runCommand,
      latitude: spot?.latitude,
      longitude: spot?.longitude,
    );
  }
}
