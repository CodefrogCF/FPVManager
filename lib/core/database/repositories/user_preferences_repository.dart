import 'dart:convert';

import 'package:drift/drift.dart';

import '../../models/user_preferences.dart';
import '../../../features/simulation/simulation_settings.dart';
import '../../../features/simulation/signal_hud_settings.dart';
import '../../../features/simulation/failsafe_settings.dart';
import '../../models/outdoor_layer.dart';
import '../../../features/obstacles/obstacle_models.dart';
import '../fpv_database.dart';

abstract interface class UserPreferencesRepository {
  static UserPreferences validatePersistedRows(List<AppSetting> rows) =>
      DriftUserPreferencesRepository._read(rows);
  const factory UserPreferencesRepository(FpvDatabase database) =
      DriftUserPreferencesRepository;

  Future<UserPreferences> getPreferences();
  Stream<UserPreferences> watchPreferences();
  Future<void> savePreferences(UserPreferences preferences);
  Future<void> resetPreferences();
}

/// Local preferences only. Unknown settings are preserved; malformed owned
/// settings raise FormatException so callers can offer explicit recovery.
final class DriftUserPreferencesRepository
    implements UserPreferencesRepository {
  const DriftUserPreferencesRepository(this._database);
  final FpvDatabase _database;
  FpvDatabase get database => _database;
  static const _sceneryKey = 'map.scenery.enabled.v1';

  Future<Map<String, bool>> getSceneryPreferences() async {
    final row = await (_database.select(
      _database.appSettings,
    )..where((table) => table.key.equals(_sceneryKey))).getSingleOrNull();
    if (row == null) return {};
    final decoded = jsonDecode(row.value);
    if (decoded is! Map<String, dynamic> ||
        decoded.length > 64 ||
        decoded.entries.any(
          (entry) =>
              !RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(entry.key) ||
              entry.value is! bool,
        )) {
      throw const FormatException('Invalid scenery preferences');
    }
    return decoded.map((key, value) => MapEntry(key, value as bool));
  }

  Future<void> saveSceneryPreference(String id, bool enabled) async {
    if (!RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(id)) {
      throw ArgumentError.value(id, 'id');
    }
    await _database.transaction(() async {
      final values = await getSceneryPreferences();
      values[id] = enabled;
      if (values.length > 64) throw StateError('Too many scenery preferences');
      await _database
          .into(_database.appSettings)
          .insertOnConflictUpdate(
            AppSettingsCompanion.insert(
              key: _sceneryKey,
              value: jsonEncode(values),
              updatedAt: Value(DateTime.now().toUtc()),
            ),
          );
    });
  }

  static const _sceneryEditsKey = 'map.scenery.edits.v1';

  Future<Map<String, dynamic>> getSceneryEdits() async {
    final row = await (_database.select(
      _database.appSettings,
    )..where((table) => table.key.equals(_sceneryEditsKey))).getSingleOrNull();
    if (row == null) return {};
    if (row.value.length > 1024 * 1024) {
      throw const FormatException('Scenery edits too large');
    }
    final decoded = jsonDecode(row.value);
    if (decoded is! Map<String, dynamic> ||
        decoded.length > 64 ||
        decoded.entries.any(
          (entry) =>
              !RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(entry.key) ||
              entry.value is! Map<String, dynamic>,
        )) {
      throw const FormatException('Invalid scenery edits');
    }
    return decoded;
  }

  // Only canonical edits accepted by the renderer are stored. Its manifest
  // validator rechecks all coordinates and regions on restore.
  Future<void> saveSceneryEdit(String id, Map<String, dynamic>? edit) async {
    if (!RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(id)) {
      throw ArgumentError.value(id, 'id');
    }
    await _database.transaction(() async {
      final values = await getSceneryEdits();
      if (edit == null) {
        values.remove(id);
      } else {
        values[id] = edit;
      }
      final encoded = jsonEncode(values);
      if (values.length > 64 || encoded.length > 1024 * 1024) {
        throw StateError('Too many scenery edits');
      }
      await _database
          .into(_database.appSettings)
          .insertOnConflictUpdate(
            AppSettingsCompanion.insert(
              key: _sceneryEditsKey,
              value: encoded,
              updatedAt: Value(DateTime.now().toUtc()),
            ),
          );
    });
  }

  static const _style = 'map.style';
  static const _visible = 'map.uas.visible';
  static const _opacity = 'map.uas.fillOpacity';
  static const _spotsVisible = 'map.spots.visible';
  static const _developerMenus = 'developer.menus.enabled';
  static const _developerOverlay = 'developer.overlay.enabled';
  static const _touchControls = 'simulation.touchControls.visible';
  static const _simulation = 'simulation.settings.v1';
  static const _signalHud = 'simulation.hud.signal.v1';
  static const _failsafe = 'simulation.failsafe.v1';
  static const _roadsVisible = 'map.roads.visible';
  static const _labelsVisible = 'map.labels.visible';
  static const _roadsOpacity = 'map.roads.opacity';
  static const _avalancheVisible = 'map.avalanche.visible';
  static const _avalancheOpacity = 'map.avalanche.opacity';
  static const _buildings = 'map.scene.buildings';
  static const _buildingAppearance = 'map.scene.buildingAppearance';
  static const _vegetation = 'map.scene.vegetation';
  static const _structures = 'map.scene.structures';
  static const _sceneModelCollisions = 'map.scene.modelCollisions';
  static const _structuresOpacity = 'map.scene.structures.opacity';
  static const _tunnelRoutesOpacity = 'map.scene.tunnelRoutes.opacity';
  static const _tunnels = 'map.scene.tunnelRoutes';
  static const _schematicTunnels3d = 'map.scene.schematicTunnels3d';
  static const _exploration = 'map.scene.tunnelExploration';
  static const _lighting = 'map.scene.lighting';
  static const _navigationBuildings = 'navigation.scene.buildings';
  static const _navigationVegetation = 'navigation.scene.vegetation';
  static const _order = 'map.overlayOrder';
  static const _wmsVisible = 'map.obstacles.wms.visible';
  static const _wmsOpacity = 'map.obstacles.wms.opacity';
  static const _vectorsVisible = 'map.obstacles.vectors.visible';
  static const _modelsVisible = 'map.obstacles.vectors.models';
  static const _categories = 'map.obstacles.vectors.categories';
  static const _hazards = 'map.obstacles.hazards.visible';
  static const _buffer = 'map.obstacles.hazards.bufferMeters';
  static const _keys = [
    outdoorPreferencesKey,
    _style,
    _visible,
    _opacity,
    _spotsVisible,
    _touchControls,
    _developerMenus,
    _developerOverlay,
    _simulation,
    _signalHud,
    _failsafe,
    _order,
    _roadsVisible,
    _labelsVisible,
    _roadsOpacity,
    _avalancheVisible,
    _avalancheOpacity,
    _buildings,
    _buildingAppearance,
    _vegetation,
    _structures,
    _sceneModelCollisions,
    _structuresOpacity,
    _tunnelRoutesOpacity,
    _tunnels,
    _schematicTunnels3d,
    _exploration,
    _lighting,
    _navigationBuildings,
    _navigationVegetation,
    _wmsVisible,
    _wmsOpacity,
    _vectorsVisible,
    _modelsVisible,
    _categories,
    _hazards,
    _buffer,
  ];

  SimpleSelectStatement<$AppSettingsTable, AppSetting> _query() =>
      _database.select(_database.appSettings)
        ..where((table) => table.key.isIn(_keys));

  static UserPreferences _read(List<AppSetting> rows) {
    final values = {for (final row in rows) row.key: row.value};
    const defaults = UserPreferences();
    try {
      final style = values[_style];
      final visible = values[_visible];
      final opacity = values[_opacity];
      final spotsVisible = values[_spotsVisible];
      if (spotsVisible != null &&
          spotsVisible != 'true' &&
          spotsVisible != 'false') {
        throw const FormatException('Invalid saved spots visibility setting');
      }
      final rawOrder = values[_order];
      final decodedOrder = rawOrder == null ? null : jsonDecode(rawOrder);
      if (decodedOrder != null &&
          (decodedOrder is! List ||
              decodedOrder.any((item) => item is! String))) {
        throw const FormatException('Invalid overlay order setting');
      }
      if (rawOrder != null && decodedOrder == null) {
        throw const FormatException('Invalid overlay order setting');
      }
      final order = decodedOrder == null
          ? defaults.overlayOrder
          : (decodedOrder as List)
                .map((item) => GlobeOverlay.values.byName(item as String))
                .toList();
      UserPreferences.validateOverlayOrder(order);
      if (visible != null && visible != 'true' && visible != 'false') {
        throw const FormatException('Invalid UAS visibility setting');
      }
      final parsedOpacity = opacity == null
          ? defaults.uasZonesFillOpacity
          : double.parse(opacity);
      _validateOpacity(parsedOpacity);
      final avalancheOpacity = values[_avalancheOpacity] == null
          ? defaults.avalancheOpacity
          : double.parse(values[_avalancheOpacity]!);
      _validateOpacity(avalancheOpacity);
      bool readBool(String key, bool fallback) {
        final value = values[key];
        if (value == null) return fallback;
        if (value != 'true' && value != 'false') {
          throw FormatException('Invalid $key');
        }
        return value == 'true';
      }

      final roadsOpacity = values[_roadsOpacity] == null
          ? defaults.roadsOpacity
          : double.parse(values[_roadsOpacity]!);
      _validateOpacity(roadsOpacity);
      final structuresOpacity = values[_structuresOpacity] == null
          ? defaults.structuresOpacity
          : double.parse(values[_structuresOpacity]!);
      final tunnelRoutesOpacity = values[_tunnelRoutesOpacity] == null
          ? defaults.tunnelRoutesOpacity
          : double.parse(values[_tunnelRoutesOpacity]!);
      _validateOpacity(structuresOpacity);
      _validateOpacity(tunnelRoutesOpacity);
      final wmsOpacity = values[_wmsOpacity] == null
          ? defaults.obstacleWmsOpacity
          : double.parse(values[_wmsOpacity]!);
      _validateOpacity(wmsOpacity);
      final rawCategories = values[_categories] == null
          ? null
          : jsonDecode(values[_categories]!);
      if (rawCategories != null &&
          (rawCategories is! List ||
              rawCategories.any((c) => c is! String) ||
              rawCategories.toSet().length != rawCategories.length)) {
        throw const FormatException('Invalid obstacle category setting');
      }
      if (values[_categories] != null && rawCategories == null) {
        throw const FormatException('Invalid obstacle category setting');
      }
      final categories = rawCategories == null
          ? defaults.obstacleCategories
          : (rawCategories as List)
                .map((c) => ObstacleCategory.values.byName(c as String))
                .toSet();
      final buffer = values[_buffer] == null
          ? defaults.obstacleBufferMeters
          : double.parse(values[_buffer]!);
      UserPreferences.validateObstacleBuffer(buffer);
      return UserPreferences(
        outdoorLayers: decodeOutdoorPreferences(values[outdoorPreferencesKey]),
        mapStyle: style == null
            ? defaults.mapStyle
            : GlobeMapStyle.values.byName(style),
        uasZonesVisible: visible == null
            ? defaults.uasZonesVisible
            : visible == 'true',
        uasZonesFillOpacity: parsedOpacity,
        savedSpotsVisible: spotsVisible == null
            ? defaults.savedSpotsVisible
            : spotsVisible == 'true',
        roadsVisible: readBool(_roadsVisible, defaults.roadsVisible),
        labelsVisible: readBool(_labelsVisible, defaults.labelsVisible),
        touchControlsVisible: readBool(
          _touchControls,
          defaults.touchControlsVisible,
        ),
        developerMenusEnabled: readBool(
          _developerMenus,
          defaults.developerMenusEnabled,
        ),
        developerOverlayEnabled: readBool(
          _developerOverlay,
          defaults.developerOverlayEnabled,
        ),
        simulation: values[_simulation] == null
            ? defaults.simulation
            : SimulationSettings.fromJson(jsonDecode(values[_simulation]!)),
        signalHud: values[_signalHud] == null
            ? defaults.signalHud
            : SignalHudSettings.fromJson(jsonDecode(values[_signalHud]!)),
        failsafe: values[_failsafe] == null
            ? defaults.failsafe
            : FailsafeSettings.fromJson(jsonDecode(values[_failsafe]!)),
        roadsOpacity: roadsOpacity,
        avalancheVisible: readBool(
          _avalancheVisible,
          defaults.avalancheVisible,
        ),
        avalancheOpacity: avalancheOpacity,
        buildings3dVisible: readBool(_buildings, defaults.buildings3dVisible),
        buildingAppearance: BuildingAppearance.values.firstWhere(
          (value) => value.name == values[_buildingAppearance],
          orElse: () => defaults.buildingAppearance,
        ),
        vegetation3dVisible: readBool(
          _vegetation,
          defaults.vegetation3dVisible,
        ),
        structures3dVisible: readBool(
          _structures,
          defaults.structures3dVisible,
        ),
        sceneModelCollisionsEnabled: readBool(
          _sceneModelCollisions,
          defaults.sceneModelCollisionsEnabled,
        ),
        structuresOpacity: structuresOpacity,
        tunnelRoutesOpacity: tunnelRoutesOpacity,
        tunnelRoutesVisible: readBool(_tunnels, defaults.tunnelRoutesVisible),
        schematicTunnel3dEnabled: readBool(
          _schematicTunnels3d,
          defaults.schematicTunnel3dEnabled,
        ),
        tunnelExplorationEnabled: readBool(
          _exploration,
          defaults.tunnelExplorationEnabled,
        ),
        realisticLighting: readBool(_lighting, defaults.realisticLighting),
        navigationBuildings: values[_navigationBuildings] == null
            ? defaults.navigationBuildings
            : NavigationEnvironmentMode.values.byName(
                values[_navigationBuildings]!,
              ),
        navigationVegetation: values[_navigationVegetation] == null
            ? defaults.navigationVegetation
            : NavigationEnvironmentMode.values.byName(
                values[_navigationVegetation]!,
              ),
        obstacleWmsVisible: readBool(_wmsVisible, defaults.obstacleWmsVisible),
        obstacleWmsOpacity: wmsOpacity,
        obstacleVectorsVisible: readBool(
          _vectorsVisible,
          defaults.obstacleVectorsVisible,
        ),
        obstacleCategories: Set.unmodifiable(categories),
        obstacleModelsVisible: readBool(
          _modelsVisible,
          defaults.obstacleModelsVisible,
        ),
        hazardAreasVisible: readBool(_hazards, defaults.hazardAreasVisible),
        obstacleBufferMeters: buffer,
        overlayOrder: List.unmodifiable(order),
      );
    } on ArgumentError catch (error) {
      throw FormatException('Invalid stored preferences: $error');
    }
  }

  static void _validateOpacity(double opacity) {
    if (!opacity.isFinite || opacity < 0 || opacity > 1) {
      throw ArgumentError('UAS opacity must be finite and between 0 and 1');
    }
  }

  @override
  Future<UserPreferences> getPreferences() async => _read(await _query().get());

  @override
  Stream<UserPreferences> watchPreferences() => _query().watch().map(_read);

  @override
  Future<void> savePreferences(UserPreferences preferences) {
    final snapshot = preferences.copyWith();
    _validateOpacity(snapshot.uasZonesFillOpacity);
    _validateOpacity(snapshot.obstacleWmsOpacity);
    _validateOpacity(snapshot.roadsOpacity);
    _validateOpacity(snapshot.avalancheOpacity);
    _validateOpacity(snapshot.structuresOpacity);
    _validateOpacity(snapshot.tunnelRoutesOpacity);
    UserPreferences.validateObstacleBuffer(snapshot.obstacleBufferMeters);
    UserPreferences.validateOverlayOrder(snapshot.overlayOrder);
    final updatedAt = DateTime.now().toUtc();
    return _database.transaction(() async {
      await _database.batch((batch) {
        batch.insertAllOnConflictUpdate(_database.appSettings, [
          for (final entry in {
            _style: snapshot.mapStyle.name,
            outdoorPreferencesKey: encodeOutdoorPreferences(
              snapshot.outdoorLayers,
            ),
            _visible: snapshot.uasZonesVisible.toString(),
            _opacity: snapshot.uasZonesFillOpacity.toString(),
            _spotsVisible: snapshot.savedSpotsVisible.toString(),
            _roadsVisible: snapshot.roadsVisible.toString(),
            _labelsVisible: snapshot.labelsVisible.toString(),
            _roadsOpacity: snapshot.roadsOpacity.toString(),
            _touchControls: snapshot.touchControlsVisible.toString(),
            _developerMenus: snapshot.developerMenusEnabled.toString(),
            _developerOverlay: snapshot.developerOverlayEnabled.toString(),
            // Existing keys remain the sole authority for HUD and failsafe.
            _simulation: jsonEncode(
              snapshot.simulation.toJson()
                ..remove('signalHud')
                ..remove('failsafe'),
            ),
            _signalHud: jsonEncode(snapshot.signalHud.toJson()),
            _failsafe: jsonEncode(snapshot.failsafe.toJson()),
            _avalancheVisible: snapshot.avalancheVisible.toString(),
            _avalancheOpacity: snapshot.avalancheOpacity.toString(),
            _buildings: snapshot.buildings3dVisible.toString(),
            _buildingAppearance: snapshot.buildingAppearance.name,
            _vegetation: snapshot.vegetation3dVisible.toString(),
            _structures: snapshot.structures3dVisible.toString(),
            _sceneModelCollisions: snapshot.sceneModelCollisionsEnabled
                .toString(),
            _structuresOpacity: snapshot.structuresOpacity.toString(),
            _tunnelRoutesOpacity: snapshot.tunnelRoutesOpacity.toString(),
            _tunnels: snapshot.tunnelRoutesVisible.toString(),
            _schematicTunnels3d: snapshot.schematicTunnel3dEnabled.toString(),
            _exploration: snapshot.tunnelExplorationEnabled.toString(),
            _lighting: snapshot.realisticLighting.toString(),
            _navigationBuildings: snapshot.navigationBuildings.name,
            _navigationVegetation: snapshot.navigationVegetation.name,
            _wmsVisible: snapshot.obstacleWmsVisible.toString(),
            _wmsOpacity: snapshot.obstacleWmsOpacity.toString(),
            _vectorsVisible: snapshot.obstacleVectorsVisible.toString(),
            _modelsVisible: snapshot.obstacleModelsVisible.toString(),
            _hazards: snapshot.hazardAreasVisible.toString(),
            _buffer: snapshot.obstacleBufferMeters.toString(),
            _categories: jsonEncode(
              snapshot.obstacleCategories.map((c) => c.name).toList()..sort(),
            ),
            _order: jsonEncode(
              snapshot.overlayOrder.map((item) => item.name).toList(),
            ),
          }.entries)
            AppSettingsCompanion.insert(
              key: entry.key,
              value: entry.value,
              updatedAt: Value(updatedAt),
            ),
        ]);
      });
    });
  }

  @override
  Future<void> resetPreferences() => (_database.delete(
    _database.appSettings,
  )..where((table) => table.key.isIn(_keys))).go();
}
