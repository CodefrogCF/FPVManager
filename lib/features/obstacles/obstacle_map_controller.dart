import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../../core/models/user_preferences.dart';
import '../../core/osint/osint_cache_database.dart';
import 'obstacle_models.dart';
import 'obstacle_priority.dart';
import 'swiss_obstacle_heights.dart';
import 'swiss_obstacle_provider.dart';

class ObstacleMapController extends ChangeNotifier {
  ObstacleMapController({
    required this.send,
    required this.preferences,
    required this.savePreferences,
    required this.canEdit,
    required this.onSelected,
    SwissObstacleProvider? provider,
    OsintCacheDatabase Function()? cacheFactory,
  }) : provider = provider ?? SwissObstacleProvider(cacheFactory: cacheFactory),
       _ownsProvider = provider == null {
    this.provider.addListener(_providerChanged);
  }
  final Future<void> Function(Map<String, dynamic>) send;
  final UserPreferences Function() preferences;
  final Future<void> Function(UserPreferences) savePreferences;
  final bool Function() canEdit;
  final VoidCallback onSelected;
  final SwissObstacleProvider provider;
  final bool _ownsProvider;
  bool _disposed = false, _ready = false;
  String wmsState = 'off';
  String? wmsError, vectorError;
  String vectorStatus = 'Enable vector obstacles to inspect a local area';
  ObstacleFeature? selected;
  String? _snapshotKey;
  ObstacleViewport? _viewport;
  ObstacleFocus? _focus;
  List<ObstacleFeature> _landmarks = [];
  ObstacleViewport? _landmarkCoverage;
  Timer? _debounce, _residencyExpiry;
  bool _keepFlightResidency = false;
  bool get _compatibleResidency {
    final key = provider.status.dataset?.data.key;
    final names = categories.map((c) => c.name).toList()..sort();
    return key != null &&
        _admissionKey == jsonEncode([key, names, vectorsVisible]) &&
        _rendered.isNotEmpty &&
        vectorsVisible;
  }

  int? _runningViewport;
  bool _queuedFocus = false;
  int _revision = 0, _query = 0;
  Map<String, ObstacleFeature> _rendered = {};
  Map<String, ObstacleFeature> _hazardsRendered = {};
  int _hazardRevision = 0;
  Future<SwissObstacleHeights>? _heights;
  ObstacleViewport? _coverage;
  String? _coverageKey, _sentVectors, _sentHazards, _admissionKey;
  int? _focusFlightId;
  int _populationHash = ObstacleFocus.populationHash(const []);
  String? _preparationSignature;
  int? _reportedRevision, _reportedNearHash, _reportedPopulationHash;
  bool _reportedComplete = false;
  int _reportSequence = 0;
  int? _reportedReportId, _pendingReportId;
  List<ObstacleFeature> _cachedFeatures = [], _cachedSupports = [];

  static bool _contains(ObstacleViewport outer, ObstacleViewport inner) =>
      outer.west <= inner.west &&
      outer.south <= inner.south &&
      outer.east >= inner.east &&
      outer.north >= inner.north;

  static ObstacleViewport _expand(ObstacleViewport area, double x, double y) =>
      ObstacleViewport(
        (area.west - x).clamp(-180, 180).toDouble(),
        (area.south - y).clamp(-90, 90).toDouble(),
        (area.east + x).clamp(-180, 180).toDouble(),
        (area.north + y).clamp(-90, 90).toDouble(),
      );
  bool? _benchmarkExtrasOverride;
  bool? _benchmarkModelsOverride;
  Map<String, num>? _performance;

  void setDiagnosticsEnabled(bool enabled) {
    if (enabled) {
      _performance ??= {
        'viewportUpdates': 0,
        'queryBatches': 0,
        'cacheHits': 0,
        'queryWallMs': 0,
        'payloadBuildMs': 0,
        'admissionYields': 0,
        'admissionWallMs': 0,
        'admissionCpuMs': 0,
        'admissionMaxSliceMs': 0,
        'payloadBuildYields': 0,
        'payloadBuildCpuMs': 0,
        'payloadBuildMaxSliceMs': 0,
        'viewportWallMs': 0,
        'failedUpdates': 0,
      };
    } else {
      _performance = null;
    }
  }

  Map<String, num>? get performanceDiagnostics => _performance == null
      ? null
      : {
          ..._performance!,
          'cachedFeatures': _cachedFeatures.length,
          'cachedSupports': _cachedSupports.length,
          'admittedFeatures': _rendered.length,
          'obstaclePopulationHash': _rendered.isEmpty
              ? ObstacleFocus.populationHash(const [])
              : _populationHash,
          'localRevision': _revision,
          'reportedRevision': ?_reportedRevision,
          'reportedNearHash': ?_reportedNearHash,
          'reportedPopulationHash': ?_reportedPopulationHash,
          'reportedComplete': _reportedComplete ? 1 : 0,
          'reportedReportId': ?_reportedReportId,
          'reportPending': _pendingReportId == null ? 0 : 1,
          'nearObstaclePopulationHash': ?_reportedNearHash,
        };
  Map<String, Object?> get datasetIdentity {
    final snapshot = provider.status.dataset?.data;
    return {
      'identityVersion': snapshot?.metadata['identityVersion'],
      'datasetSha256': snapshot?.metadata['datasetSha256'],
      'sourceChecksum': snapshot?.checksum,
      'sourceUpdated': snapshot?.sourceUpdated?.toIso8601String(),
      'featureCount': snapshot?.count,
    };
  }

  List<Map<String, Object?>> protectedFeatureFingerprints(
    Iterable<String> ids,
  ) => [
    for (final id in ids)
      if (_rendered[id] case final ObstacleFeature feature)
        {
          'id': id,
          'geometrySha256': feature.geometrySha256,
          'contentSha256': feature.contentSha256,
          'bounds': [feature.west, feature.south, feature.east, feature.north],
        },
  ];
  bool get wmsVisible =>
      _benchmarkExtrasOverride == null && preferences().obstacleWmsVisible;
  double get wmsOpacity => preferences().obstacleWmsOpacity;
  bool get vectorsVisible =>
      _benchmarkExtrasOverride ?? preferences().obstacleVectorsVisible;
  bool get modelsVisible =>
      _benchmarkModelsOverride ??
      _benchmarkExtrasOverride ??
      preferences().obstacleModelsVisible;
  bool get hazardsVisible =>
      _benchmarkExtrasOverride == null && preferences().hazardAreasVisible;
  double get bufferMeters => preferences().obstacleBufferMeters;
  bool get _needsData => vectorsVisible || hazardsVisible;
  Set<ObstacleCategory> get categories => preferences().obstacleCategories;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void _editable() {
    if (!canEdit()) throw StateError('Map preferences unavailable');
  }

  Future<void> setWmsVisible(bool visible) async {
    _editable();
    await savePreferences(preferences().copyWith(obstacleWmsVisible: visible));
    await restoreWms();
  }

  Future<void> setWmsOpacity(double opacity) async {
    _editable();
    if (!opacity.isFinite || opacity < 0 || opacity > 1) {
      throw ArgumentError('Invalid obstacle opacity');
    }
    await savePreferences(preferences().copyWith(obstacleWmsOpacity: opacity));
    await restoreWms();
  }

  Future<void> restoreWms({bool retry = false}) async {
    if (!_ready || _disposed) return;
    try {
      await send({
        'type': 'set-obstacle-wms',
        'visible': wmsVisible,
        'opacity': wmsOpacity,
        'retry': retry,
      });
    } catch (e) {
      if (!_disposed) {
        wmsState = 'failed';
        wmsError = 'Obstacle imagery unavailable: $e';
      }
    }
    _notify();
  }

  Future<void> setVectorsVisible(bool visible) async {
    _editable();
    await savePreferences(
      preferences().copyWith(obstacleVectorsVisible: visible),
    );
    clearSelection();
    _query++;
    if (!visible) await _clearVectors();
    if (_needsData) {
      await _loadVectors();
    }
    _notify();
  }

  Future<void> setModelsVisible(bool visible) async {
    _editable();
    await savePreferences(
      preferences().copyWith(obstacleModelsVisible: visible),
    );
    if (vectorsVisible) await updateViewport();
    _notify();
  }

  Future<void> setHazardsVisible(bool visible) async {
    _editable();
    await savePreferences(preferences().copyWith(hazardAreasVisible: visible));
    _query++;
    clearSelection();
    if (visible) {
      await _loadVectors();
    } else {
      await _clearHazards();
      if (vectorsVisible) await updateViewport();
    }
    _notify();
  }

  Future<void> setBufferMeters(double meters) async {
    _editable();
    UserPreferences.validateObstacleBuffer(meters);
    await savePreferences(preferences().copyWith(obstacleBufferMeters: meters));
    await updateViewport();
    _notify();
  }

  Future<void> setCategory(ObstacleCategory category, bool visible) async {
    _editable();
    final next = {...categories};
    visible ? next.add(category) : next.remove(category);
    await savePreferences(preferences().copyWith(obstacleCategories: next));
    if (selected != null && !next.contains(selected!.category)) {
      clearSelection();
    }
    await updateViewport();
  }

  Future<void> refreshVectors() async {
    try {
      await provider.fetch(forceRefresh: true);
      if (!_disposed) {
        vectorError = null;
        await updateViewport();
      }
    } catch (e) {
      vectorError = '$e';
    }
    _notify();
  }

  Future<void> _loadVectors() async {
    try {
      await provider.loadCached();
      if (_disposed || !_needsData) return;
      if (provider.status.dataset == null) await provider.fetch();
      if (!_disposed) {
        vectorError = null;
        await updateViewport();
      }
    } catch (e) {
      vectorError = '$e';
      _notify();
    }
  }

  void _providerChanged() {
    if (_disposed) return;
    final key = provider.status.dataset?.data.key;
    if (key != _snapshotKey) {
      _snapshotKey = key;
      clearSelection();
      if (_ready && _needsData) unawaited(updateViewport());
    }
    _notify();
  }

  /// Temporary benchmark-only override. True enables vectors/models;
  /// false suppresses all obstacle layers; null restores preferences.
  /// WMS and hazard overlays stay off in both standardized profiles.
  Future<void> setBenchmarkExtras(bool? value, {bool? modelsEnabled}) async {
    if (modelsEnabled == true && value != true) {
      throw ArgumentError('Obstacle models require the vector source');
    }
    if (_benchmarkExtrasOverride == value &&
        _benchmarkModelsOverride == modelsEnabled) {
      return;
    }
    final compatible =
        vectorsVisible &&
        (value ?? preferences().obstacleVectorsVisible) &&
        modelsVisible ==
            (modelsEnabled ?? value ?? preferences().obstacleModelsVisible);
    _benchmarkExtrasOverride = value;
    _benchmarkModelsOverride = modelsEnabled;
    if (compatible && _ready && !_disposed) {
      await restoreWms();
      if (!hazardsVisible) await _clearHazards();
      if (value == null) {
        _keepFlightResidency = false;
        await updateViewport();
      }
      return;
    }
    _admissionKey = null;
    _preparationSignature = null;
    _query++;
    _debounce?.cancel();
    _sentVectors = _sentHazards = null;
    if (!_ready || _disposed) return;
    // Clear old admission before restoring or switching to another profile.
    // Otherwise a hazard-only preference could leave benchmark vectors visible.
    await send({
      'type': 'set-obstacle-wms',
      'visible': false,
      'opacity': wmsOpacity,
    });
    await send({
      'type': 'set-obstacle-vectors',
      'revision': ++_revision,
      'features': <Object>[],
    });
    await send({
      'type': 'set-hazard-areas',
      'revision': ++_hazardRevision,
      'bufferMeters': bufferMeters,
      'features': <Object>[],
    });
    _rendered = {};
    _hazardsRendered = {};
    _sentVectors = _sentHazards = null;
    if (value != false) await rendererReady(force: true);
  }

  Future<void> setBenchmarkSuppressed(bool value) =>
      setBenchmarkExtras(value ? false : null);

  void rendererLost() {
    _residencyExpiry?.cancel();
    _keepFlightResidency = false;
    setDiagnosticsEnabled(false);
    _ready = false;
    _query++;
    _debounce?.cancel();
    _viewport = null;
    _focus = null;
    _focusFlightId = null;
    _preparationSignature = null;
    _admissionKey = null;
    _landmarkCoverage = null;
    _rendered = {};
    _hazardsRendered = {};
    _sentVectors = _sentHazards = null;
    selected = null;
    wmsState = 'off';
    wmsError = null;
  }

  Future<void> rendererReady({bool force = false}) async {
    _ready = true;
    if (wmsVisible || force) await restoreWms();
    if (_needsData) {
      await _loadVectors();
    } else if (force) {
      await _clearVectors();
      await _clearHazards();
    }
  }

  bool handleEvent(Map<String, dynamic> event) {
    if (event['type'] == 'obstacle-wms-status') {
      final state = event['state'];
      if (const {'off', 'loading', 'ready', 'failed'}.contains(state)) {
        wmsState = state as String;
        wmsError = state == 'failed'
            ? 'Obstacle tiles unavailable or timed out. Retry the layer.'
            : null;
        _notify();
      }
      return true;
    }
    if (event['type'] == 'obstacle-viewport') {
      final values = [
        event['west'],
        event['south'],
        event['east'],
        event['north'],
      ];
      if (values.every((v) => v is num && v.isFinite) &&
          (values[0] as num).abs() <= 180 &&
          (values[2] as num).abs() <= 180 &&
          (values[1] as num).abs() <= 90 &&
          (values[3] as num).abs() <= 90 &&
          (values[1] as num) <= (values[3] as num)) {
        final viewport = ObstacleViewport(
          (values[0] as num).toDouble(),
          (values[1] as num).toDouble(),
          (values[2] as num).toDouble(),
          (values[3] as num).toDouble(),
        );
        // A turn can publish the same retained camera region repeatedly.
        // Do not cancel/starve an in-flight local query for identical inputs.
        final previous = _viewport;
        final lon = event['focusLongitude'],
            lat = event['focusLatitude'],
            heading = event['focusHeading'];
        final focus =
            lon is num &&
                lat is num &&
                heading is num &&
                lon.isFinite &&
                lat.isFinite &&
                heading.isFinite &&
                lon.abs() <= 180 &&
                lat.abs() <= 90
            ? ObstacleFocus(
                lon.toDouble(),
                lat.toDouble(),
                heading.toDouble(),
                event['quality'] == true,
                velocityEast: _velocity(event['velocityEast']),
                velocityNorth: _velocity(event['velocityNorth']),
              )
            : null;
        final oldFocus = _focus;
        final oldFlightId = _focusFlightId;
        _focusFlightId = event['flightId'] is int
            ? event['flightId'] as int
            : null;
        if (oldFlightId != _focusFlightId) {
          _reportedRevision = _reportedNearHash = _reportedPopulationHash =
              _reportedReportId = _pendingReportId = null;
          _reportedComplete = false;
          _preparationSignature = null;
        }
        if (_focusFlightId != null && !vectorsVisible && _ready) {
          unawaited(_reportPreparation(_focusFlightId!, 'disabled'));
        }
        final focusChanged =
            oldFlightId != _focusFlightId ||
            oldFocus?.longitude != focus?.longitude ||
            oldFocus?.latitude != focus?.latitude ||
            oldFocus?.heading != focus?.heading ||
            oldFocus?.quality != focus?.quality ||
            oldFocus?.velocityEast != focus?.velocityEast ||
            oldFocus?.velocityNorth != focus?.velocityNorth;
        _focus = focus;
        // A benchmark exit/restore camera event must not replace the resident
        // flight selection with the generic 1200-feature globe selection.
        // Still invalidate any outstanding flight query/report.
        if (focus != null) {
          _residencyExpiry?.cancel();
          _keepFlightResidency = false;
        } else if (oldFocus != null && _compatibleResidency) {
          _keepFlightResidency = true;
          _residencyExpiry?.cancel();
          _residencyExpiry = Timer(const Duration(seconds: 3), () {
            _keepFlightResidency = false;
            if (!_disposed && _focus == null) unawaited(updateViewport());
          });
        }
        if (focus == null &&
            (_benchmarkExtrasOverride == true || _keepFlightResidency) &&
            _compatibleResidency) {
          _query++;
          _debounce?.cancel();
          _debounce = null;
          _viewport = viewport;
          return true;
        }
        if (!focusChanged &&
            previous != null &&
            previous.west == viewport.west &&
            previous.south == viewport.south &&
            previous.east == viewport.east &&
            previous.north == viewport.north) {
          if (_focusFlightId != null &&
              _reportedRevision != _revision &&
              _runningViewport == null &&
              _pendingReportId == null &&
              _debounce == null) {
            _debounce = Timer(Duration.zero, () => unawaited(updateViewport()));
          }
          return true;
        }
        _viewport = viewport;
        if (focus != null &&
            oldFocus != null &&
            _runningViewport == _query &&
            previous != null &&
            oldFocus.quality == focus.quality &&
            oldFlightId == _focusFlightId) {
          _queuedFocus = true;
          return true;
        }
        _query++;
        _debounce?.cancel();
        _debounce = Timer(
          oldFlightId != _focusFlightId && _focusFlightId != null
              ? Duration.zero
              : const Duration(milliseconds: 250),
          () => unawaited(updateViewport()),
        );
      }
      return true;
    }
    if (event['type'] == 'obstacle-selected') {
      final hazard = event['layer'] == 'hazard';
      final feature = (hazard ? _hazardsRendered : _rendered)[event['id']];
      if ((hazard ? hazardsVisible : vectorsVisible) &&
          event['revision'] == (hazard ? _hazardRevision : _revision) &&
          feature != null) {
        selected = feature;
        onSelected();
        _notify();
      }
      return true;
    }
    if (event['type'] == 'obstacle-cleared') {
      clearSelection();
      return true;
    }
    return false;
  }

  static double _velocity(Object? value) =>
      value is num && value.isFinite ? value.clamp(-200, 200).toDouble() : 0;

  Future<void> _reportPreparation(
    int flightId,
    String state, {
    List<String> nearIds = const [],
  }) async {
    if (_disposed || !_ready || flightId != _focusFlightId) return;
    final revision = _revision;
    final population = _populationHash;
    final nearHash = ObstacleFocus.populationHash(nearIds);
    final signature = jsonEncode([flightId, state, revision, nearIds]);
    if (_preparationSignature == signature && _pendingReportId == null) return;
    final reportId = ++_reportSequence;
    _pendingReportId = reportId;
    try {
      for (var attempt = 0; ; attempt++) {
        if (_disposed ||
            !_ready ||
            flightId != _focusFlightId ||
            revision != _revision ||
            _pendingReportId != reportId) {
          return;
        }
        try {
          await send({
            'type': 'obstacle-preparation-status',
            'flightId': flightId,
            'state': state,
            'revision': revision,
            'nearIds': nearIds,
            'reportId': reportId,
          });
          break;
        } catch (_) {
          if (attempt >= 2) rethrow;
          await Future<void>.delayed(const Duration(milliseconds: 80));
        }
      }
      if (!_disposed &&
          flightId == _focusFlightId &&
          revision == _revision &&
          _pendingReportId == reportId) {
        _preparationSignature = signature;
        _reportedRevision = revision;
        _reportedReportId = reportId;
        _reportedNearHash = nearHash;
        _reportedPopulationHash = population;
        _reportedComplete = state == 'committed';
      }
    } catch (_) {
      /* Renderer transition: bounded preparation can time out. */
    } finally {
      if (_pendingReportId == reportId) _pendingReportId = null;
    }
  }

  void clearSelection() {
    if (selected != null) {
      selected = null;
      _notify();
    }
  }

  Future<void> _clearVectors() async {
    if (!_ready || _disposed) return;
    _rendered = {};
    _reportedRevision = _reportedNearHash = _reportedPopulationHash =
        _reportedReportId = _pendingReportId = null;
    _reportedComplete = false;
    _preparationSignature = null;
    _admissionKey = null;
    _sentVectors = null;
    try {
      await send({
        'type': 'set-obstacle-vectors',
        'revision': ++_revision,
        'features': <Object>[],
      });
    } catch (e) {
      vectorError = 'Unable to update obstacle display: $e';
    }
  }

  Future<void> _clearHazards() async {
    if (!_ready || _disposed) return;
    _hazardsRendered = {};
    _sentHazards = null;
    try {
      await send({
        'type': 'set-hazard-areas',
        'revision': ++_hazardRevision,
        'bufferMeters': bufferMeters,
        'features': <Object>[],
      });
    } catch (e) {
      vectorError = 'Unable to update advisory areas: $e';
    }
  }

  Future<void> updateViewport() async {
    if (_disposed || !_ready || !_needsData) return;
    _debounce?.cancel();
    _debounce = null;
    final operation = ++_query;
    bool current() => !_disposed && _ready && _needsData && operation == _query;
    if (_focus == null &&
        (_benchmarkExtrasOverride == true || _keepFlightResidency) &&
        _compatibleResidency) {
      return;
    }
    final snapshot = provider.status.dataset?.data;
    final viewport = _viewport;
    final flightId = _focusFlightId;
    if (snapshot == null || viewport == null || !viewport.isLocal) {
      vectorStatus = snapshot == null ? 'No local vector dataset available' : 'Zoom in to inspect vector obstacles (local view up to about 60 km)';
      await _clearVectors();
      await _clearHazards();
      if (flightId != null) await _reportPreparation(flightId, 'unavailable');
      _notify();
      return;
    }
    final metrics = _performance;
    final clock = metrics == null ? null : (Stopwatch()..start());
    void count(String key, num delta) {
      if (metrics != null) metrics[key] = (metrics[key] ?? 0) + delta;
    }

    count('viewportUpdates', 1);
    _runningViewport = operation;
    try {
      final focus = _focus;
      final featureLimit = focus?.limit ?? 1200;
      final requested = hazardsVisible
          ? _expand(viewport, bufferMeters / 60000, bufferMeters / 100000)
          : viewport;
      final categoryNames = categories.map((c) => c.name).toList()..sort();
      final cacheKey = jsonEncode([
        snapshot.key,
        categoryNames,
        vectorsVisible,
        focus != null,
      ]);
      final admissionKey = jsonEncode([
        snapshot.key,
        categoryNames,
        vectorsVisible,
      ]);
      final retained = _admissionKey == admissionKey
          ? _rendered
          : <String, ObstacleFeature>{};
      final retainedIds = retained.keys.toSet();
      var features = _cachedFeatures, supports = _cachedSupports;
      List<ObstacleFeature> allCandidates = [];
      var nearCandidateSaturated = false;
      if (_coverage == null ||
          _coverageKey != cacheKey ||
          !_contains(_coverage!, requested)) {
        count('queryBatches', 1);
        final queryClock = metrics == null ? null : (Stopwatch()..start());
        try {
          var area = _expand(
            requested,
            ((viewport.east - viewport.west) * .25).clamp(.01, .05),
            ((viewport.north - viewport.south) * .25).clamp(.01, .05),
          );
          features = await provider.cache.queryObstacles(
            snapshot.key,
            area,
            categories,
            localViewOnly: false,
            limit: focus == null ? 1201 : 12000,
            focusLongitude: focus?.longitude,
            focusLatitude: focus?.latitude,
          );
          if (!current()) return;
          // Dense views retain the original display budget instead of allowing
          // offscreen neighbours to displace relevant visible obstacles.
          if (focus == null && features.length > 1200) {
            area = requested;
            features = await provider.cache.queryObstacles(
              snapshot.key,
              area,
              categories,
              localViewOnly: false,
            );
          }
          // Hidden support masts still anchor cable display, so category visibility
          // does not change an otherwise known attachment height.
          var supportArea = area;
          for (final feature in features) {
            if (!feature.parts.any((p) => p.kind == 'LineString')) continue;
            supportArea = ObstacleViewport(
              feature.west < supportArea.west ? feature.west : supportArea.west,
              feature.south < supportArea.south
                  ? feature.south
                  : supportArea.south,
              feature.east > supportArea.east ? feature.east : supportArea.east,
              feature.north > supportArea.north
                  ? feature.north
                  : supportArea.north,
            );
          }
          supports =
              vectorsVisible &&
                  (categories.contains(ObstacleCategory.powerLines) ||
                      categories.contains(ObstacleCategory.cableways))
              ? await provider.cache.queryObstacles(
                  snapshot.key,
                  supportArea,
                  {
                    ObstacleCategory.masts,
                    ObstacleCategory.powerLines,
                    ObstacleCategory.cableways,
                  },
                  pointsOnly: true,
                  localViewOnly: false,
                  limit: focus == null ? 1201 : 12000,
                  focusLongitude: focus?.longitude,
                  focusLatitude: focus?.latitude,
                )
              : <ObstacleFeature>[];
          if (!current()) return;
          _landmarkCoverage = null;
          _coverage = area;
          _coverageKey = cacheKey;
          _cachedFeatures = features;
          _cachedSupports = supports;
        } finally {
          if (queryClock != null) {
            count('queryWallMs', queryClock.elapsedMicroseconds / 1000);
          }
        }
      } else {
        count('cacheHits', 1);
      }
      if (focus != null) {
        // Separate near query ensures the candidate cap cannot hide a nearby
        // line when a retained broad window is extremely dense.
        final focusedClock = metrics == null ? null : (Stopwatch()..start());
        final ahead = focus.predicted;
        final near = _expand(
          ObstacleViewport(
            focus.longitude < ahead.longitude
                ? focus.longitude
                : ahead.longitude,
            focus.latitude < ahead.latitude ? focus.latitude : ahead.latitude,
            focus.longitude > ahead.longitude
                ? focus.longitude
                : ahead.longitude,
            focus.latitude > ahead.latitude ? focus.latitude : ahead.latitude,
          ),
          .05,
          .035,
        );
        final nearby = features.length >= 12000 || !_contains(_coverage!, near)
            ? await provider.cache.queryObstacles(
                snapshot.key,
                near,
                categories,
                limit: 12000,
                localViewOnly: false,
                focusLongitude: focus.longitude,
                focusLatitude: focus.latitude,
              )
            : <ObstacleFeature>[];
        if (!current()) return;
        nearCandidateSaturated = nearby.length >= 12000;
        final landmarkArea = ObstacleViewport(
          focus.longitude - .78,
          focus.latitude - .52,
          focus.longitude + .78,
          focus.latitude + .52,
        );
        final inner = ObstacleViewport(
          focus.longitude - .70,
          focus.latitude - .46,
          focus.longitude + .70,
          focus.latitude + .46,
        );
        if (_landmarkCoverage == null ||
            !_contains(_landmarkCoverage!, inner)) {
          count('queryBatches', 1);
          final landmarks = await provider.cache.queryObstacles(
            snapshot.key,
            landmarkArea,
            categories,
            limit: 12000,
            localViewOnly: false,
            landmarksOnly: true,
            focusLongitude: focus.longitude,
            focusLatitude: focus.latitude,
          );
          if (!current()) return;
          _landmarks = landmarks;
          _landmarkCoverage = landmarkArea;
        }
        if (focusedClock != null) {
          count('queryWallMs', focusedClock.elapsedMicroseconds / 1000);
        }
        allCandidates = {
          for (final f in [
            ...retained.values,
            ...features,
            ...nearby,
            ..._landmarks,
          ])
            if (categories.contains(f.category)) f.id: f,
        }.values.toList();
        final admissionClock = metrics == null ? null : (Stopwatch()..start());
        final admitted = await focus.admitCooperative(
          allCandidates,
          retainedIds,
          current: current,
          observeSlice: metrics == null
              ? null
              : (us) {
                  count('admissionCpuMs', us / 1000);
                  if (us / 1000 > (metrics['admissionMaxSliceMs'] ?? 0)) {
                    metrics['admissionMaxSliceMs'] = us / 1000;
                  }
                },
          yieldControl: () async {
            count('admissionYields', 1);
            await Future<void>.delayed(Duration.zero);
          },
        );
        if (admitted == null || !current()) return;
        features = admitted;
        if (admissionClock != null) {
          count('admissionWallMs', admissionClock.elapsedMicroseconds / 1000);
        }
        // Attachment points can remain valid even when their visible marker is
        // not admitted. Keep selected source points in the anchor pool.
        supports = {
          for (final f in [...supports, ...retained.values])
            if (const {
              ObstacleCategory.masts,
              ObstacleCategory.powerLines,
              ObstacleCategory.cableways,
            }.contains(f.category))
              f.id: f,
        }.values.toList();
      }
      final heights = await (_heights ??= SwissObstacleHeights.load());
      if (!current()) return;
      final buildClock = metrics == null ? null : (Stopwatch()..start());
      final buildSlice = Stopwatch()..start();
      var buildCpuUs = 0;
      void finishBuildSlice() {
        final us = buildSlice.elapsedMicroseconds;
        buildCpuUs += us;
        if (metrics != null &&
            us / 1000 > (metrics['payloadBuildMaxSliceMs'] ?? 0)) {
          metrics['payloadBuildMaxSliceMs'] = us / 1000;
        }
      }

      final canonicalEntries = <String, String>{};
      var vertices = 0, parts = 0, projected = 0;
      final payload = <Map<String, dynamic>>[];
      final rendered = <String, ObstacleFeature>{};
      final emittedIds = <String>{};
      var supportCount = 0;
      final anchorCells = <String>{};
      String cell(double x, double y) =>
          '${(x * 10000).floor()}:${(y * 10000).floor()}';
      // Source feature admission and attachment anchors have separate budgets.
      final Iterable<(ObstacleFeature, bool)> candidates = focus == null
          ? {
              for (final f in [...features, ...supports]) f.id: f,
            }.values.map((f) => (f, !categories.contains(f.category)))
          : [
              ...features.map((f) => (f, false)),
              ...supports.map((f) => (f, true)),
            ];
      for (final (f, supportOnly) in candidates) {
        if (focus != null && buildSlice.elapsedMicroseconds >= 4000) {
          finishBuildSlice();
          count('payloadBuildYields', 1);
          await Future<void>.delayed(Duration.zero);
          if (!current()) return;
          buildSlice.reset();
        }
        if (emittedIds.contains(f.id)) continue;
        if (supportOnly && focus != null) {
          if (f.parts.length != 1 || f.parts.first.kind != 'Point') continue;
          final a = f.parts.first.coordinates.first;
          if (!anchorCells.contains(cell(a[0], a[1]))) continue;
        }
        final size = f.parts.fold<int>(0, (n, p) => n + p.coordinates.length);
        if ((focus == null && payload.length >= 1200) ||
            (!supportOnly && rendered.length >= featureLimit) ||
            (supportOnly && supportCount >= 1200) ||
            vertices + size > (focus?.quality == true ? 60000 : 40000) ||
            parts + f.parts.length > (focus?.quality == true ? 6000 : 4000)) {
          continue;
        }
        emittedIds.add(f.id);
        if (supportOnly) supportCount++;
        if (!supportOnly && focus != null) {
          for (final p in f.parts.where((p) => p.kind == 'LineString')) {
            for (final a in p.coordinates) {
              for (var x = -1; x <= 1; x++) {
                for (var y = -1; y <= 1; y++) {
                  anchorCells.add(
                    '${(a[0] * 10000).floor() + x}:${(a[1] * 10000).floor() + y}',
                  );
                }
              }
            }
          }
        }
        vertices += size;
        parts += f.parts.length;
        final converted = <Map<String, dynamic>>[];
        for (final p in f.parts) {
          final positions = p.coordinates
              .map(
                (a) => <double?>[
                  a[0],
                  a[1],
                  p.mode == 'absolute' && a.length == 3
                      ? heights.ellipsoidHeight(a[0], a[1], a[2])
                      : null,
                ],
              )
              .toList();
          final elevated = positions.every((p) => p[2] != null);
          // For an isolated Point, the published maxHeightAGL describes
          // the actual object height at the same position. For a line or
          // polygon it may apply anywhere on the feature, not each vertex.
          final agl = double.tryParse(f.attributes['maxHeightAGL'] ?? '');
          final heightAgl =
              p.kind == 'Point' &&
                  f.parts.length == 1 &&
                  agl != null &&
                  agl.isFinite &&
                  agl > 0 &&
                  agl < 1500
              ? agl
              : null;
          if (!elevated && heightAgl == null) projected++;
          converted.add({
            'kind': p.kind,
            'elevated': elevated,
            'coordinates': positions,
            'heightAgl': ?heightAgl,
          });
        }
        // Optional OSM-style tags from imported metadata refine only the
        // schematic model selection. The BAZL obstacle classification and
        // source geometry remain authoritative for safety/route analysis.
        const towerKeys = <String>{
          'man_made',
          'tower:type',
          'tower:construction',
          'construction',
          'power',
          'communication:mobile_phone',
          'communication:radio',
          'communication:television',
        };
        final osmTags = <String, String>{
          for (final entry in f.attributes.entries)
            if (towerKeys.contains(entry.key) && entry.value.length <= 100)
              entry.key: entry.value,
        };
        payload.add({
          'id': f.id,
          'category': f.category.name,
          'sourceType': f.sourceType,
          if (osmTags.isNotEmpty) 'osmTags': osmTags,
          if (supportOnly) 'supportOnly': true,
          'parts': converted,
        });
        // Encode each feature inside the cooperative slice, rather than one
        // large synchronous serialization of the complete population.
        canonicalEntries[f.id] = jsonEncode(payload.last);
        if (!supportOnly) rendered[f.id] = f;
      }
      if (!current()) return;
      final canonicalIds = canonicalEntries.keys.toList()..sort();
      final header = jsonEncode([snapshot.key, modelsVisible, featureLimit]);
      // Preserve the previous canonical JSON byte representation.
      final canonicalBody = canonicalIds
          .map((id) => canonicalEntries[id]!)
          .join(',');
      final signature =
          '${header.substring(0, header.length - 1)},[$canonicalBody]]';
      final near = <ObstacleFeature>[];
      if (focus != null) {
        for (final f in allCandidates) {
          if (buildSlice.elapsedMicroseconds >= 4000) {
            finishBuildSlice();
            count('payloadBuildYields', 1);
            await Future<void>.delayed(Duration.zero);
            if (!current()) return;
            buildSlice.reset();
          }
          if (focus.protectedNear(f)) near.add(f);
        }
      }
      if (metrics != null) {
        metrics['featureLimit'] = featureLimit;
        metrics['candidateFeatures'] = focus == null
            ? features.length
            : allCandidates.length;
        metrics['attachmentAnchors'] = supportCount;
        metrics['omittedFeatures'] =
            (focus == null ? features.length : allCandidates.length) -
            rendered.length;
        if (focus != null) {
          final admittedNear = near
              .where((f) => rendered.containsKey(f.id))
              .toList();
          metrics['protectedNearFeatures'] = admittedNear.length;
          metrics['protectedPowerLines'] = admittedNear
              .where(
                (f) =>
                    ObstacleFocus.isCable(f) &&
                    f.category == ObstacleCategory.powerLines,
              )
              .length;
          metrics['protectedCableways'] = admittedNear
              .where(
                (f) =>
                    ObstacleFocus.isCable(f) &&
                    f.category == ObstacleCategory.cableways,
              )
              .length;
          metrics['retainedLandmarks'] = rendered.values
              .where(
                (f) =>
                    ObstacleFocus.landmarkHeight(f) > 0 &&
                    retainedIds.contains(f.id),
              )
              .length;
          metrics['nearCandidates'] = near.length;
          metrics['nearCandidateSaturated'] = nearCandidateSaturated ? 1 : 0;
          metrics['nearFeatureCoverageRatio'] = near.isEmpty
              ? 1
              : admittedNear.length / near.length;
        }
      }
      if (buildClock != null) {
        finishBuildSlice();
        count('payloadBuildMs', buildClock.elapsedMicroseconds / 1000);
        count('payloadBuildCpuMs', buildCpuUs / 1000);
      }
      final nearIds =
          near
              .where((f) => rendered.containsKey(f.id))
              .map((f) => f.id)
              .toList()
            ..sort();
      final preparationState =
          focus != null &&
              (nearCandidateSaturated || nearIds.length != near.length)
          ? 'partial'
          : 'committed';
      void recordAdmission(Map<String, ObstacleFeature> next) {
        final previousIds = _rendered.keys.toSet();
        count(
          'admissionAdditions',
          next.keys.where((id) => !previousIds.contains(id)).length,
        );
        count(
          'admissionEvictions',
          previousIds.where((id) => !next.containsKey(id)).length,
        );
        count('retentionHits', next.keys.where(previousIds.contains).length);
        if (focus != null) {
          final ahead = focus.predicted;
          count(
            'prefetchHits',
            next.values
                .where(
                  (f) =>
                      !previousIds.contains(f.id) &&
                      !focus.protectedNear(f) &&
                      ahead.protectedNear(f),
                )
                .length,
          );
        }
      }

      if (vectorsVisible && _sentVectors != signature) {
        _preparationSignature = null;
        if (focus != null && _rendered.isEmpty && rendered.length > 240) {
          // Publish nearby hazards before preparing distant visual scenery.
          // Include the independent attachment-only points; for the first
          // slice also retain source points used as cable anchors.
          final first = <Map<String, dynamic>>[];
          final firstIds = <String>{};
          final firstCells = <String>{};
          for (final f in payload) {
            if (f['supportOnly'] == true) continue;
            final source = rendered[f['id']]!;
            final distance = focus.proximity(source).distance;
            final nearCable =
                (source.category == ObstacleCategory.powerLines ||
                    source.category == ObstacleCategory.cableways) &&
                source.parts.any((p) => p.kind == 'LineString') &&
                distance <= 3000;
            if (firstIds.length >= 240 && distance > 1500 && !nearCable) {
              continue;
            }
            first.add(f);
            firstIds.add(f['id'] as String);
            for (final p in source.parts.where((p) => p.kind == 'LineString')) {
              for (final a in p.coordinates) {
                for (var x = -1; x <= 1; x++) {
                  for (var y = -1; y <= 1; y++) {
                    firstCells.add(
                      '${(a[0] * 10000).floor() + x}:${(a[1] * 10000).floor() + y}',
                    );
                  }
                }
              }
            }
          }
          var anchors = 0;
          for (final f in payload) {
            if (firstIds.contains(f['id']) || anchors >= 1200) continue;
            final ps = f['parts'] as List;
            if (ps.length != 1 || ps.first['kind'] != 'Point') continue;
            final a = (ps.first['coordinates'] as List).first as List;
            if (!firstCells.contains(
              cell((a[0] as num).toDouble(), (a[1] as num).toDouble()),
            )) {
              continue;
            }
            first.add({...f, 'supportOnly': true});
            anchors++;
          }
          if (firstIds.length < rendered.length && firstIds.isNotEmpty) {
            final revision = ++_revision;
            await send({
              'type': 'set-obstacle-vectors',
              'revision': revision,
              'useModels': modelsVisible,
              'featureLimit': featureLimit,
              'features': first,
            });
            if (!_disposed && _ready && revision == _revision) {
              final admitted = {for (final id in firstIds) id: rendered[id]!};
              recordAdmission(admitted);
              _rendered = admitted;
              _populationHash = ObstacleFocus.populationHash(admitted.keys);
              _sentVectors = null;
              _admissionKey = admissionKey;
            }
            if (flightId != null && current()) {
              await _reportPreparation(
                flightId,
                preparationState,
                nearIds: nearIds,
              );
            }
            count('nearFirstPublications', 1);
            if (!current()) return;
            await Future<void>.delayed(Duration.zero);
            if (!current()) return;
          }
        }
        final revision = ++_revision;
        await send({
          'type': 'set-obstacle-vectors',
          'useModels': modelsVisible,
          if (focus != null) 'featureLimit': featureLimit,
          'revision': revision,
          'features': payload,
        });
        if (!_disposed && _ready && revision == _revision) {
          recordAdmission(rendered);
          _rendered = rendered;
          _populationHash = ObstacleFocus.populationHash(rendered.keys);
          _sentVectors = signature;
          _admissionKey = admissionKey;
        }
      }
      if (!current()) return;
      if (flightId != null && vectorsVisible) {
        await _reportPreparation(flightId, preparationState, nearIds: nearIds);
      }
      if (!current()) return;
      if (hazardsVisible) {
        final hazardPayload = <Map<String, dynamic>>[];
        var hazardVertices = 0, hazardParts = 0;
        for (final f in payload) {
          if (focus != null && f['supportOnly'] == true ||
              hazardPayload.length >= 1200) {
            continue;
          }
          final ps = f['parts'] as List;
          final n = ps.fold<int>(
            0,
            (n, p) => n + (p['coordinates'] as List).length,
          );
          if (hazardVertices + n > 40000 || hazardParts + ps.length > 4000) {
            continue;
          }
          hazardVertices += n;
          hazardParts += ps.length;
          hazardPayload.add(f);
        }
        final hazardSignature = jsonEncode([
          snapshot.key,
          bufferMeters,
          hazardPayload,
        ]);
        if (_sentHazards != hazardSignature) {
          final revision = ++_hazardRevision;
          await send({
            'type': 'set-hazard-areas',
            'revision': revision,
            'bufferMeters': bufferMeters,
            'features': hazardPayload,
          });
          if (!_disposed && _ready && revision == _hazardRevision) {
            _hazardsRendered = {
              for (final f in hazardPayload)
                if (rendered.containsKey(f['id']))
                  f['id'] as String: rendered[f['id']]!,
            };
            _sentHazards = hazardSignature;
          }
          if (!current()) return;
        }
      }
      final limited =
          (focus == null ? features.length : allCandidates.length) >
          rendered.length;
      vectorStatus =
          '${rendered.length} nearby obstacles${limited ? (focus == null ? ' · display limit reached; zoom in' : ' · prioritized display limit reached') : ''}'
          '${projected > 0 ? ' · $projected ground markers (height unavailable/unsupported)' : ''}';
      vectorError = null;
      _notify();
    } catch (e) {
      count('failedUpdates', 1);
      if (current()) {
        vectorError = 'Obstacle preview unavailable: $e';
        _notify();
      }
    } finally {
      if (clock != null) {
        count('viewportWallMs', clock.elapsedMicroseconds / 1000);
      }
      if (_runningViewport == operation) {
        _runningViewport = null;
        if (_queuedFocus && current()) {
          _queuedFocus = false;
          _debounce = Timer(
            const Duration(milliseconds: 250),
            () => unawaited(updateViewport()),
          );
        } else {
          _queuedFocus = false;
        }
      }
    }
  }

  @override
  void dispose() {
    _residencyExpiry?.cancel();
    _disposed = true;
    _query++;
    _debounce?.cancel();
    provider.removeListener(_providerChanged);
    if (_ownsProvider) provider.dispose();
    super.dispose();
  }
}
