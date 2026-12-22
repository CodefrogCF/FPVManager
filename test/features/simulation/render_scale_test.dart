import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/simulation/simulation_settings.dart';

void main() {
  test(
    'flight streaming is opt-in and survives storage and profile changes',
    () {
      final legacy = SimulationSettings.fromJson({});
      expect(legacy.terrainHorizon, TerrainHorizon.standard);
      expect(legacy.flightStreaming, FlightStreaming.standard);
      expect(legacy.modelProbes, ModelProbes.standard);
      for (final key in ['terrainHorizon', 'flightStreaming', 'modelProbes']) {
        expect(legacy.toCommand().containsKey(key), isFalse);
        expect(
          () => SimulationSettings.fromJson({key: 'disabled'}),
          throwsFormatException,
        );
      }
      final choice = legacy.withCameraTilt(
        0,
        terrainHorizon: TerrainHorizon.near,
        flightStreaming: FlightStreaming.sprint,
        modelProbes: ModelProbes.limited,
        msaaMode: SimulationMsaa.x4,
      );
      final restored = SimulationSettings.fromJson(
        choice.toJson(),
      ).withCameraTilt(10, graphicsProfile: SimulationGraphicsProfile.balanced);
      expect(restored.toCommand()['terrainHorizon'], 'near');
      expect(restored.toCommand()['flightStreaming'], 'sprint');
      expect(restored.toCommand()['modelProbes'], 'limited');
      expect(restored.toCommand()['msaaMode'], 'x4');
    },
  );

  test('MSAA selection survives persistence, camera and profile changes', () {
    expect(SimulationSettings.fromJson({}).msaaMode, SimulationMsaa.profile);
    final legacy = SimulationSettings.fromJson({'msaaMode': 'off'});
    expect(legacy.msaaMode, SimulationMsaa.x1);
    expect(legacy.toJson()['msaaMode'], 'x1');
    for (final mode in SimulationMsaa.values) {
      final settings = SimulationSettings(msaaMode: mode);
      final saved = SimulationSettings.fromJson(settings.toJson());
      final updated = saved.withCameraTilt(
        12,
        graphicsProfile: SimulationGraphicsProfile.performance,
        useProfileRenderScale: true,
      );
      expect(updated.msaaMode, mode);
      expect(updated.toCommand()['msaaMode'] ?? 'profile', mode.name);
      final reset = updated.withCameraTilt(0, msaaMode: SimulationMsaa.profile);
      expect(reset.toCommand().containsKey('msaaMode'), isFalse);
    }
    for (final invalid in ['x8', 2, null, false]) {
      expect(
        () => SimulationSettings.fromJson({'msaaMode': invalid}),
        throwsFormatException,
      );
    }
  });

  test('HD target persists independently and benchmark profiles opt out', () {
    const settings = SimulationSettings(hdFlightResolution: true);
    final restored = SimulationSettings.fromJson(settings.toJson());
    expect(restored.hdFlightResolution, isTrue);
    expect(restored.toCommand()['hdFlightResolution'], isTrue);
    expect(restored.withCameraTilt(5).hdFlightResolution, isTrue);
    final matrix = restored.withCameraTilt(0, useProfileRenderScale: true);
    expect(matrix.hdFlightResolution, isFalse);
    expect(matrix.toCommand().containsKey('hdFlightResolution'), isFalse);
    expect(SimulationSettings.fromJson({}).hdFlightResolution, isFalse);
  });

  test('adaptive settings are opt-in, round-trip and preserve baseline', () {
    expect(SimulationSettings.fromJson({}).adaptiveRendering, isFalse);
    const settings = SimulationSettings(
      adaptiveRendering: true,
      adaptiveTargetFps: 90,
      adaptiveMaxStructuresSse: 40,
      adaptiveMinRenderScale: .4,
      renderScale: .5,
    );
    final restored = SimulationSettings.fromJson(settings.toJson());
    expect(restored.toCommand()['adaptiveTargetFps'], 90);
    expect(restored.adaptiveMinRenderScale, .4);
    final fixed = restored.withCameraTilt(0, adaptiveRendering: false);
    expect(fixed.adaptiveRendering, isFalse);
    expect(fixed.renderScale, .5);
    expect(fixed.adaptiveMaxStructuresSse, 40);
    expect(
      () => const SimulationSettings(adaptiveTargetFps: 75).validate(),
      throwsArgumentError,
    );
  });
  test('render scale is optional and persists independently of profile', () {
    expect(SimulationSettings.fromJson({}).renderScale, isNull);
    expect(
      SimulationSettings.fromJson(<Object?, Object?>{
        'renderScale': .55,
        'rotation': <Object?, Object?>{'superRate': .4},
      }).renderScale,
      .55,
    );
    const settings = SimulationSettings(renderScale: .55);
    final restored = SimulationSettings.fromJson(settings.toJson());
    expect(restored.renderScale, .55);
    expect(restored.toCommand()['renderScale'], .55);
    expect(
      restored
          .withCameraTilt(
            10,
            graphicsProfile: SimulationGraphicsProfile.quality,
          )
          .renderScale,
      .55,
    );
    for (final invalid in [.39, 1.01, double.nan, double.infinity]) {
      expect(
        () => SimulationSettings(renderScale: invalid).validate(),
        throwsArgumentError,
      );
    }
  });
}
