import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/globe/globe_controller.dart';
import 'package:fpvmanager/features/home/developer_benchmark.dart';
import 'package:fpvmanager/features/home/developer_performance_recording.dart';
import 'package:fpvmanager/features/simulation/simulation_settings.dart';

void main() {
  test('streaming study isolates controls and preserves the Acro matrix', () {
    final cases = BenchmarkCase.order(1, streamingStudy: true).toList();
    expect(cases, hasLength(11));
    expect(cases.map((c) => c.id).toSet(), hasLength(cases.length));
    expect(cases.first.layers, cases.last.layers);
    expect(
      cases.where((c) => c.physicsScenario == 'speed-slow-course'),
      hasLength(2),
    );
    expect(
      cases.where((c) => c.physicsScenario == 'speed-probe-control'),
      hasLength(1),
    );
    expect(cases.where((c) => !c.buildings), hasLength(1));
    expect(
      cases.every((c) => c.rf && c.infrastructure?.collisions == true),
      isTrue,
    );
    expect(
      BenchmarkCase.order(2, streamingStudy: true),
      cases.reversed.toList(),
    );
    for (final variant in cases) {
      expect(
        benchmarkSpeedPlan({
          'scenario': variant.physicsScenario,
          'speedPlan': {'heading': 1},
        }),
        {
          'course': {'heading': 1},
        },
      );
    }
  });

  test('native layer diagnostic matrix keeps reference, independent controls and repeated course', () {
    final cases = BenchmarkCase.order(1, nativeLayerStudy: true).toList();
    expect(cases, hasLength(27));
    expect(cases.map((c) => c.id).toSet(), hasLength(27));
    expect(cases.first.layers, cases[22].layers);
    expect(cases[22].id, 'native-repeat-180');
    expect(
      cases.where((c) => c.buildings && !c.structures && !c.vegetation),
      hasLength(5),
    );
    final fixedCache = cases[23], adaptiveCache = cases[24];
    expect(fixedCache.mobileBuildingCacheMode, 'fixed');
    expect(adaptiveCache.mobileBuildingCacheMode, 'adaptive');
    expect(fixedCache.layers, adaptiveCache.layers);
    expect(fixedCache.infrastructure, adaptiveCache.infrastructure);
    expect(fixedCache.physicsScenario, adaptiveCache.physicsScenario);
    expect(
      cases.where((c) => !c.buildings && c.structures && !c.vegetation),
      hasLength(1),
    );
    expect(
      cases.where((c) => !c.buildings && !c.structures && c.vegetation),
      hasLength(1),
    );
    expect(
      cases.where((c) => !c.buildings && !c.structures && !c.vegetation),
      hasLength(7),
    );
    expect(cases.where((c) => !c.gpuTiming), hasLength(1));
    expect(
      cases.every(
        (c) =>
            (c.rf || c.residentRenderControl) &&
            c.infrastructure?.collisions == true &&
            (c.physicsScenario == 'speed-course' ||
                c.physicsScenario == 'speed-probe-control'),
      ),
      isTrue,
    );
    for (final native in [true, false]) {
      final matched = cases.where(
        (c) =>
            c.buildings == native &&
            c.structures == native &&
            c.vegetation == native &&
            c.physicsScenario == 'speed-course',
      );
      for (final tunnels in [true, false]) {
        for (final obstacles in [true, false]) {
          expect(
            matched.any(
              (c) =>
                  c.infrastructure?.tunnels == tunnels &&
                  c.infrastructure?.vectors == obstacles &&
                  c.infrastructure?.models == obstacles,
            ),
            isTrue,
          );
        }
      }
    }
    final sprint = cases.singleWhere((c) => c.id == 'native-sprint-180');
    final near = cases.singleWhere((c) => c.id == 'native-near-only-180');
    expect(sprint.flightStreaming, FlightStreaming.sprint);
    expect(sprint.terrainHorizon, TerrainHorizon.standard);
    expect(near.flightStreaming, FlightStreaming.standard);
    expect(near.terrainHorizon, TerrainHorizon.near);
    final residual = cases.singleWhere(
      (c) => c.id == 'native-no-layers-no-infrastructure-no-probes-180',
    );
    final noLayerProbe = cases.singleWhere(
      (c) => c.id == 'native-no-layers-no-probes-180',
    );
    expect(noLayerProbe.infrastructure?.tunnels, isTrue);
    expect(noLayerProbe.infrastructure?.vectors, isTrue);
    expect(noLayerProbe.infrastructure?.models, isTrue);
    expect(noLayerProbe.physicsScenario, 'speed-probe-control');
    expect(
      cases.where((c) => c.modelProbes == ModelProbes.limited),
      hasLength(3),
    );
    final fullNoProbes = cases.singleWhere(
      (c) => c.id == 'native-full-no-probes-180',
    );
    expect(fullNoProbes.layers, cases.first.layers);
    expect(fullNoProbes.infrastructure, cases.first.infrastructure);
    expect(fullNoProbes.physicsScenario, 'speed-probe-control');
    final sprintNoProbes = cases.singleWhere(
      (c) => c.id == 'native-sprint-no-probes-180',
    );
    expect(sprintNoProbes.layers, fullNoProbes.layers);
    expect(sprintNoProbes.infrastructure, fullNoProbes.infrastructure);
    expect(sprintNoProbes.physicsScenario, fullNoProbes.physicsScenario);
    expect(sprintNoProbes.flightStreaming, FlightStreaming.sprint);
    final combined = cases.singleWhere(
      (c) => c.id == 'native-near-sprint-limited-probes-180',
    );
    expect(combined.layers, cases.first.layers);
    expect(combined.infrastructure, cases.first.infrastructure);
    expect(combined.modelProbes, ModelProbes.limited);
    expect(combined.flightStreaming, FlightStreaming.sprint);
    expect(combined.terrainHorizon, TerrainHorizon.near);
    expect(
      !residual.buildings && !residual.structures && !residual.vegetation,
      isTrue,
    );
    expect(residual.infrastructure?.tunnels, isFalse);
    expect(residual.infrastructure?.vectors, isFalse);
    expect(residual.infrastructure?.models, isFalse);
    final resident = cases.where((c) => c.residentRenderControl).toList();
    expect(resident.map((c) => c.id), [
      'native-resident-buildings-180',
      'native-resident-buildings-no-probes-180',
    ]);
    expect(
      resident.every(
        (c) =>
            !c.rf &&
            c.buildings &&
            !c.structures &&
            !c.vegetation &&
            c.infrastructure?.collisions == true &&
            c.infrastructure?.tunnels == false &&
            c.infrastructure?.vectors == false &&
            c.infrastructure?.models == false,
      ),
      isTrue,
    );
    expect(resident.first.physicsScenario, 'speed-course');
    expect(resident.last.physicsScenario, 'speed-probe-control');
    expect(
      BenchmarkCase.order(2, nativeLayerStudy: true),
      cases.reversed.toList(),
    );
  });

  test('RF-off resident motion is separate from the RF-on qualification', () {
    final variants = BenchmarkCase.nativeLayerStudyMatrix;
    final resident = variants.firstWhere((v) => v.residentRenderControl);
    final endpoint = <String, Object?>{
      'scenario': resident.physicsScenario,
      'courseMotionVerified': true,
      'terminalReason': 'speed-course-completed',
      'contacts': 0,
      'speedTest': {'rfPublications': 0, 'rfValidSteps': 0},
      'speedScenarioVerified': false,
    };
    final evidence = <String, Object?>{
      'speedPlanReproduced': true,
      'rfValidSnapshots': 0,
      'rfRequestIdStart': 42,
      'rfRequestIdEnd': 42,
    };
    expect(benchmarkSpeedEvidence(resident, endpoint, evidence), isTrue);
    expect(benchmarkSpeedEvidence(variants.first, endpoint, evidence), isFalse);
    evidence['rfRequestIdEnd'] = 43;
    expect(benchmarkSpeedEvidence(resident, endpoint, evidence), isFalse);
    evidence['rfRequestIdEnd'] = 42;
    endpoint['courseMotionVerified'] = false;
    expect(benchmarkSpeedEvidence(resident, endpoint, evidence), isFalse);
    endpoint['courseMotionVerified'] = true;
    endpoint['speedTest'] = {'rfPublications': 1, 'rfValidSteps': 0};
    expect(benchmarkSpeedEvidence(resident, endpoint, evidence), isFalse);
  });

  test('local structure scope distinguishes absent candidates from validated residents', () {
    final local = {
      'failed': 0,
      'rejectedRegions': 0,
      'pending': 0,
      'notRequested': 0,
      'acceptedNotResident': 0,
      'resident': 0,
    };
    final scope = <String, Object?>{
      'local': local,
      'radiusM': 150,
      'manifestBoundsKnown': true,
    };
    final layer = <String, Object?>{
      'visible': true,
      'layerFailed': false,
      'state': 'partial',
      'partialReason': 'global-vertical-quarantine',
      'tileFailureCount': 0,
      'verticalQualification': {
        'cameraMeshScope': scope,
        'cameraQuarantined': false,
        'cameraNotResident': false,
        'cameraCoverageUnknown': false,
      },
    };
    expect(benchmarkStructureScope(layer), 'no-local-candidates');
    local['resident'] = 1;
    expect(benchmarkStructureScope(layer), 'local-resident');
    local['pending'] = 1;
    expect(benchmarkStructureScope(layer), 'pending');
    local.remove('pending');
    expect(benchmarkStructureScope(layer), 'unknown');
    layer['tileFailureCount'] = 1;
    expect(benchmarkStructureScope(layer), 'layer-incomplete');
    expect(benchmarkStructureScope(null), 'unobserved');
  });

  test('resident comparison requires observed selection, quiet counters and terrain', () {
    final layer = {
      'visible': true,
      'state': 'ready',
      'rootLoading': false,
      'mobileBuildingCache': {
        'memoryPressure': false,
        'memoryPressureEpoch': 0,
      },
    };
    final start = <String, Object?>{
      'layerStats': {'buildings': layer},
      'pendingTerrainTiles': 0,
    };
    final end = <String, Object?>{
      'layerStats': {'buildings': layer},
      'terrainStreaming': {'pending': 0, 'peak': 0, 'batches': 0},
      'nativeRenderWork': {
        'total': {
          'layers': {
            'buildings': {
              'tiles': {'peak': 12},
            },
          },
        },
      },
    };
    final counters = <String, Object?>{
      'verified': true,
      for (final key in [
        'tileLoads',
        'tileUnloads',
        'renderableLoads',
        'renderableUnloads',
        'hierarchyLoads',
        'hierarchyUnloads',
        'tileFailureCount',
      ])
        key: 0,
      'nativeCpuWork': {'workerComputeSamples': 0},
    };
    Map evidence() =>
        benchmarkResidentRenderEvidence(start, end, {'buildings': counters});
    expect(evidence()['nativeResidentVerified'], isTrue);
    expect(evidence()['terrainQuietVerified'], isTrue);
    counters['tileLoads'] = 1;
    expect(evidence()['nativeResidentVerified'], isFalse);
    counters['tileLoads'] = 0;
    counters['nativeCpuWork'] = null;
    expect(evidence()['nativeResidentVerified'], isFalse);
    counters['nativeCpuWork'] = {'workerComputeSamples': 0};
    counters['verified'] = false;
    expect(evidence()['nativeResidentVerified'], isFalse);
    counters['verified'] = true;
    end['terrainStreaming'] = {'pending': 0, 'peak': 2, 'batches': 1};
    expect(evidence()['terrainQuietVerified'], isFalse);
    end.remove('nativeRenderWork');
    expect(evidence()['nativeResidentVerified'], isFalse);
  });

  test('resident pairs reject unmatched plans or thermal conditions', () {
    final pair = [
      for (final name in ['normal', 'no-probes'])
        <String, Object?>{
          'case': name,
          'repetition': 1,
          'residentRenderControl': true,
          'residentRenderComparisonReady': true,
          'speedPlan': {'course': 1},
          'residentThermalEvidence': 'ready',
        },
    ];
    expect(benchmarkResidentRenderPair(pair, 1)['thermallyQualified'], isTrue);
    pair.last['residentThermalEvidence'] = 'unavailable';
    expect(benchmarkResidentRenderPair(pair, 1)['thermallyQualified'], isFalse);
    expect(
      benchmarkResidentRenderPair(pair, 1)['observedResidentPair'],
      isTrue,
    );
    pair.last['speedPlan'] = {'course': 2};
    expect(
      benchmarkResidentRenderPair(pair, 1)['observedResidentPair'],
      isFalse,
    );
  });

  test('mobile cache controls verify both endpoints and generation', () {
    Map<String, Object?> observation({
      String mode = 'adaptive',
      bool applicable = true,
      bool enabled = true,
      int mib = 48,
      int cap = 64,
      int generation = 1,
      int pressureEpoch = 0,
      int recoveries = 0,
      bool pressure = false,
    }) => {
      'residencyGeneration': generation,
      'mobileBuildingCache': {
        'mode': mode,
        'applicable': applicable,
        'enabled': enabled,
        'initialMiB': 32,
        'maximumMiB': cap,
        'cacheBytes': mib * 1048576,
        'memoryPressureEpoch': pressureEpoch,
        'memoryRecoveries': recoveries,
        'memoryPressure': pressure,
      },
    };
    final a = observation();
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'adaptive',
        a,
        observation(mib: 64),
      )['mobileBuildingCacheVerified'],
      isTrue,
    );
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'adaptive',
        a,
        observation(mib: 65),
      )['mobileBuildingCacheVerified'],
      isFalse,
    );
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'adaptive',
        a,
        observation(generation: 2),
      )['mobileBuildingCacheVerified'],
      isFalse,
    );
    final fixed = observation(mode: 'fixed', enabled: false, mib: 32, cap: 32);
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'fixed',
        fixed,
        fixed,
      )['mobileBuildingCacheVerified'],
      isTrue,
    );
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'fixed',
        fixed,
        a,
      )['mobileBuildingCacheVerified'],
      isFalse,
    );
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'fixed',
        fixed,
        null,
      )['mobileBuildingCacheVerified'],
      isFalse,
    );
    final desktop = observation(
      mode: 'fixed',
      applicable: false,
      enabled: false,
    );
    final result = benchmarkMobileBuildingCacheEvidence(
      'fixed',
      desktop,
      desktop,
    );
    expect(result['mobileBuildingCacheVerified'], isTrue);
    expect(result['mobileBuildingCacheApplicable'], isFalse);
    expect(result['mobileBuildingCacheComparisonReady'], isFalse);
    final afterRecover = observation(pressureEpoch: 1, recoveries: 1);
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'adaptive',
        a,
        afterRecover,
      )['mobileBuildingCacheVerified'],
      isFalse,
    );
    final blocked = observation(
      mode: 'adaptive',
      applicable: false,
      enabled: false,
      pressure: true,
      pressureEpoch: 1,
    );
    final unavailable = benchmarkMobileBuildingCacheEvidence(
      'adaptive',
      blocked,
      blocked,
    );
    expect(unavailable['mobileBuildingCacheComparisonReady'], isFalse);
    expect(
      unavailable['mobileBuildingCacheUnavailableReason'],
      'memory-pressure',
    );
    expect(
      benchmarkMobileBuildingCacheEvidence(
        'adaptive',
        afterRecover,
        afterRecover,
      )['mobileBuildingCacheComparisonReady'],
      isTrue,
    );
  });

  test('isolation evidence ignores only disabled-layer quarantine', () {
    final requested = {'buildings': true, 'structures': false};
    final observed = {'buildings', 'structures'};
    final visible = {'buildings'};
    Map evidence(Set<String> incomplete) => benchmarkLayerVisibilityEvidence(
      requested,
      observed,
      visible,
      incomplete,
    );
    expect(evidence({'structures'})['layerVisibilityVerified'], isTrue);
    expect(evidence({'buildings'})['requestedIncompleteLayers'], ['buildings']);
    expect(evidence({'buildings'})['layerVisibilityVerified'], isFalse);
    expect(
      benchmarkLayerVisibilityEvidence(
        requested,
        {'buildings'},
        visible,
        {},
      )['layerVisibilityVerified'],
      isFalse,
    );
    expect(
      benchmarkLayerVisibilityEvidence(
        requested,
        observed,
        observed,
        {},
      )['layerVisibilityVerified'],
      isFalse,
    );
  });

  test('normalized streaming counters reject changed generations', () {
    final start = {
      'buildings': <String, Object?>{
        'residencyGeneration': 1,
        'tileLoads': 10,
        'tileReloads': 2,
        'tileRapidReloads': 1,
        'tileUnloads': 3,
        'tileFailureCount': 0,
        'cacheGrowths': 0,
        'visualSse': {'relaxedCalls': 90},
        'distantRequests': {
          'admitted': 30,
          'deferred': 2,
          'settled': 20,
          'schedulerDeferred': 10,
        },
        'nativeCpu': {
          'workerComputeSamples': 20,
          'workerBvhTotalMs': 100,
          'workerExtractTotalMs': 50,
          'reloadCacheHits': 2,
        },
      },
    };
    final end = {
      'buildings': <String, Object?>{
        'residencyGeneration': 1,
        'tileLoads': 30,
        'tileReloads': 8,
        'tileRapidReloads': 4,
        'tileUnloads': 5,
        'tileFailureCount': 1,
        'cacheGrowths': 2,
        'visualSse': {'relaxedCalls': 310},
        'distantRequests': {
          'admitted': 50,
          'deferred': 12,
          'settled': 40,
          'schedulerDeferred': 10,
        },
        'nativeCpu': {
          'workerComputeSamples': 30,
          'workerBvhTotalMs': 140,
          'workerExtractTotalMs': 70,
          'reloadCacheHits': 8,
        },
      },
    };
    Map stats() => benchmarkStreamingDelta(start, end, 10)['buildings'] as Map;

    expect(stats()['verified'], isTrue);
    expect(stats()['tileLoadsPerSimSecond'], 2);
    expect(stats()['tileUnloads'], 2);
    expect(stats()['tileReloads'], 6);
    expect(stats()['tileRapidReloadsPerSimSecond'], .3);
    expect(stats()['visualSseRelaxedCalls'], 220);
    expect(stats()['distantRequests'], {
      'admitted': 20,
      'deferred': 10,
      'settled': 20,
      'schedulerDeferred': 0,
    });
    expect(stats()['nativeCpuWork'], {
      'workerComputeSamples': 10,
      'workerBvhTotalMs': 40,
      'workerExtractTotalMs': 20,
      'reloadCacheHits': 6,
    });

    // Older builds and unsupported runtimes may omit the optional counter.
    end['buildings']!.remove('visualSse');
    expect(stats()['verified'], isTrue);
    expect(stats().containsKey('visualSseRelaxedCalls'), isFalse);

    // A counter reset must not be interpreted as negative work.
    end['buildings']!['visualSse'] = {'relaxedCalls': 10};
    expect(stats().containsKey('visualSseRelaxedCalls'), isFalse);

    // A genuine unchanged counter is distinguishable from missing evidence.
    end['buildings']!['visualSse'] = {'relaxedCalls': 90};
    expect(stats()['visualSseRelaxedCalls'], 0);

    end['buildings']!['visualSse'] = {'relaxedCalls': 310};
    end['buildings']!['residencyGeneration'] = 2;
    expect(stats()['verified'], isFalse);
    expect(stats().containsKey('visualSseRelaxedCalls'), isFalse);
    expect(stats().containsKey('distantRequests'), isFalse);
    expect(stats().containsKey('nativeCpuWork'), isFalse);
  });

  test(
    'individual Acro case selection and sanitized benchmark failure categories',
    () {
      for (final c in BenchmarkCase.speedAcroMatrix) {
        expect(
          BenchmarkCase.order(
            3,
            speedAcro: true,
            speedScenario: c.physicsScenario,
          ),
          [c],
        );
      }
      expect(
        benchmarkFailureCategory(StateError('Replay timeout')),
        'replay-watchdog',
      );
      expect(
        benchmarkFailureCategory(StateError('private provider URL')),
        'state-error',
      );
      expect(
        benchmarkFailureCategory(
          StateError(
            'BKG experimental replay requires terrain-relative AGL waypoints',
          ),
        ),
        'benchmark-terrain',
      );
      expect(
        benchmarkTerrainFailure(
          StateError('Benchmark terrain changed; prepare the route again'),
        ),
        contains('start the benchmark again'),
      );
      expect(
        benchmarkTerrainFailure(StateError('private provider URL')),
        isNull,
      );
      expect(benchmarkReferenceSite(46.70620996, 8.5992555), 'Wassen');
      expect(benchmarkReferenceSite(46.94756522, 7.44766831), 'Bern Altstadt');
    },
  );
  test('urban streaming matrix covers the four complete profile passes', () {
    final cases = BenchmarkCase.urbanStreamingMatrix;
    expect(cases.map((c) => c.graphicsProfile?.name), [
      'quality',
      'balanced',
      'performance',
      'compatibility',
    ]);
    expect(
      cases.every((c) => c.rf && c.physicsScenario == 'speed-course'),
      isTrue,
    );
    expect(
      BenchmarkCase.order(2, urbanStreaming: true),
      cases.reversed.toList(),
    );
  });
  test(
    'speed acro matrix keeps all nine physics cases and compares exact targets',
    () {
      final cases = BenchmarkCase.speedAcroMatrix;
      expect(cases.map((c) => c.physicsScenario), [
        'speed-course',
        'speed-terrain-course',
        'native-slow-contact',
        'native-fast-contact',
        'native-structure-slow-contact',
        'native-structure-fast-contact',
        'native-roof-contact',
        'native-deck-contact',
        'bridge-pier-contact',
      ]);
      expect(
        cases.every((c) => c.rf && c.infrastructure?.collisions == true),
        isTrue,
      );
      expect(BenchmarkCase.order(2, speedAcro: true), cases.reversed.toList());
      final endpoint = {
        'scenario': 'native-fast-contact',
        'target': {
          'key': 'tile',
          'triangle': 1,
          'signature': 'face',
          'kind': 'structure',
          'world': {'x': 1},
        },
        'approachPlan': {'runway': 320},
      };
      expect(benchmarkSpeedPlan(endpoint), isNotNull);
      expect(benchmarkSpeedPlan({'scenario': 'native-fast-contact'}), isNull);
      expect(
        benchmarkSpeedPlan({
          ...endpoint,
          'target': {'triangle': 2},
        }),
        isNot(benchmarkSpeedPlan(endpoint)),
      );
    },
  );
  test('thermal adaptive matrix compares the same 3 km RF flight at four targets and fixed baseline', () {
    final cases = BenchmarkCase.thermalAdaptiveMatrix;
    expect(cases.map((c) => c.adaptiveTargetFps), [null, 30, 60, 90, 120]);
    expect(cases.map((c) => c.adaptive), [false, true, true, true, true]);
    expect(
      cases.every(
        (c) =>
            c.rfDistance == 3000 &&
            c.rf &&
            c.physicsScenario == 'rf-continuous' &&
            c.infrastructure?.collisions == true,
      ),
      isTrue,
    );
    expect(
      BenchmarkCase.order(2, thermalAdaptive: true),
      cases.reversed.toList(),
    );
  });
  test('continuous RF validation requires range, full step coverage, availability and both time limits', () {
    final endpoint = <String, Object?>{
      'terminalReason': 'rf-range-reached',
      'contacts': 0,
      'blockedSteps': 0,
      'steps': 10000,
      'rfContinuity': <String, Object?>{
        'validSteps': 9950,
        'invalidSteps': 50,
        'maxInvalidSteps': 60,
        'maxPublicationIntervalMs': 1500,
        'publications': 20,
        'maxRangeMeters': 999.0,
      },
    };
    expect(benchmarkRfContinuityVerified(endpoint, 1000, 120), isTrue);
    Map altered(String key, Object value) => {
      ...endpoint,
      'rfContinuity': {...(endpoint['rfContinuity'] as Map), key: value},
    };
    expect(
      benchmarkRfContinuityVerified(altered('maxInvalidSteps', 61), 1000, 120),
      isFalse,
    );
    expect(
      benchmarkRfContinuityVerified(
        altered('maxPublicationIntervalMs', 1501),
        1000,
        120,
      ),
      isFalse,
    );
    expect(
      benchmarkRfContinuityVerified(altered('validSteps', 9800), 1000, 120),
      isFalse,
    );
    expect(
      benchmarkRfContinuityVerified(altered('maxRangeMeters', 950), 1000, 120),
      isFalse,
    );
    expect(
      benchmarkRfContinuityVerified({...endpoint, 'contacts': 1}, 1000, 120),
      isFalse,
    );
  });
  test('authoritative Fresnel activation must meet actual loss threshold and delay', () {
    final activation = <String, Object?>{
      'id': 2,
      'visibility': 'fresnelIntrusion',
      'ageMs': 100,
      'activationAgeMs': 300,
      'activationQuality': .02,
      'lossThreshold': .2,
      'lossTimeSeconds': .6,
      'activationDelaySeconds': .6,
      'authoritative': true,
    };
    final endpoint = <String, Object?>{
      'contacts': 0,
      'blockedSteps': 0,
      'liveRescueActivationVerified': true,
      'rfPublicationEvidence': [
        {'id': 1, 'visibility': 'clear', 'ageMs': 100},
        {'id': 2, 'visibility': 'fresnelIntrusion', 'ageMs': 100},
      ],
      'rfActivationEvidence': activation,
    };
    expect(
      benchmarkGeographicRfVerified(endpoint, failsafe: true, rescue: true),
      isTrue,
    );
    expect(
      benchmarkGeographicRfVerified(
        {
          ...endpoint,
          'rfActivationEvidence': {...activation, 'activationQuality': .3},
        },
        failsafe: true,
        rescue: true,
      ),
      isFalse,
    );
    expect(
      benchmarkGeographicRfVerified(
        {
          ...endpoint,
          'rfActivationEvidence': {...activation, 'lossTimeSeconds': .1},
        },
        failsafe: true,
        rescue: true,
      ),
      isFalse,
    );
    expect(
      benchmarkGeographicRfVerified(
        {
          ...endpoint,
          'rfActivationEvidence': {...activation, 'activationAgeMs': 5000},
        },
        failsafe: true,
        rescue: true,
      ),
      isFalse,
    );
  });

  test(
    'distance, hold and rescue matrices preserve independent Acro baseline',
    () {
      for (final matrix in [
        BenchmarkCase.rfDistanceMatrix,
        BenchmarkCase.rfFailsafeMatrix,
        BenchmarkCase.rfRescueMatrix,
      ]) {
        expect(matrix.map((c) => c.rfDistance), [
          100,
          500,
          1000,
          3000,
          5000,
          10000,
          20000,
          50000,
        ]);
        expect(matrix.every((c) => c.rf && !c.adaptive), isTrue);
      }
      expect(
        BenchmarkCase.rfDistanceMatrix.every((c) => !c.rfFailsafe),
        isTrue,
      );
      expect(
        BenchmarkCase.rfFailsafeMatrix.every(
          (c) => c.rfFailsafe && !c.rfRescue,
        ),
        isTrue,
      );
      expect(
        BenchmarkCase.rfRescueMatrix.every((c) => c.rfFailsafe && c.rfRescue),
        isTrue,
      );
    },
  );
  test('continuous RF matrix is distinct from stationary RF cases', () {
    expect(BenchmarkCase.rfContinuousMatrix.map((c) => c.rfDistance), [
      1000,
      3000,
      5000,
      10000,
    ]);
    expect(
      BenchmarkCase.order(1, acro: true, rfContinuous: true),
      BenchmarkCase.rfContinuousMatrix,
    );
    expect(
      BenchmarkCase.rfContinuousMatrix.every(
        (c) => c.physicsScenario == 'rf-continuous' && !c.rfFailsafe,
      ),
      isTrue,
    );
  });
  test('live activation evidence validates an early Hold but rejects stale or missing evidence', () {
    final endpoint = <String, Object?>{
      'contacts': 0,
      'blockedSteps': 0,
      'liveFailsafeHoldVerified': true,
      'rfPublicationEvidence': [
        {'id': 1, 'visibility': 'clear', 'ageMs': 100},
        {'id': 2, 'visibility': 'obstructed', 'ageMs': 300},
      ],
      'rfActivationEvidence': {
        'id': 3,
        'visibility': 'obstructed',
        'ageMs': 200,
        'activationAgeMs': 800,
      },
    };
    expect(
      benchmarkGeographicRfVerified(endpoint, failsafe: true, rescue: false),
      isTrue,
    );
    expect(
      benchmarkGeographicRfVerified(
        {...endpoint, 'rfActivationEvidence': null},
        failsafe: true,
        rescue: false,
      ),
      isFalse,
    );
    expect(
      benchmarkGeographicRfVerified(
        {
          ...endpoint,
          'rfActivationEvidence': {
            'id': 3,
            'visibility': 'obstructed',
            'ageMs': 5000,
          },
        },
        failsafe: true,
        rescue: false,
      ),
      isFalse,
    );
  });
  test(
    'dynamics fingerprint ignores presentation but preserves physical settings',
    () {
      String hash(Map<String, dynamic> config, {bool collisions = true}) =>
          benchmarkDynamicsHash(
            benchmarkDynamicsProjection(
              config,
              rfProfiles: {'a': 1},
              antennaHeight: 2,
              collisionEnabled: collisions,
            ),
          );
      final original = <String, dynamic>{
        'physicsStepHz': 120,
        'rotation': {'roll': 1, 'pitch': 2},
        'graphicsProfile': 'quality',
        'signalHud': {'analogNoise': true},
      };
      expect(
        hash(original),
        hash({
          ...original,
          'graphicsProfile': 'balanced',
          'rotation': {'pitch': 2, 'roll': 1},
          'signalHud': {'analogNoise': false},
        }),
      );
      expect(hash(original), isNot(hash({...original, 'physicsStepHz': 60})));
      expect(hash(original), isNot(hash(original, collisions: false)));
    },
  );

  test('Acro matrix adds four explicit validation scenarios', () {
    expect(BenchmarkCase.acroMatrix.length, 8);
    expect(BenchmarkCase.acroMatrix.skip(4).map((c) => c.physicsScenario), [
      'terrain-drop',
      'model-approach',
      'ridge-passage',
      'rf-regression',
    ]);
    expect(BenchmarkCase.acroMatrix.every((c) => c.rf && !c.adaptive), isTrue);
    expect(
      BenchmarkCase.order(2, acro: true).first,
      BenchmarkCase.acroMatrix.last,
    );
  });
  test(
    'physics matrix isolates detail instrumentation and collision policy',
    () {
      final cases = BenchmarkCase.physicsMatrix;
      expect(cases.map((c) => c.physicsPhases), [true, false, true, false]);
      expect(cases.map((c) => c.infrastructure?.collisions), [
        true,
        true,
        false,
        false,
      ]);
      expect(cases.every((c) => !c.adaptive && c.rf), isTrue);
    },
  );
  test('coverage requires acknowledged revision and report identity', () {
    final discovery = {
      'localRevision': 7,
      'reportedRevision': 7,
      'reportedReportId': 4,
      'reportPending': 0,
    };
    final vectors = {
      'publishedRevision': 7,
      'protectedRevision': 7,
      'protectedReportId': 4,
    };
    expect(
      benchmarkObstacleCoverageRevisionMatches(discovery, vectors),
      isTrue,
    );
    expect(
      benchmarkObstacleCoverageRevisionMatches({
        ...discovery,
        'reportPending': 1,
      }, vectors),
      isFalse,
    );
    expect(
      benchmarkObstacleCoverageRevisionMatches({
        ...discovery,
        'localRevision': 8,
      }, vectors),
      isFalse,
    );
    expect(
      benchmarkObstacleCoverageRevisionMatches(discovery, {
        ...vectors,
        'protectedReportId': 3,
      }),
      isFalse,
    );
  });
  test('adaptive matrix isolates opt-in rendering and collision policy', () {
    final cases = BenchmarkCase.adaptiveMatrix;
    expect(cases.length, 4);
    expect(cases.map((c) => c.adaptive), [false, true, false, true]);
    expect(cases.map((c) => c.infrastructure?.collisions), [
      true,
      true,
      false,
      false,
    ]);
    expect(cases.every((c) => c.rf && c.sse == 24 && c.cacheMiB == 16), isTrue);
    expect(BenchmarkCase.structureMatrix.every((c) => !c.adaptive), isTrue);
  });
  test('obstacle comparison requires all currently eligible models ready', () {
    expect(
      benchmarkObstacleModelsComplete({
        'eligible': 0,
        'readyEligible': 0,
        'failed': 0,
      }),
      isFalse,
    );
    expect(
      benchmarkObstacleModelsComplete({
        'eligible': 616,
        'readyEligible': 10,
        'failed': 0,
      }),
      isFalse,
    );
    expect(
      benchmarkObstacleModelsComplete({
        'eligible': 616,
        'readyEligible': 616,
        'failed': 0,
      }),
      isTrue,
    );
    expect(
      benchmarkObstacleModelsComplete({
        'eligible': 616,
        'readyEligible': 616,
        'failed': 1,
      }),
      isFalse,
    );
    expect(benchmarkObstacleModelsComplete({'ready': 616}), isFalse);
  });
  test('support-on runs require actual geometry in their intended mode', () {
    expect(
      benchmarkSupportGeometryObserved(0, computed: 0, visible: 0),
      isFalse,
    );
    expect(
      benchmarkSupportGeometryObserved(0, computed: 5, visible: 0),
      isFalse,
    );
    expect(
      benchmarkSupportGeometryObserved(0, computed: 5, visible: 5),
      isTrue,
    );
    expect(
      benchmarkSupportGeometryObserved(1, computed: 5, visible: 0),
      isFalse,
    );
    expect(
      benchmarkSupportGeometryObserved(2, computed: 5, visible: 0),
      isTrue,
    );
  });
  test(
    'benchmark matrix isolates layers and radio; second pass reverses order',
    () {
      final cases = BenchmarkCase.matrix;
      expect(cases.length, 6);
      expect(cases.first.layers.values.every((value) => value), isTrue);
      expect(cases.first.rf, isTrue);
      for (final entry in [
        (cases[1], 'buildings'),
        (cases[2], 'structures'),
        (cases[3], 'vegetation'),
      ]) {
        expect(entry.$1.layers[entry.$2], isFalse);
        expect(entry.$1.layers.values.where((value) => !value).length, 1);
        expect(entry.$1.rf, isTrue);
      }
      expect(cases[4].layers.values.every((value) => !value), isTrue);
      expect(cases[5].layers, cases.first.layers);
      expect(cases[5].rf, isFalse);
      expect(BenchmarkCase.order(2).toList(), cases.reversed.toList());
    },
  );

  test('structure matrix changes one factor at a time and rotates repeats', () {
    final cases = BenchmarkCase.structureMatrix;
    expect(cases.length, 12);
    final reference = cases.first;
    expect(reference.structureTuning, {
      'sse': 24,
      'cacheMiB': 16,
      'bridgeSupports': true,
      'bridgeMode': 0,
    });
    for (final variant in cases.skip(1)) {
      expect(variant.layers, reference.layers);
      expect(variant.rf, isTrue);
      expect(
        [
          variant.sse != reference.sse,
          variant.cacheMiB != reference.cacheMiB,
          variant.bridgeSupports != reference.bridgeSupports,
          variant.gpuTiming != reference.gpuTiming,
          variant.bridgeMode != reference.bridgeMode,
        ].where((changed) => changed).length,
        1,
      );
    }
    expect(
      BenchmarkCase.order(2, tuning: true).toList(),
      cases.reversed.toList(),
    );
    expect(BenchmarkCase.order(3, tuning: true).toSet(), cases.toSet());
    expect(BenchmarkCase.order(3, tuning: true).first, cases[6]);
  });

  test(
    'infrastructure matrix isolates model addition and collision preference',
    () {
      final cases = BenchmarkCase.infrastructureMatrix;
      expect(cases.length, 7);
      final vectors = cases.singleWhere(
        (c) => c.id == 'infrastructure-vectors',
      );
      final models = cases.singleWhere((c) => c.id == 'infrastructure-models');
      final noCollision = cases.singleWhere(
        (c) => c.id == 'infrastructure-models-no-collisions',
      );
      expect(vectors.infrastructure!.vectors, isTrue);
      expect(vectors.infrastructure!.models, isFalse);
      expect(models.infrastructure!.vectors, isTrue);
      expect(models.infrastructure!.models, isTrue);
      expect(noCollision.infrastructure, (
        tunnels: false,
        vectors: true,
        models: true,
        collisions: false,
      ));
      expect(models.structureTuning, noCollision.structureTuning);
      expect(
        cases.every((c) => c.layers.values.every((v) => v) && c.rf),
        isTrue,
      );
      expect(
        BenchmarkCase.order(2, infrastructure: true).toList(),
        cases.reversed.toList(),
      );
      expect(
        BenchmarkCase.order(3, infrastructure: true).toSet(),
        cases.toSet(),
      );
    },
  );

  test(
    'discovery matrix keeps the reference settings for each paired pass',
    () {
      final reference = BenchmarkCase.structureMatrix.first;
      final discovery = BenchmarkCase.discoveryMatrix.single;
      expect(discovery.structureTuning, reference.structureTuning);
      expect(discovery.layers, reference.layers);
      expect(discovery.rf, isTrue);
      for (var repetition = 1; repetition <= 3; repetition++) {
        expect(
          BenchmarkCase.order(repetition, discovery: true).single,
          discovery,
        );
      }
    },
  );

  test('benchmark summary uses quantiles of snapshots, not raw frames', () {
    expect(benchmarkPercentile([], .5), isNull);
    expect(benchmarkPercentile([40, 10, 30, 20], .5), 25);
    expect(benchmarkPercentile([10, 20, 30], .1), 12);
  });

  test('benchmark start diagnostics retain only known safe stages', () {
    expect(
      benchmarkStartFailureStage(
        StateError('Benchmark flight start failed: graphics'),
      ),
      'graphics',
    );
    expect(
      benchmarkStartFailureStage(
        StateError('Benchmark flight start failed: graphics private URL'),
      ),
      isNull,
    );
    expect(benchmarkStartFailureStage(StateError('network URL')), isNull);
    expect(benchmarkStartFailureStage(Exception('graphics')), isNull);
  });

  test('developer mode is required before any benchmark command', () async {
    final globe = GlobeController();
    addTearDown(globe.dispose);
    expect(globe.developerMenusEnabled, isFalse);
    expect(globe.beginBenchmark, throwsStateError);
    expect(globe.benchmarkActive, isFalse);
    await expectLater(
      globe.setBenchmarkLayers(BenchmarkCase.matrix.first.layers),
      throwsStateError,
    );
  });

  test(
    'automatic recording labels runs in JSON and CSV without route positions',
    () {
      final recording = DeveloperPerformanceRecording();
      final metadata = <String, Object?>{'kind': 'route-playback-benchmark'};
      recording.start(metadata: metadata);
      recording.add(
        {
          'renderFps': 30,
          'latitude': 46.7,
          'bridgeSupports': {
            'supportTransformHash': 'abc12345',
            'publishedTransformHash': '1234abcd',
            'geometryReady': true,
            'chunkBuilds': 2,
            'lastRemovalReason': 'outside-area',
            'supportAudit': 'abc12345:outside-area',
            'supportPositionChanged': 0,
          },
        },
        {
          'benchmarkCase': 'no-structures',
          'benchmarkRepetition': 1,
          'benchmarkRouteSha256': 'fixture-hash',
        },
      );
      metadata['status'] = 'completed';
      recording.stop();
      final document =
          jsonDecode(utf8.decode(recording.encode(csv: false))) as Map;
      expect(document['benchmark']['status'], 'completed');
      expect(document['samples'][0]['benchmarkCase'], 'no-structures');
      expect(document['samples'][0]['latitude'], isNull);
      expect(
        document['samples'][0]['bridgeSupports.supportTransformHash'],
        'abc12345',
      );
      expect(
        document['samples'][0]['bridgeSupports.publishedTransformHash'],
        '1234abcd',
      );
      expect(document['samples'][0]['bridgeSupports.geometryReady'], true);
      expect(document['samples'][0]['bridgeSupports.chunkBuilds'], 2);
      expect(
        document['samples'][0]['bridgeSupports.lastRemovalReason'],
        'outside-area',
      );
      expect(
        document['samples'][0]['bridgeSupports.supportAudit'],
        'abc12345:outside-area',
      );
      expect(
        utf8.decode(recording.encode(csv: true)),
        contains('no-structures'),
      );
      recording.clear();
      recording.start();
      final manual =
          jsonDecode(utf8.decode(recording.encode(csv: false))) as Map;
      expect(manual.containsKey('benchmark'), isFalse);
    },
  );
}
