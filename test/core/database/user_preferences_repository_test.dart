import 'dart:async';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/core/database/fpv_database.dart';
import 'package:fpvmanager/core/database/repositories/user_preferences_repository.dart';
import 'package:fpvmanager/core/models/user_preferences.dart';

void main() {
  late FpvDatabase database;
  late UserPreferencesRepository repository;
  setUp(() {
    database = FpvDatabase(NativeDatabase.memory());
    repository = UserPreferencesRepository(database);
  });
  tearDown(() => database.close());

  test('developer settings persist and master switch preserves the overlay preference', () async {
    await repository.savePreferences(
      const UserPreferences(
        developerMenusEnabled: true,
        developerOverlayEnabled: true,
      ),
    );
    var prefs = await repository.getPreferences();
    expect(prefs.developerMenusEnabled, isTrue);
    expect(prefs.developerOverlayEnabled, isTrue);
    await repository.savePreferences(
      prefs.copyWith(developerMenusEnabled: false),
    );
    prefs = await repository.getPreferences();
    expect(prefs.developerMenusEnabled, isFalse);
    expect(prefs.developerOverlayEnabled, isTrue);
  });

  test('defaults are returned without creating settings', () async {
    final defaults = await repository.getPreferences();
    expect(defaults.mapStyle, GlobeMapStyle.satellite);
    expect(defaults.uasZonesVisible, isFalse);
    expect(defaults.uasZonesFillOpacity, 0.20);
    expect(defaults.savedSpotsVisible, isTrue);
    expect(defaults.obstacleModelsVisible, isFalse);
    expect(defaults.sceneModelCollisionsEnabled, isFalse);
    expect(defaults.buildingAppearance, BuildingAppearance.legacy);
    expect(defaults.navigationBuildings, NavigationEnvironmentMode.inherit);
    expect(defaults.navigationVegetation, NavigationEnvironmentMode.inherit);
    expect(defaults.overlayOrder, [
      GlobeOverlay.uasZones,
      GlobeOverlay.savedSpots,
    ]);
    expect(await database.select(database.appSettings).get(), isEmpty);
  });

  test(
    'save is an atomic snapshot and upsert; reset preserves unrelated keys',
    () async {
      await database
          .into(database.appSettings)
          .insert(AppSettingsCompanion.insert(key: 'unrelated', value: 'keep'));
      final queue = StreamIterator(repository.watchPreferences());
      addTearDown(queue.cancel);
      expect(await queue.moveNext(), isTrue);
      expect(queue.current.mapStyle, GlobeMapStyle.satellite);
      await repository.savePreferences(
        const UserPreferences(
          mapStyle: GlobeMapStyle.relief,
          uasZonesVisible: true,
          uasZonesFillOpacity: .8,
          savedSpotsVisible: false,
          roadsVisible: true,
          roadsOpacity: .6,
          avalancheVisible: true,
          avalancheOpacity: .4,
          buildings3dVisible: true,
          buildingAppearance: BuildingAppearance.detail,
          vegetation3dVisible: true,
          structures3dVisible: true,
          sceneModelCollisionsEnabled: true,
          structuresOpacity: .65,
          tunnelRoutesVisible: true,
          schematicTunnel3dEnabled: true,
          tunnelRoutesOpacity: .55,
          tunnelExplorationEnabled: true,
          realisticLighting: true,
          navigationBuildings: NavigationEnvironmentMode.disabled,
          navigationVegetation: NavigationEnvironmentMode.enabled,
          hazardAreasVisible: true,
          obstacleModelsVisible: true,
          obstacleBufferMeters: 75,
          overlayOrder: [GlobeOverlay.savedSpots, GlobeOverlay.uasZones],
        ),
      );
      expect(await queue.moveNext(), isTrue);
      expect(queue.current.mapStyle, GlobeMapStyle.relief);
      expect(queue.current.uasZonesVisible, isTrue);
      expect(queue.current.uasZonesFillOpacity, .8);
      expect(queue.current.savedSpotsVisible, isFalse);
      expect(queue.current.roadsVisible, isTrue);
      expect(queue.current.roadsOpacity, .6);
      expect(queue.current.avalancheVisible, true);
      expect(queue.current.avalancheOpacity, .4);
      expect(queue.current.buildings3dVisible, isTrue);
      expect(queue.current.buildingAppearance, BuildingAppearance.detail);
      expect(queue.current.vegetation3dVisible, isTrue);
      expect(queue.current.structures3dVisible, isTrue);
      expect(queue.current.sceneModelCollisionsEnabled, isTrue);
      expect(queue.current.structuresOpacity, .65);
      expect(queue.current.tunnelRoutesVisible, isTrue);
      expect(queue.current.schematicTunnel3dEnabled, isTrue);
      expect(queue.current.tunnelRoutesOpacity, .55);
      expect(queue.current.tunnelExplorationEnabled, isTrue);
      expect(queue.current.realisticLighting, isTrue);
      final reopened = await UserPreferencesRepository(database)
          .getPreferences();
      expect(reopened.navigationBuildings, NavigationEnvironmentMode.disabled);
      expect(reopened.navigationVegetation, NavigationEnvironmentMode.enabled);
      expect(reopened.structures3dVisible, isTrue);
      expect(reopened.buildingAppearance, BuildingAppearance.detail);
      expect(reopened.sceneModelCollisionsEnabled, isTrue);
      expect(reopened.structuresOpacity, .65);
      expect(reopened.tunnelRoutesVisible, isTrue);
      expect(reopened.schematicTunnel3dEnabled, isTrue);
      expect(reopened.tunnelRoutesOpacity, .55);
      expect(reopened.tunnelExplorationEnabled, isTrue);
      expect(queue.current.hazardAreasVisible, isTrue);
      expect(queue.current.obstacleModelsVisible, isTrue);
      expect(
        (await UserPreferencesRepository(
          database,
        ).getPreferences()).obstacleModelsVisible,
        isTrue,
      );
      expect(queue.current.obstacleBufferMeters, 75);
      expect(queue.current.overlayOrder.first, GlobeOverlay.savedSpots);
      final rows = await database.select(database.appSettings).get();
      // 37 FPVManager-owned keys, including the complete simulator settings,
      // failsafe, signal HUD, scene collision and building appearance,
      // plus the unrelated key.
      expect(rows, hasLength(38));
      final stored = {for (final row in rows) row.key: row.value};
      expect(stored['map.scene.buildingAppearance'], 'detail');
      expect(stored['map.scene.structures'], 'true');
      expect(stored['map.scene.modelCollisions'], 'true');
      expect(stored['map.scene.structures.opacity'], '0.65');
      expect(stored['map.scene.tunnelRoutes'], 'true');
      expect(stored['map.scene.schematicTunnels3d'], 'true');
      expect(stored['map.scene.tunnelRoutes.opacity'], '0.55');
      expect(stored['map.scene.tunnelExploration'], 'true');
      expect(
        rows.singleWhere((row) => row.key == 'map.outdoor.v1').value,
        '{}',
      );
      expect(
        rows
            .where((row) => row.key != 'unrelated')
            .map((row) => row.updatedAt)
            .toSet(),
        hasLength(1),
      );
      await repository.savePreferences(
        const UserPreferences(
          mapStyle: GlobeMapStyle.topographic,
          uasZonesFillOpacity: 0,
        ),
      );
      expect(
        (await repository.getPreferences()).mapStyle,
        GlobeMapStyle.topographic,
      );
      final updatedRows = await database.select(database.appSettings).get();
      expect(updatedRows, hasLength(38));
      expect(
        updatedRows
            .singleWhere((row) => row.key == 'map.scene.buildingAppearance')
            .value,
        'legacy',
      );
      final resetToDefaults = await repository.getPreferences();
      expect(resetToDefaults.structures3dVisible, isFalse);
      expect(resetToDefaults.sceneModelCollisionsEnabled, isFalse);
      expect(resetToDefaults.structuresOpacity, 1.0);
      expect(resetToDefaults.buildingAppearance, BuildingAppearance.legacy);
      expect(resetToDefaults.tunnelRoutesVisible, isFalse);
      expect(resetToDefaults.schematicTunnel3dEnabled, isFalse);
      expect(resetToDefaults.tunnelRoutesOpacity, .85);
      expect(resetToDefaults.tunnelExplorationEnabled, isFalse);
      await repository.resetPreferences();
      expect(
        (await repository.getPreferences()).obstacleModelsVisible,
        isFalse,
      );
      expect(
        (await repository.getPreferences()).mapStyle,
        GlobeMapStyle.satellite,
      );
      expect((await repository.getPreferences()).structures3dVisible, isFalse);
      expect(
        (await repository.getPreferences()).sceneModelCollisionsEnabled,
        isFalse,
      );
      expect((await repository.getPreferences()).tunnelRoutesVisible, isFalse);
      expect(
        (await repository.getPreferences()).tunnelExplorationEnabled,
        isFalse,
      );
      expect(
        (await database.select(database.appSettings).get()).single.key,
        'unrelated',
      );
    },
  );

  test('invalid opacity cannot overwrite saved preferences', () async {
    await repository.savePreferences(
      const UserPreferences(mapStyle: GlobeMapStyle.relief),
    );
    for (final opacity in [-.01, 1.01, double.nan, double.infinity]) {
      await expectLater(
        () => repository.savePreferences(
          UserPreferences(uasZonesFillOpacity: opacity),
        ),
        throwsArgumentError,
      );
      expect(
        (await repository.getPreferences()).mapStyle,
        GlobeMapStyle.relief,
      );
    }
  });

  test('malformed owned settings fail explicitly and can be reset', () async {
    for (final entry in {
      'map.style': 'unknown',
      'map.uas.visible': 'yes',
      'map.uas.fillOpacity': 'NaN',
      'map.spots.visible': 'yes',
      'navigation.scene.buildings': 'yes',
      'navigation.scene.vegetation': 'unknown',
      'map.overlayOrder': '["savedSpots","savedSpots"]',
    }.entries) {
      await database
          .into(database.appSettings)
          .insert(
            AppSettingsCompanion.insert(key: entry.key, value: entry.value),
          );
      await expectLater(repository.getPreferences, throwsFormatException);
      await expectLater(
        repository.watchPreferences(),
        emitsError(isFormatException),
      );
      await repository.resetPreferences();
      expect((await repository.getPreferences()).uasZonesFillOpacity, .2);
    }
  });

  test(
    'old three-key settings gain defaults without being rewritten',
    () async {
      await database
          .into(database.appSettings)
          .insert(
            AppSettingsCompanion.insert(key: 'map.style', value: 'relief'),
          );
      final preferences = await repository.getPreferences();
      expect(preferences.mapStyle, GlobeMapStyle.relief);
      expect(preferences.savedSpotsVisible, isTrue);
      expect(preferences.overlayOrder, const UserPreferences().overlayOrder);
      expect(await database.select(database.appSettings).get(), hasLength(1));
    },
  );

  test('invalid overlay orders cannot overwrite preferences', () async {
    for (final order in [
      <GlobeOverlay>[],
      [GlobeOverlay.savedSpots],
      [GlobeOverlay.uasZones, GlobeOverlay.uasZones],
    ]) {
      await expectLater(
        () => repository.savePreferences(UserPreferences(overlayOrder: order)),
        throwsArgumentError,
      );
    }
    for (final raw in [
      'null',
      '{}',
      '[]',
      '["unknown","savedSpots"]',
      '[1,2]',
    ]) {
      await database
          .into(database.appSettings)
          .insertOnConflictUpdate(
            AppSettingsCompanion.insert(key: 'map.overlayOrder', value: raw),
          );
      await expectLater(repository.getPreferences, throwsFormatException);
    }
  });

  test('saving snapshots a caller-owned mutable overlay list', () async {
    final order = [GlobeOverlay.savedSpots, GlobeOverlay.uasZones];
    final saving = repository.savePreferences(
      UserPreferences(overlayOrder: order),
    );
    order.clear();
    await saving;
    expect((await repository.getPreferences()).overlayOrder, [
      GlobeOverlay.savedSpots,
      GlobeOverlay.uasZones,
    ]);
  });
  test('scenery edits persist independently, reset one edit and retain other settings', () async {
    final concrete = DriftUserPreferencesRepository(database);
    final edit = <String, dynamic>{
      'alignment': {'latitude': 52.484, 'longitude': 13.79, 'scale': 16.01},
      'heightOffsetM': 0.25,
      'replaceBuildings': true,
      'buildingRegions': <dynamic>[],
      'clipTerrain': false,
      'terrainRegions': <dynamic>[],
    };
    expect(await concrete.getSceneryEdits(), isEmpty);
    await concrete.saveSceneryEdit('test-one', edit);
    await concrete.saveSceneryEdit('test-two', edit);
    await concrete.saveSceneryPreference('test-one', false);
    final reopened = DriftUserPreferencesRepository(database);
    expect((await reopened.getSceneryEdits())['test-one'], edit);
    await reopened.saveSceneryEdit('test-one', null);
    expect((await reopened.getSceneryEdits()).keys, ['test-two']);
    expect((await reopened.getSceneryPreferences())['test-one'], false);
    await expectLater(
      reopened.saveSceneryEdit('../bad', edit),
      throwsArgumentError,
    );
  });
}
