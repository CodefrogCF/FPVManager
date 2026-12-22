import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/home/developer_benchmark_comparison.dart';

Map<String, dynamic> fixture({
  int fps = 60,
  String geometry = 'mesh',
  bool verified = true,
  int count = 6,
  double scale = 1,
  String validation = 'observed',
  String? thermal,
  bool? powerSave,
}) {
  final coverage = {
    'dataset': {'datasetSha256': 'dataset'},
    'revisionMatches': verified,
    'nearCoverageComplete': true,
    'nearGeometryReady': true,
    'position': {'latitude': 46.7, 'longitude': 8.6},
    'ids': ['a'],
    'features': [
      {
        'id': 'a',
        'geometrySha256': geometry,
        'contentSha256': 'content',
        'bounds': [8.6, 46.7, 8.6, 46.7],
      },
    ],
  };
  return parseBenchmarkForComparison(
    jsonEncode({
      'schemaVersion': 1,
      'application': 'FPVManager',
      'benchmark': {
        'routeSha256': 'route',
        'matrix': 'active-acro-physics-v4',
        'runs': [
          {
            'case': 'physics-detailed',
            'repetition': 1,
            'firstSample': 0,
            'sampleCount': count,
            'technicalCompletion': true,
            'scenarioValidation': validation,
            'measurementKind': 'sustained-flight',
            'effectiveDynamicsSha256': 'dynamics',
            'effectiveDynamicsSchema': 2,
            'activeFlight': {'steps': 6000},
            'medianFps': fps,
            'thermalClassification': thermal,
            'powerSaveObserved': powerSave,
            'structureTuning': {'bridgeSupports': false},
            'protectedObstacleIdsStart': coverage,
            'protectedObstacleIdsEnd': coverage,
            'obstacleCoverage': {'strictlyVerified': verified},
          },
        ],
      },
      'samples': List.generate(
        count,
        (_) => {
          'benchmarkCase': 'physics-detailed',
          'benchmarkRepetition': 1,
          'renderer.renderer': 'gpu',
          'canvas.bufferWidth': 300,
          'canvas.bufferHeight': 600,
          'canvas.resolutionScale': scale,
        },
      ),
    }),
  );
}

Map row(Map<String, dynamic> next) =>
    compareBenchmarkReports([fixture(), next])['comparisons'][0]['runs'][0]
        as Map;
void main() {
  test('fixed workload compares different platforms without calling it a regression', () {
    final report = compareBenchmarkReports([
      fixedFixture(),
      fixedFixture(platform: 'android', gpu: 'mobile-gpu', frameMs: 20),
    ]);
    final row = report['comparisons'][0]['runs'][0] as Map;
    expect(row['timingComparable'], isTrue);
    expect(row['metrics']['throughputFps']['deltaPercent'], -50);
    expect(row['metrics']['throughputFps']['regressionCandidate'], isFalse);
    final mismatch = compareBenchmarkReports([
      fixedFixture(),
      fixedFixture(commands: 17),
    ]);
    expect(mismatch['comparisons'][0]['runs'][0]['timingComparable'], isFalse);
    expect(() => fixedFixture(width: 720), throwsFormatException);
    final mixed = compareBenchmarkReports([fixedFixture(), fixture()]);
    expect(mixed['comparisons'][0]['runs'][0]['timingComparable'], isFalse);
  });

  test('flags slowdown only with equivalent coverage and settings', () {
    final compared = row(fixture(fps: 45));
    expect(compared['timingComparable'], isTrue);
    expect(compared['metrics']['medianFps']['regressionCandidate'], isTrue);
    for (final next in [
      fixture(geometry: 'changed'),
      fixture(verified: false),
      fixture(count: 2),
      fixture(scale: .85),
    ]) {
      expect(row(next)['timingComparable'], isFalse);
    }
  });
  test('separates changed thermal and power-save conditions from performance regression', () {
    for (final next in [
      fixture(fps: 40, thermal: 'severe-or-higher', powerSave: false),
      fixture(fps: 40, thermal: 'none-or-light', powerSave: true),
    ]) {
      final compared =
          compareBenchmarkReports([
                fixture(thermal: 'none-or-light', powerSave: false),
                next,
              ])['comparisons'][0]['runs'][0]
              as Map;
      expect(compared['sameDeviceConditions'], isFalse);
      expect(compared['timingComparable'], isFalse);
      expect(compared['metrics']['medianFps']['regressionCandidate'], isFalse);
    }
  });
  test('reports missing scenario evidence separately from timing', () {
    final compared = row(fixture(validation: 'not-exercised'));
    expect(compared['functionalRegression'], isTrue);
    expect(compared['timingComparable'], isFalse);
  });
}

// Separate workload from streamed geographic case comparison.
Map<String, dynamic> fixedFixture({
  String platform = 'windows',
  String gpu = 'test-gpu',
  int frameMs = 10,
  int commands = 18,
  int width = 1280,
}) => parseBenchmarkForComparison(
  jsonEncode({
    'schemaVersion': 1,
    'application': 'FPVManager',
    'benchmark': {
      'matrix': 'cross-platform-720p-v1',
      'platform': platform,
      'applicationVersion': '0.21.51',
      'runs': [
        {
          'case': 'offline-city-720p',
          'repetition': 1,
          'status': 'finished',
          'technicalCompletion': true,
          'firstSample': 0,
          'sampleCount': 9,
          'fixedReference': {
            'fixture': {
              'id': 'fpv-offline-city-720p-v1',
              'method': 'render-plus-webgl-finish-v1',
              'cesiumVersion': '1.145',
              'geometryCounts': {'boxes': 2413},
              'warmupFrames': 60,
              'measuredFrames': 180,
            },
            'raster': {
              'width': width,
              'height': 720,
              'msaa': 1,
              'webgl2': true,
            },
            'commands': {'min': commands, 'max': commands},
            'renderer': {'renderer': gpu},
            'frames': 180,
            'frameRenderMs': List.filled(180, frameMs),
            'throughputFps': 1000 / frameMs,
          },
        },
      ],
    },
    'samples': List.generate(
      9,
      (_) => {
        'benchmarkCase': 'offline-city-720p',
        'benchmarkRepetition': 1,
        'canvas.bufferWidth': width,
        'canvas.bufferHeight': 720,
      },
    ),
  }),
);
