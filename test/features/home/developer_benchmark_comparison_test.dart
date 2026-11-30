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
