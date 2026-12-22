import 'package:drift/drift.dart' show Value;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/core/database/fpv_database.dart';
import 'package:fpvmanager/core/database/repositories/drone_repository.dart';
import 'package:fpvmanager/core/localization/generated/fpv_strings.dart';
import 'package:fpvmanager/features/globe/globe_controller.dart';
import 'package:fpvmanager/features/globe/ground_view_button.dart';
import 'package:fpvmanager/features/simulation/simulation_settings.dart';
import 'package:fpvmanager/features/simulation/controller_settings.dart';
import 'package:fpvmanager/features/simulation/simulation_settings_sheet.dart';

import '../../helpers/fake_globe_renderer.dart';

final _drone = Drone(
  id: 1,
  name: 'Test quad',
  type: 'quadcopter',
  maxSpeedMetersPerSecond: 24,
  maxClimbRateMetersPerSecond: 8,
  createdAt: DateTime.utc(2026),
);

class _Drones implements DroneRepository {
  _Drones({this.fail = false});
  final bool fail;
  @override
  Future<List<Drone>> getAllDrones() async {
    if (fail) throw StateError('unavailable');
    return [_drone];
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// Match the production app's generated localization setup in widget tests.
Widget _localizedTestApp({
  required Widget home,
  Key? key,
  TransitionBuilder? builder,
}) => MaterialApp(
  key: key,
  builder: builder,
  locale: const Locale('de'),
  supportedLocales: FpvStrings.supportedLocales,
  localizationsDelegates: FpvStrings.localizationsDelegates,
  home: home,
);

void main() {
  testWidgets(
    'simulation settings test host supplies German gen-l10n strings',
    (tester) async {
      await tester.pumpWidget(
        _localizedTestApp(
          home: Builder(
            builder: (context) =>
                Text(FpvStrings.of(context).simulationFlugsimulatore761527e),
          ),
        ),
      );
      expect(find.text('Flugsimulator'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  test('profile selection uses recorded limits, defaults and supported bounds', () {
    // New simulations use Advanced; the explicit Legacy fallback is preserved.
    expect(
      const SimulationSettings().physicsModel,
      SimulationPhysicsModel.advanced,
    );
    expect(
      SimulationSettings.fromDrone(_drone).physicsModel,
      SimulationPhysicsModel.advanced,
    );
    expect(
      const SimulationSettings(physicsModel: SimulationPhysicsModel.legacy)
          .toCommand()['physicsModel'],
      'legacy',
    );
    final settings = SimulationSettings.fromDrone(_drone);
    expect(settings.maxSpeed, 24);
    expect(settings.climbSpeed, 8);
    expect(settings.acceleration, 6);
    expect(settings.toCommand().containsKey('droneId'), isFalse);
    for (final mode in SimulationFlightMode.values) {
      expect(
        SimulationSettings(flightMode: mode).toCommand()['flightMode'],
        mode.name,
      );
    }
    final missing = SimulationSettings.fromDrone(
      _drone.copyWith(
        maxSpeedMetersPerSecond: const Value(null),
        maxClimbRateMetersPerSecond: const Value(null),
      ),
    );
    expect(missing.maxSpeed, 15);
    expect(missing.climbSpeed, 5);
    expect(
      SimulationSettings.fromDrone(
        _drone.copyWith(
          maxSpeedMetersPerSecond: const Value(200),
          maxClimbRateMetersPerSecond: const Value(40),
        ),
      ).maxSpeed,
      100,
    );
    for (final invalid in [
      const SimulationSettings(cameraTiltDegrees: -1),
      const SimulationSettings(cameraTiltDegrees: 81),
      const SimulationSettings(cameraFovDegrees: 49),
      const SimulationSettings(cameraFovDegrees: 141),
      const SimulationSettings(agl: 0),
      const SimulationSettings(maxSpeed: double.nan),
      const SimulationSettings(climbSpeed: 31),
      const SimulationSettings(acceleration: 0),
      const SimulationSettings(deceleration: double.infinity),
      const SimulationSettings(acroThrustToWeight: 1),
      const SimulationSettings(acroThrustCurve: -.1),
      const SimulationSettings(acroMotorTimeConstant: double.nan),
      const SimulationSettings(acroTerminalVelocity: 121),
      const SimulationSettings(acroRollRate: 9),
      const SimulationSettings(acroPitchRate: 1501),
      const SimulationSettings(acroYawRate: double.nan),
      const SimulationSettings(acroRateExpo: -0.1),
      const SimulationSettings(acroRateExpo: 1.1),
    ]) {
      expect(invalid.validate, throwsArgumentError);
    }
  });

  test('camera tilt serialization preserves flight parameters', () {
    const original = SimulationSettings(
      flightMode: SimulationFlightMode.acro,
      graphicsProfile: SimulationGraphicsProfile.performance,
      hudStyle: SimulationHudStyle.betaflight,
      showCoordinates: true,
      acroThrustToWeight: 6,
      agl: 45,
      acroRollRate: 600,
      acroPitchRate: 420,
      acroYawRate: 250,
      acroRateExpo: .4,
    );
    final tilted = original.withCameraTilt(35);
    expect(tilted.toCommand()['cameraTiltDegrees'], 35);
    expect(tilted.toCommand()['cameraFovDegrees'], 90);
    expect(
      tilted.withCameraTilt(35, cameraFovDegrees: 120).cameraFovDegrees,
      120,
    );
    expect(tilted.agl, 45);
    expect(tilted.acroThrustToWeight, 6);
    expect(tilted.acroRollRate, 600);
    expect(tilted.acroPitchRate, 420);
    expect(tilted.acroYawRate, 250);
    expect(tilted.acroRateExpo, .4);
    expect(tilted.flightMode, SimulationFlightMode.acro);
    expect(tilted.graphicsProfile, SimulationGraphicsProfile.performance);
    expect(tilted.hudStyle, SimulationHudStyle.betaflight);
    expect(tilted.toCommand()['hudStyle'], 'betaflight');
    expect(tilted.toCommand()['showCoordinates'], true);
    expect(const SimulationSettings().toCommand()['showCoordinates'], false);
    expect(
      tilted.withCameraTilt(20, showCoordinates: false).showCoordinates,
      false,
    );
    expect(const SimulationSettings().toCommand()['hudStyle'], 'goggles');
    expect(
      tilted.withCameraTilt(20, hudStyle: SimulationHudStyle.goggles).hudStyle,
      SimulationHudStyle.goggles,
    );
    for (final profile in SimulationGraphicsProfile.values) {
      expect(
        SimulationSettings(graphicsProfile: profile)
            .toCommand()['graphicsProfile'],
        profile.name,
      );
    }
  });

  test('default Advanced Acro speed estimate uses forward drag; explicit Legacy retains the baseline', () {
    const settings = SimulationSettings();
    const legacy = SimulationSettings(
      physicsModel: SimulationPhysicsModel.legacy,
    );
    expect(settings.toCommand()['physicsModel'], 'advanced');
    expect(settings.acroEstimatedLevelSpeedKmh, closeTo(269.447, .001));
    expect(legacy.acroEstimatedLevelSpeedKmh, closeTo(159.407, .001));
    expect(settings.toCommand()['acroTerminalVelocity'], 22.5);
    expect(settings.toCommand()['acroRollRate'], 180);
    expect(settings.toCommand()['acroPitchRate'], 180);
    expect(settings.toCommand()['acroYawRate'], 180);
    expect(settings.toCommand()['acroRateExpo'], 0);
  });

  test('Acro-Physik settings preserve independent parameters and compute level-hover throttle', () {
    const physics = SimulationSettings(
      flightMode: SimulationFlightMode.acro,
      acroThrustToWeight: 6,
      acroThrustCurve: .4,
      acroMotorTimeConstant: .08,
      acroTerminalVelocity: 45,
    );
    final command = physics.toCommand();
    expect(command['acroThrustToWeight'], 6);
    expect(command['acroThrustCurve'], .4);
    expect(command['acroMotorTimeConstant'], .08);
    expect(command['acroTerminalVelocity'], 45);
    expect(const SimulationSettings().acroHoverThrottle, .5);
    expect(const SimulationSettings(acroThrustCurve: 0).acroHoverThrottle, .25);
    final hover = physics.acroHoverThrottle;
    expect(6 * (.6 * hover + .4 * hover * hover), closeTo(1, 1e-12));
  });

  group('simulation bridge', () {
    late GlobeController globe;
    late FakeGlobeRenderer peer;
    setUp(() {
      globe = GlobeController();
      peer = FakeGlobeRenderer(globe)
        ..attach()
        ..ready();
    });
    tearDown(() => globe.dispose());
    test(
      'supports selection or camera target and rejects unsupported entry',
      () async {
        await globe.enterSimulation(
          const SimulationSettings(
            agl: 40,
            acroRollRate: 600,
            acroPitchRate: 420,
            acroYawRate: 250,
            acroRateExpo: .4,
          ),
          latitude: 47,
          longitude: 8,
        );
        expect(peer.commands.last, containsPair('latitude', 47));
        expect(peer.commands.last, containsPair('agl', 40));
        expect(peer.commands.last, containsPair('acroRollRate', 600));
        expect(peer.commands.last, containsPair('acroPitchRate', 420));
        expect(peer.commands.last, containsPair('acroYawRate', 250));
        expect(peer.commands.last, containsPair('acroRateExpo', .4));
        expect(peer.commands.last, containsPair('graphicsProfile', 'balanced'));
        await globe.enterSimulation(const SimulationSettings());
        expect(peer.commands.last['type'], 'enter-simulation');
        expect(peer.commands.last.containsKey('latitude'), isFalse);
        for (final point in [(90.0, 8.0), (47.0, 181.0), (double.nan, 8.0)]) {
          await expectLater(
            globe.enterSimulation(
              const SimulationSettings(),
              latitude: point.$1,
              longitude: point.$2,
            ),
            throwsArgumentError,
          );
        }
        await expectLater(
          globe.enterSimulation(const SimulationSettings(), latitude: 47),
          throwsArgumentError,
        );
        peer.emit({
          'type': 'terrain-status',
          'state': 'unavailable',
          'reason': 'tileFailed',
        });
        await expectLater(
          globe.enterSimulation(const SimulationSettings()),
          throwsStateError,
        );
      },
    );
    test('live graphics choice remains available for the next flight and rejects unknown state values', () {
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'graphicsProfile': 'performance',
      });
      expect(
        globe.simulationGraphicsProfile,
        SimulationGraphicsProfile.performance,
      );
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'graphicsProfile': 'invalid',
      });
      expect(
        globe.simulationGraphicsProfile,
        SimulationGraphicsProfile.performance,
      );
    });
    test('live HUD choice is retained for the next flight and invalid state is ignored', () {
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'hudStyle': 'betaflight',
      });
      expect(globe.simulationHudStyle, SimulationHudStyle.betaflight);
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'hudStyle': 'unknown',
      });
      expect(globe.simulationHudStyle, SimulationHudStyle.betaflight);
    });
    test('live coordinate visibility is retained for the next flight and ignores invalid values', () {
      for (final value in [true, 'invalid', false]) {
        peer.emit({
          'type': 'simulation-state',
          'active': true,
          'pending': false,
          'showCoordinates': value,
        });
        expect(globe.simulationShowCoordinates, value != false);
      }
    });
    test('live radio assignment and throttle zero remain available in the next settings sheet', () {
      const controller = ControllerSettings(
        layout: ControllerLayout.radio,
        throttleZero: ControllerThrottleZero.bottom,
      );
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'controller': controller.toJson(),
      });
      expect(globe.simulationController!.toJson(), controller.toJson());
      peer.emit({
        'type': 'simulation-state',
        'active': true,
        'pending': false,
        'controller': {'layout': 'unknown'},
      });
      expect(globe.simulationController!.toJson(), controller.toJson());
    });
    test(
      'input requires active focused navigation and state resets on reload',
      () async {
        final frame = {'forward': 1.0};
        await globe.sendNavigationInput(frame);
        expect(
          peer.commands.where(
            (command) => command['type'] == 'navigation-input',
          ),
          isEmpty,
        );
        peer.emit({
          'type': 'simulation-state',
          'active': true,
          'pending': false,
        });
        await globe.sendNavigationInput(frame);
        expect(
          peer.commands.where(
            (command) => command['type'] == 'navigation-input',
          ),
          isEmpty,
        );
        peer.emit({'type': 'navigation-focus', 'focused': true});
        await globe.sendNavigationInput(frame);
        expect(
          peer.commands.where(
            (command) => command['type'] == 'navigation-input',
          ),
          hasLength(1),
        );
        peer.emit({'type': 'navigation-focus', 'focused': 'invalid'});
        expect(globe.navigationFocused, isTrue);
        peer.emit({
          'type': 'simulation-state',
          'active': 'invalid',
          'pending': false,
        });
        expect(globe.simulationActive, isTrue);
        await globe.exitNavigation();
        expect(peer.commands.last['type'], 'exit-simulation');
        globe.rendererLoading();
        expect(globe.simulationActive, isFalse);
        expect(globe.navigationFocused, isFalse);
      },
    );
    test('walking reuses device input without enabling flight', () async {
      peer.emit({
        'type': 'ground-view-state',
        'active': true,
        'pending': false,
      });
      peer.emit({'type': 'navigation-focus', 'focused': true});
      await globe.sendNavigationInput({'right': .5});
      expect(
        peer.commands.where((command) => command['type'] == 'navigation-input'),
        hasLength(1),
      );
      expect(globe.simulationActive, isFalse);
    });
    testWidgets(
      'shared map button cancels pending flight and exits active flight',
      (tester) async {
        await tester.pumpWidget(
          _localizedTestApp(
            home: Scaffold(body: GroundViewButton(controller: globe)),
          ),
        );
        peer.emit({
          'type': 'simulation-state',
          'active': false,
          'pending': true,
        });
        await tester.pump();
        final l10n = FpvStrings.of(
          tester.element(find.byType(GroundViewButton)),
        );
        await tester.tap(find.byTooltip(l10n.globeCancelSpawn701b7923));
        await tester.pump();
        expect(peer.commands.last['type'], 'exit-simulation');
        peer.emit({
          'type': 'simulation-state',
          'active': true,
          'pending': false,
        });
        await tester.pump();
        await tester.tap(find.byTooltip(l10n.globeReturnToGlobe687364e5));
        await tester.pump();
        expect(peer.commands.last['type'], 'exit-simulation');
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  });

  testWidgets(
    'compact settings choose profile, validate height and return explicit spawn parameters',
    (tester) async {
      tester.view.physicalSize = const Size(400, 700);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SimulationSettings? chosen;
      await tester.pumpWidget(
        _localizedTestApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  chosen = await showSimulationSettings(
                    context,
                    repository: _Drones(),
                    hasSelection: true,
                  );
                },
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      final l10n = FpvStrings.of(tester.element(find.byType(Scaffold).first));
      await tester.tap(
        find.byType(DropdownButtonFormField<SimulationFlightMode>),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.text(l10n.simulationAcroFreieDrehratena37d7b4c).last,
      );
      await tester.pumpAndSettle();
      final droneProfile = find.byKey(
        const ValueKey('simulation-drone-profile-manual'),
      );
      expect(droneProfile, findsOneWidget);
      await tester.ensureVisible(droneProfile);
      await tester.tap(droneProfile);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Test quad').last);
      await tester.pumpAndSettle();
      final fields = tester
          .widgetList<TextFormField>(find.byType(TextFormField))
          .toList();
      expect(find.byKey(const ValueKey('simulation-speed')), findsNothing);
      expect(find.byKey(const ValueKey('simulation-climb')), findsNothing);
      await tester.ensureVisible(find.byType(TextFormField).first);
      await tester.enterText(find.byType(TextFormField).first, '0');
      await tester.scrollUntilVisible(
        find.text('Flug starten'),
        250,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen, isNull);
      fields.first.controller!.text = '35,5';
      await tester.ensureVisible(find.text('Kamera & HUD'));
      await tester.tap(find.text('Kamera & HUD'));
      await tester.pumpAndSettle();
      final camera = find.byKey(const ValueKey('simulation-cameraTilt'));
      await tester.ensureVisible(camera);
      await tester.enterText(camera, '30');
      final fov = find.byKey(const ValueKey('simulation-cameraFov'));
      await tester.ensureVisible(fov);
      await tester.enterText(fov, '110');
      await tester.ensureVisible(find.text('Grafik & Tageszeit'));
      await tester.tap(find.text('Grafik & Tageszeit'));
      await tester.pumpAndSettle();
      final msaa = find.byKey(const ValueKey('simulation-msaa'));
      await tester.ensureVisible(msaa);
      await tester.tap(msaa);
      await tester.pumpAndSettle();
      await tester.tap(find.text('4×').last);
      await tester.pumpAndSettle();
      final graphics = find.byKey(const ValueKey('simulation-graphics'));
      await tester.ensureVisible(graphics);
      await tester.tap(graphics);
      await tester.pumpAndSettle();
      await tester.tap(find.text(l10n.simulationPerformance63c90455).last);
      await tester.pumpAndSettle();
      final hud = find.byKey(const ValueKey('simulation-hud'));
      await tester.ensureVisible(hud);
      await tester.tap(hud);
      await tester.pumpAndSettle();
      await tester.tap(find.text(l10n.simulationBetaflightaaa2dc4d).last);
      await tester.pumpAndSettle();
      final coordinates = find.widgetWithText(
        SwitchListTile,
        'Koordinaten im HUD anzeigen',
      );
      await tester.ensureVisible(coordinates);
      expect(tester.widget<SwitchListTile>(coordinates).value, false);
      await tester.tap(coordinates);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen!.agl, 35.5);
      expect(chosen!.cameraTiltDegrees, 30);
      expect(chosen!.cameraFovDegrees, 110);
      expect(chosen!.msaaMode, SimulationMsaa.x4);
      expect(chosen!.graphicsProfile, SimulationGraphicsProfile.performance);
      expect(chosen!.hudStyle, SimulationHudStyle.betaflight);
      expect(chosen!.showCoordinates, true);
      expect(chosen!.droneId, 1);
      expect(chosen!.flightMode, SimulationFlightMode.acro);
      expect(chosen!.maxSpeed, 24);
      expect(chosen!.climbSpeed, 8);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'Acro tuning validates collapsed fields and returns physical parameters without changing assisted limits',
    (tester) async {
      SimulationSettings? chosen;
      await tester.pumpWidget(
        _localizedTestApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  chosen = await showSimulationSettings(
                    context,
                    repository: _Drones(),
                    hasSelection: false,
                    initial: const SimulationSettings(
                      flightMode: SimulationFlightMode.acro,
                      maxSpeed: 22,
                      climbSpeed: 7,
                    ),
                  );
                },
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Schwebeschätzung: 50 %'), findsOneWidget);
      await tester.ensureVisible(find.text('Acro-Physik'));
      await tester.tap(find.text('Acro-Physik'));
      await tester.pumpAndSettle();
      final thrust = find.byKey(
        const ValueKey('simulation-acroThrustToWeight'),
      );
      await tester.ensureVisible(thrust);
      await tester.enterText(thrust, '0');
      await tester.ensureVisible(find.text('Acro-Physik'));
      await tester.tap(find.text('Acro-Physik'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen, isNull);
      expect(
        tester
            .widget<ExpansionTile>(
              find.byKey(const ValueKey('simulation-acro-physics')),
            )
            .controller!
            .isExpanded,
        isTrue,
      );
      await tester.ensureVisible(thrust);
      await tester.enterText(thrust, '6');
      for (final entry in [
        ('acroThrustCurve', '0.4'),
        ('acroMotorTimeConstant', '0.08'),
        ('acroTerminalVelocity', '45'),
      ]) {
        final field = find.byKey(ValueKey('simulation-${entry.$1}'));
        await tester.ensureVisible(field);
        await tester.enterText(field, entry.$2);
      }
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen!.acroThrustToWeight, 6);
      expect(chosen!.acroThrustCurve, .4);
      expect(chosen!.acroMotorTimeConstant, .08);
      expect(chosen!.acroTerminalVelocity, 45);
      expect(chosen!.maxSpeed, 22);
      expect(chosen!.climbSpeed, 7);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Acro-Drehraten validate collapsed fields, accept decimal comma and remain adjustable before the next flight',
    (tester) async {
      tester.view.physicalSize = const Size(400, 700);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SimulationSettings? chosen;
      await tester.pumpWidget(
        _localizedTestApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  chosen = await showSimulationSettings(
                    context,
                    repository: _Drones(),
                    hasSelection: true,
                    initial:
                        chosen?.withCameraTilt(30) ??
                        const SimulationSettings(
                          flightMode: SimulationFlightMode.acro,
                        ),
                  );
                },
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Acro-Drehraten'));
      await tester.tap(find.text('Acro-Drehraten'));
      await tester.pumpAndSettle();
      final roll = find.byKey(const ValueKey('simulation-acroRollRate'));
      await tester.ensureVisible(roll);
      await tester.enterText(roll, '0');
      await tester.ensureVisible(find.text('Acro-Drehraten'));
      await tester.tap(find.text('Acro-Drehraten'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen, isNull);
      expect(
        tester
            .widget<ExpansionTile>(
              find.byKey(const ValueKey('simulation-acro-rates')),
            )
            .controller!
            .isExpanded,
        isTrue,
      );
      for (final entry in [
        ('acroRollRate', '600'),
        ('acroPitchRate', '420'),
        ('acroYawRate', '250'),
        ('acroRateExpo', '0,4'),
      ]) {
        final field = find.byKey(ValueKey('simulation-${entry.$1}'));
        await tester.ensureVisible(field);
        await tester.enterText(field, entry.$2);
      }
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen!.acroRollRate, 600);
      expect(chosen!.acroPitchRate, 420);
      expect(chosen!.acroYawRate, 250);
      expect(chosen!.acroRateExpo, .4);
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Acro-Drehraten'));
      await tester.tap(find.text('Acro-Drehraten'));
      await tester.pumpAndSettle();
      expect(tester.widget<TextFormField>(roll).controller!.text, '600.0');
      await tester.ensureVisible(find.text('Kamera & HUD'));
      await tester.tap(find.text('Kamera & HUD'));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('simulation-cameraTilt')),
        findsOneWidget,
      );
      await tester.ensureVisible(find.byTooltip('Flugeinstellungen schließen'));
      await tester.tap(find.byTooltip('Flugeinstellungen schließen'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'switching flight modes can save despite an invalid unused draft parameter',
    (tester) async {
      for (final source in [
        SimulationFlightMode.gps,
        SimulationFlightMode.acro,
      ]) {
        SimulationSettings? chosen;
        final target = source == SimulationFlightMode.gps
            ? SimulationFlightMode.acro
            : SimulationFlightMode.gps;
        await tester.pumpWidget(
          _localizedTestApp(
            key: ValueKey(source),
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () async {
                    chosen = await showSimulationSettings(
                      context,
                      repository: _Drones(),
                      hasSelection: false,
                      initial: SimulationSettings(flightMode: source),
                    );
                  },
                  child: const Text('Open'),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Open'));
        await tester.pumpAndSettle();
        if (source == SimulationFlightMode.gps) {
          await tester.ensureVisible(find.text('Flugeigenschaften'));
          await tester.tap(find.text('Flugeigenschaften'));
          await tester.pumpAndSettle();
        }
        if (source == SimulationFlightMode.acro) {
          await tester.ensureVisible(find.text('Acro-Physik'));
          await tester.tap(find.text('Acro-Physik'));
          await tester.pumpAndSettle();
        }
        final invalid = find.byKey(
          ValueKey(
            source == SimulationFlightMode.gps
                ? 'simulation-speed'
                : 'simulation-acroThrustToWeight',
          ),
        );
        await tester.ensureVisible(invalid);
        await tester.enterText(invalid, '');
        final mode = find.byType(DropdownButtonFormField<SimulationFlightMode>);
        await tester.ensureVisible(mode);
        await tester.tap(mode);
        await tester.pumpAndSettle();
        await tester.tap(
          find
              .text(
                target == SimulationFlightMode.acro
                    ? 'Acro · freie Drehraten'
                    : 'GPS · unterstützt',
              )
              .last,
        );
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('Flug starten'));
        await tester.tap(find.text('Flug starten'));
        await tester.pumpAndSettle();
        expect(chosen!.flightMode, target);
        expect(chosen!.validate, returnsNormally);
        expect(tester.takeException(), isNull);
      }
    },
  );
  testWidgets('unavailable profiles retain a usable manual settings form', (
    tester,
  ) async {
    await tester.pumpWidget(
      _localizedTestApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showSimulationSettings(
                context,
                repository: _Drones(fail: true),
                hasSelection: false,
              ),
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('Drohnenprofile nicht verfügbar'),
      findsOneWidget,
    );
    expect(find.textContaining('Start unter der Kartenmitte'), findsOneWidget);
    await tester.tap(find.byTooltip('Flugeinstellungen schließen'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'descent effect toggles reveal numeric fields without PageStorage scroll type errors',
    (tester) async {
      tester.view.physicalSize = const Size(400, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SimulationSettings? chosen;
      await tester.pumpWidget(
        _localizedTestApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  chosen = await showSimulationSettings(
                    context,
                    repository: _Drones(),
                    hasSelection: true,
                    initial: const SimulationSettings(
                      physicsModel: SimulationPhysicsModel.advanced,
                      flightMode: SimulationFlightMode.acro,
                    ),
                  );
                },
                child: const Text('Open effects'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open effects'));
      await tester.pumpAndSettle();
      final group = find.text('Bodeneffekt & Propwash');
      await tester.ensureVisible(group);
      await tester.tap(group);
      await tester.pumpAndSettle();
      for (final (toggleKey, fieldKey) in [
        ('simulation-ground-effect', 'simulation-groundIntensity'),
        ('simulation-propwash', 'simulation-propwashIntensity'),
        ('simulation-vortex-ring', 'simulation-vortexIntensity'),
      ]) {
        final toggle = find.byKey(ValueKey(toggleKey));
        await tester.ensureVisible(toggle);
        await tester.tap(toggle);
        await tester.pumpAndSettle();
        expect(find.byKey(ValueKey(fieldKey)), findsOneWidget);
        expect(
          tester.takeException(),
          isNull,
          reason:
              'turning on $toggleKey must not restore a bool as a scroll offset',
        );
      }
      expect(
        find.byKey(const ValueKey('simulation-rotorDiameter')),
        findsOneWidget,
      );
      for (final toggleKey in [
        'simulation-ground-effect',
        'simulation-propwash',
        'simulation-vortex-ring',
      ]) {
        final toggle = find.byKey(ValueKey(toggleKey));
        await tester.ensureVisible(toggle);
        await tester.tap(toggle);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }
      await tester.ensureVisible(find.text('Flug starten'));
      await tester.tap(find.text('Flug starten'));
      await tester.pumpAndSettle();
      expect(chosen, isNotNull);
      expect(chosen!.descentAerodynamics.groundEffectEnabled, isFalse);
      expect(chosen!.descentAerodynamics.propwashEnabled, isFalse);
      expect(chosen!.descentAerodynamics.vortexRingEnabled, isFalse);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'compact flight settings keep the action reachable and details opt-in on mobile',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      for (final size in [const Size(320, 640), const Size(800, 360)]) {
        tester.view.physicalSize = size;
        SimulationSettings? chosen;
        await tester.pumpWidget(
          _localizedTestApp(
            key: ValueKey(size),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: const TextScaler.linear(1.5)),
              child: child!,
            ),
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () async {
                    chosen = await showSimulationSettings(
                      context,
                      repository: _Drones(),
                      hasSelection: true,
                    );
                  },
                  child: const Text('Open compact settings'),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Open compact settings'));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('simulation-cameraFov')),
          findsNothing,
        );
        expect(find.byKey(const ValueKey('simulation-graphics')), findsNothing);
        expect(
          find.text('Flug starten').hitTestable(),
          findsOneWidget,
          reason:
              'the primary action does not require scrolling through details',
        );
        expect(tester.takeException(), isNull);
        await tester.tap(find.text('Flug starten'));
        await tester.pumpAndSettle();
        expect(chosen, isNotNull);
        expect(chosen!.validate, returnsNormally);
        await tester.pumpWidget(const SizedBox.shrink());
      }
    },
  );
}
