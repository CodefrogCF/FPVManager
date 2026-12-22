import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/home/developer_performance_recording.dart';

void main() {
  test('recording is explicit, bounded and exports only selected metrics', () {
    final recording = DeveloperPerformanceRecording();
    final sample = <String, dynamic>{
      'renderFps': 60,
      'rf': {'errorDetail': 'private URL', 'samples': 27},
      'layerStats': {
        'buildings': {'pending': 4},
      },
      'mainThreadLongTasks': {'supported': true, 'count': 2},
      'sceneCommands': {'count': 15},
      'bridgeSupports': {'groundHits': 5, 'groundMisses': 1},
      'bridgeCommands': {'completed': 3},
      'sceneTileLoading': {'queued': 4},
      'terrainRequests': {
        'render': {'rootCacheHits': 2},
      },
      'latitude': 52,
      'renderer': {'renderer': '=formula'},
    };
    recording.add(sample, {});
    expect(recording.count, 0);
    recording.start();
    for (var i = 0; i <= DeveloperPerformanceRecording.maxSamples; i++) {
      recording.add(sample, {});
    }
    expect(recording.active, isFalse);
    expect(recording.count, DeveloperPerformanceRecording.maxSamples);
    final json = utf8.decode(recording.encode(csv: false));
    expect(json, contains('layerStats.buildings.pending'));
    expect(json, contains('mainThreadLongTasks.count'));
    expect(json, contains('bridgeSupports.groundHits'));
    expect(json, contains('bridgeCommands.completed'));
    expect(json, contains('sceneCommands.count'));
    expect(json, contains('sceneTileLoading.queued'));
    expect(json, contains('terrainRequests.render.rootCacheHits'));
    expect(json, isNot(contains('private URL')));
    expect(json, isNot(contains('latitude')));
    expect(utf8.decode(recording.encode(csv: true)), contains("'=formula"));
    recording.clear();
    expect(recording.count, 0);
  });

  test('infrastructure diagnostics retain unavailable metrics and numeric data in both formats', () {
    final recording = DeveloperPerformanceRecording()..start();
    recording.add(
      {
        'infrastructure': {
          'obstacleVectors': {'admittedFeatures': 12, 'commands': null},
          'obstacleModels': {'ready': 3, 'gpuMs': null},
          'modelCollision': {'queries': 0, 'enabled': true},
        },
        'bridgeSupports': {'fullRebuilds': 4},
      },
      {'benchmarkPhase': 'measured-revisit'},
    );
    final json = jsonDecode(utf8.decode(recording.encode(csv: false))) as Map;
    final sample = (json['samples'] as List).single as Map;
    expect(sample['infrastructure.obstacleVectors.admittedFeatures'], 12);
    expect(
      sample.containsKey('infrastructure.obstacleVectors.commands'),
      isTrue,
    );
    expect(sample['infrastructure.obstacleVectors.commands'], isNull);
    expect(sample['infrastructure.modelCollision.queries'], 0);
    expect(sample['bridgeSupports.fullRebuilds'], 4);
    final csv = utf8.decode(recording.encode(csv: true));
    expect(csv, contains('infrastructure.obstacleModels.gpuMs'));
    expect(csv, contains('infrastructure.modelCollision.enabled'));
  });

  test('renderer RF and vertical qualification metrics stay separate', () {
    final recording = DeveloperPerformanceRecording()..start();
    recording.add(
      {
        'rf': {'quality': 'valid'},
        'graphicsRaster': {'msaaMode': 'x1', 'msaaSamples': 1},
        'frameHitches': {
          'count': 2,
          'recent': {
            '1': {'gapMs': 95, 'sincePreviousMs': 1012},
          },
        },
        'radioRenderer': {
          'observationErrorCategory': 'TERRAIN_UNAVAILABLE',
          'monitorEnabled': true,
          'diagnosticsEnabled': false,
          'observationQuality': 'unknown',
          'flightActive': null,
          'sceneryContinuation': {'started': 3, 'pending': true},
          'scenery': null,
        },
        'layerStats': {
          'structures': {
            'state': 'partial',
            'layerFailed': false,
            'verticalQualification': {'meshResident': 2, 'meshFailed': 0},
          },
        },
      },
      {'applicationBuildNumber': 150},
    );
    final json = jsonDecode(utf8.decode(recording.encode(csv: false))) as Map;
    final sample = (json['samples'] as List).single as Map;
    expect(sample['rf.quality'], 'valid');
    expect(sample['radioRenderer.observationQuality'], 'unknown');
    expect(sample['graphicsRaster.msaaMode'], 'x1');
    expect(sample['frameHitches.count'], 2);
    expect(sample['frameHitches.recent.1.sincePreviousMs'], 1012);
    expect(sample['graphicsRaster.msaaSamples'], 1);
    expect(
      sample['radioRenderer.observationErrorCategory'],
      'TERRAIN_UNAVAILABLE',
    );
    expect(sample['radioRenderer.monitorEnabled'], true);
    expect(sample['radioRenderer.diagnosticsEnabled'], false);
    expect(sample['radioRenderer.sceneryContinuation.started'], 3);
    expect(sample.containsKey('radioRenderer.scenery'), true);
    expect(sample['radioRenderer.scenery'], isNull);
    expect(
      sample['layerStats.structures.verticalQualification.meshResident'],
      2,
    );
    expect(sample['applicationBuildNumber'], 150);
  });

  test('benchmark limit is independent of manual recording', () {
    final recording = DeveloperPerformanceRecording(
      sampleLimit: DeveloperPerformanceRecording.maxBenchmarkSamples,
    );
    recording.start();
    for (var i = 0; i < 1501; i++) {
      recording.add(
        {
          'bridgeSupports': {'deckHits': 4, 'benchmarkSuppressed': false},
          'gpuRenderMs': {'enabled': false},
          'layerStats': {
            'structures': {
              'memoryAdjustedScreenSpaceError': 40,
              'headerBytes': 8,
            },
          },
        },
        {'benchmarkStructuresSse': 24},
      );
    }
    expect(recording.count, 1500);
    expect(recording.active, isFalse);
    expect(DeveloperPerformanceRecording().sampleLimit, 600);
    final csv = utf8.decode(recording.encode(csv: true));
    expect(csv, contains('bridgeSupports.deckHits'));
    expect(csv, contains('gpuRenderMs.enabled'));
    expect(
      csv,
      contains('layerStats.structures.memoryAdjustedScreenSpaceError'),
    );
  });

  test('large benchmark exports remain within the performance byte limit', () {
    final recording = DeveloperPerformanceRecording(
      sampleLimit: DeveloperPerformanceRecording.maxBenchmarkSamples,
    );
    recording.start();
    final snapshot = <String, dynamic>{
      'layerStats': {
        'structures': {
          for (var i = 0; i < 100; i++)
            'syntheticLongDiagnosticMetricForExportSize$i': 12345.6789,
        },
      },
    };
    for (var i = 0; i < 1500; i++) {
      recording.add(snapshot, {'benchmarkRun': i ~/ 27 + 1});
    }
    final bytes = recording.encodeForExport(csv: false);
    expect(bytes.length, greaterThan(4 * 1024 * 1024));
    expect(
      bytes.length,
      lessThanOrEqualTo(DeveloperPerformanceRecording.maxExportBytes),
    );
    final decoded = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
    expect(decoded['samples'], hasLength(1500));
    expect(recording.encodeForExport(csv: true), isNotEmpty);
  });

  test('oversized performance export is still rejected', () {
    final recording = DeveloperPerformanceRecording();
    recording.start();
    recording.add({}, {
      'syntheticOversizedMetadata': ''.padRight(
        DeveloperPerformanceRecording.maxExportBytes + 1,
        'x',
      ),
    });
    expect(() => recording.encodeForExport(csv: false), throwsStateError);
  });
}
