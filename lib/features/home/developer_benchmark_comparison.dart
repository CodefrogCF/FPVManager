import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'benchmark_export_stub.dart'
    if (dart.library.io) 'benchmark_export_io.dart'
    as storage;

/// Local, bounded comparison of exported FPVManager diagnostic files. The
/// parser discards the raw samples after collecting renderer/canvas identity.
/// Functional equivalence and timing comparability are intentionally separate.
const benchmarkComparisonMaxBytes = storage.maxDecodedBytes;

Map<String, dynamic> parseBenchmarkBytesForComparison(Uint8List bytes) =>
    parseBenchmarkForComparison(storage.decode(bytes));

Map<String, dynamic> _map(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};
Object? _canonical(Object? value) {
  if (value is Map) {
    final keys = value.keys.cast<String>().toList()..sort();
    return {for (final key in keys) key: _canonical(value[key])};
  }
  if (value is List) return value.map(_canonical).toList();
  return value;
}

String _signature(Object? value) => jsonEncode(_canonical(value));
num? _number(Object? value) => value is num && value.isFinite ? value : null;

double? _median(Iterable<num> values) {
  final sorted = values.map((v) => v.toDouble()).toList()..sort();
  if (sorted.isEmpty) return null;
  final mid = sorted.length ~/ 2;
  return sorted.length.isOdd
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
}

Map<String, dynamic> _coverage(Object? snapshot) {
  final map = _map(snapshot);
  final dataset = _map(map['dataset']);
  final entries = map['features'];
  final features = <String, Object?>{};
  if (entries is List && entries.length <= 10000) {
    for (final raw in entries) {
      final feature = _map(raw);
      final id = feature['id'];
      if (id is String &&
          feature['geometrySha256'] is String &&
          feature['contentSha256'] is String &&
          feature['bounds'] is List) {
        if (features.containsKey(id)) {
          throw const FormatException('Duplicate obstacle identity');
        }
        features[id] = [
          feature['geometrySha256'],
          feature['contentSha256'],
          feature['bounds'],
        ];
      }
    }
  }
  final ids = map['ids'];
  return {
    'dataset': dataset['datasetSha256'],
    'features': features,
    'verified':
        map['revisionMatches'] == true &&
        map['nearCoverageComplete'] == true &&
        map['nearGeometryReady'] == true &&
        ids is List &&
        ids.length == features.length &&
        features.isNotEmpty &&
        ids.every(features.containsKey),
    'position': map['position'],
  };
}

Map<String, dynamic> _bridgeCoverage(Object? snapshot) {
  final map = _map(snapshot);
  final result = <String, dynamic>{};
  for (final key in ['computed', 'published']) {
    final raw = map[key];
    if (raw is! List || raw.length > 4096) continue;
    final byId = <String, Object?>{};
    for (final item in raw) {
      final value = _map(item);
      if (value['id'] is String) byId[value['id'] as String] = value;
    }
    result[key] = byId;
  }
  return result;
}

const _fixedMatrix = 'cross-platform-720p-v1';

Map<String, dynamic> _parseFixedReference(
  Map<String, dynamic> metadata,
  List runs,
  List samples,
) {
  final compact = <String, dynamic>{};
  for (final raw in runs) {
    final run = _map(raw);
    final reference = _map(run['fixedReference']);
    final fixture = _map(reference['fixture']);
    final raster = _map(reference['raster']);
    final commandRange = _map(reference['commands']);
    final frames = reference['frameRenderMs'];
    final repeat = run['repetition'];
    final first = run['firstSample'], count = run['sampleCount'];
    if (run['case'] != 'offline-city-720p' ||
        repeat is! int ||
        repeat < 1 ||
        repeat > 3 ||
        fixture['id'] != 'fpv-offline-city-720p-v1' ||
        fixture['method'] != 'render-plus-webgl-finish-v1' ||
        fixture['cesiumVersion'] is! String ||
        fixture['geometryCounts'] is! Map ||
        fixture['warmupFrames'] != 60 ||
        fixture['measuredFrames'] != 180 ||
        raster['width'] != 1280 ||
        raster['height'] != 720 ||
        raster['msaa'] != 1 ||
        raster['webgl2'] != true ||
        (_number(commandRange['min']) ?? 0) <= 0 ||
        reference['frames'] != 180 ||
        frames is! List ||
        frames.length != 180 ||
        frames.any((v) => _number(v) == null || (v as num) < 0) ||
        first is! int ||
        count != 9 ||
        first < 0 ||
        first + 9 > samples.length ||
        run['technicalCompletion'] != true ||
        run['status'] != 'finished') {
      throw const FormatException('Invalid fixed reference run');
    }
    final key = 'offline-city-720p#$repeat';
    if (compact.containsKey(key)) {
      throw const FormatException('Duplicate fixed reference run');
    }
    final values = frames.cast<num>().toList()..sort();
    final total = values.fold<double>(0, (sum, v) => sum + v);
    final reported = _number(reference['throughputFps']);
    if (total <= 0 ||
        reported == null ||
        (reported - 180000 / total).abs() > 0.001) {
      throw const FormatException('Inconsistent fixed reference timings');
    }
    for (final rawSample in samples.skip(first).take(9)) {
      final sample = _map(rawSample);
      if (sample['benchmarkCase'] != run['case'] ||
          sample['benchmarkRepetition'] != repeat ||
          sample['canvas.bufferWidth'] != 1280 ||
          sample['canvas.bufferHeight'] != 720) {
        throw const FormatException('Invalid fixed reference samples');
      }
    }
    compact[key] = {
      'case': 'offline-city-720p',
      'measurementKind': 'fixed-renderer-throughput',
      'fixture': fixture,
      'raster': raster,
      'commands': commandRange,
      'renderer': reference['renderer'],
      'deviceConditions': {
        'thermalClassification': run['thermalClassification'],
        'powerSaveObserved': run['powerSaveObserved'],
        'nonInteractiveObserved': run['nonInteractiveObserved'],
      },
      'metrics': {
        'throughputFps': 180000 / total,
        'medianRenderMs': (values[89] + values[90]) / 2,
        'p95RenderMs': values[170],
        'maxRenderMs': values.last,
      },
    };
  }
  return {
    'version': metadata['applicationVersion'],
    'matrix': _fixedMatrix,
    'platform': metadata['platform'],
    'runs': compact,
  };
}

Map<String, Object?> _compareFixedReference(
  Map<String, dynamic> baseline,
  Map<String, dynamic> after,
) {
  final aRuns = _map(baseline['runs']), bRuns = _map(after['runs']);
  final bothFixed =
      baseline['matrix'] == _fixedMatrix && after['matrix'] == _fixedMatrix;
  final rows = <Map<String, Object?>>[];
  final keys = {...aRuns.keys, ...bRuns.keys}.toList()..sort();
  for (final key in keys) {
    final a = _map(aRuns[key]), b = _map(bRuns[key]);
    final same =
        bothFixed &&
        a.isNotEmpty &&
        b.isNotEmpty &&
        _signature(a['fixture']) == _signature(b['fixture']) &&
        _signature(a['raster']) == _signature(b['raster']) &&
        _signature(a['commands']) == _signature(b['commands']);
    final am = _map(a['metrics']), bm = _map(b['metrics']);
    final metrics = <String, Object?>{};
    if (same) {
      for (final name in [
        'throughputFps',
        'medianRenderMs',
        'p95RenderMs',
        'maxRenderMs',
      ]) {
        final x = _number(am[name]), y = _number(bm[name]);
        if (x != null && y != null) {
          metrics[name] = {
            'before': x, 'after': y,
            'deltaPercent': x == 0 ? null : (y - x) / x * 100,
            // A GPU/platform comparison is not an application regression.
            'regressionCandidate': false,
          };
        }
      }
    }
    rows.add({
      'key': key,
      'case': 'offline-city-720p',
      'measurementKind': 'fixed-renderer-throughput',
      'timingComparable': same,
      'sameConfiguration': same,
      'missingRun': a.isEmpty || b.isEmpty,
      'beforeRenderer': a['renderer'],
      'afterRenderer': b['renderer'],
      'beforeDeviceConditions': a['deviceConditions'],
      'afterDeviceConditions': b['deviceConditions'],
      'metrics': metrics,
    });
  }
  final matched = rows.where((r) => r['timingComparable'] == true);
  final metrics = <String, Object?>{};
  for (final name in [
    'throughputFps',
    'medianRenderMs',
    'p95RenderMs',
    'maxRenderMs',
  ]) {
    final pairs = matched
        .map((r) => _map(_map(r['metrics'])[name]))
        .where((m) => m.isNotEmpty);
    final x = _median(pairs.map((m) => m['before'] as num));
    final y = _median(pairs.map((m) => m['after'] as num));
    if (x != null && y != null) {
      metrics[name] = {
        'beforeMedian': x,
        'afterMedian': y,
        'deltaPercent': x == 0 ? null : (y - x) / x * 100,
      };
    }
  }
  return {
    'baselineVersion': baseline['version'],
    'candidateVersion': after['version'],
    'baselineMatrix': baseline['matrix'],
    'candidateMatrix': after['matrix'],
    'baselinePlatform': baseline['platform'],
    'candidatePlatform': after['platform'],
    'fixedWorkload': true,
    'runs': rows,
    'cases': [
      {
        'case': 'offline-city-720p',
        'comparableRepetitions': matched.length,
        'metrics': metrics,
      },
    ],
  };
}

/// Called in an isolate on native platforms. Each file is parsed separately so
/// complete raw sample arrays from multiple 32 MiB files are not retained.
Map<String, dynamic> parseBenchmarkForComparison(String source) {
  if (source.length > benchmarkComparisonMaxBytes) {
    throw const FormatException('Benchmark too large');
  }
  final root = _map(jsonDecode(source));
  final metadata = _map(root['benchmark']);
  final runs = metadata['runs'];
  final samples = root['samples'];
  if (root['schemaVersion'] != 1 ||
      root['application'] != 'FPVManager' ||
      runs is! List ||
      runs.isEmpty ||
      runs.length > 100 ||
      samples is! List ||
      samples.length > 1500 ||
      (metadata['matrix'] != _fixedMatrix &&
          metadata['routeSha256'] is! String)) {
    throw const FormatException('Unsupported benchmark export');
  }
  if (metadata['matrix'] == _fixedMatrix) {
    return _parseFixedReference(metadata, runs, samples);
  }
  final compact = <String, dynamic>{};
  for (final raw in runs) {
    final run = _map(raw);
    final caseId = run['case'];
    final repeat = run['repetition'];
    if (caseId is! String ||
        caseId.length > 150 ||
        repeat is! int ||
        repeat < 1 ||
        repeat > 3) {
      throw const FormatException('Invalid benchmark run');
    }
    final key = '$caseId#$repeat';
    if (compact.containsKey(key)) {
      throw const FormatException('Duplicate benchmark run');
    }
    final first = run['firstSample'];
    final count = run['sampleCount'];
    final matching = <Map<String, dynamic>>[];
    if (first is int &&
        count is int &&
        first >= 0 &&
        count >= 0 &&
        first + count <= samples.length) {
      for (final item in samples.skip(first).take(count)) {
        final sample = _map(item);
        if (sample['benchmarkCase'] == caseId &&
            sample['benchmarkRepetition'] == repeat) {
          matching.add(sample);
        }
      }
    }
    final renderers =
        matching
            .map((s) => s['renderer.renderer'])
            .whereType<String>()
            .toSet()
            .toList()
          ..sort();
    final canvas =
        matching
            .map(
              (s) => _signature([
                s['canvas.bufferWidth'],
                s['canvas.bufferHeight'],
                s['canvas.resolutionScale'],
              ]),
            )
            .toSet()
            .toList()
          ..sort();
    final active = _map(run['activeFlight']);
    final infrastructure = _map(run['measuredInfrastructure']);
    final collision = _map(infrastructure['modelCollision']);
    final bridge = _map(_map(run['bridgePublication'])['lastCounters']);
    final eventMetrics = _map(
      run['rfEventMetrics'] ?? run['collisionEventMetrics'],
    );
    final stalls = _map(run['frameStalls']);
    final gaps = _map(stalls['total']);
    final metrics = <String, Object?>{
      'maxGapMs': _number(gaps['maxGapMs']),
      'gapsOver100Ms': _number(gaps['over100Ms']),
      'excessOver100Ms': _number(gaps['excessOver100Ms']),
      'firstTurnMaxMs': _number(_map(stalls['firstTurn'])['maxGapMs']),
      'medianFps': _number(run['medianFps'] ?? eventMetrics['medianFps']),
      'medianFrameP95Ms': _number(
        run['medianFrameP95Ms'] ?? eventMetrics['medianFrameP95Ms'],
      ),
      'longTaskMs': _number(_map(run['mainThreadLongTasks'])['totalMs']),
      'collisionPickMs': _number(collision['pickMs']),
      'collisionPicks': _number(collision['pickAttempts']),
      'nativeBridgePickMs': _number(bridge['nativePickMs']),
      'deckPickMs': _number(bridge['deckPickMs']),
    };
    compact[key] = {
      'case': caseId,
      'repetition': repeat,
      'technicalCompletion':
          run['technicalCompletion'] ?? run['activePhysicsVerified'],
      'validation': run['scenarioValidation'],
      'measurementKind': run['measurementKind'],
      'speedPlan': run['speedPlan'],
      'speedPlanReproduced': run['speedPlanReproduced'],
      'dynamics': run['effectiveDynamicsSha256'],
      'dynamicsSchema': run['effectiveDynamicsSchema'],
      'steps': active['steps'],
      'targetSteps': active['targetSteps'],
      'terminalReason': active['terminalReason'],
      'conditions': {
        for (final k in [
          'layers',
          'structureTuning',
          'mapSettings',
          'rfEnabled',
          'gpuTiming',
          'adaptiveRequested',
          'adaptiveTargetFpsRequested',
          'physicsPhasesRequested',
          'physicsScenario',
          'targetKmh',
          'terrainHorizon',
          'flightStreaming',
          'modelProbes',
          'requestedRfDistanceMeters',
          'liveFailsafeRequested',
          'liveGpsRescueRequested',
        ])
          k: run[k],
      },
      'renderers': renderers,
      'canvas': canvas,
      'samplesVerified':
          count is int && matching.length == count && matching.isNotEmpty,
      'sampleCount': matching.length,
      'metrics': metrics,
      'deviceConditions': {
        for (final k in [
          'thermalClassification',
          'powerSaveObserved',
          'nonInteractiveObserved',
          'keepScreenOnVerified',
        ])
          k: run[k],
      },
      'rfPlanReproduced': run['rfPlanReproduced'],
      'rfPlan': run['geographicRfPlan'],
      'obstacleStart': _coverage(run['protectedObstacleIdsStart']),
      'obstacleEnd': _coverage(run['protectedObstacleIdsEnd']),
      'strictCoverage': _map(run['obstacleCoverage'])['strictlyVerified'],
      'bridgeStart': _bridgeCoverage(run['bridgeCoverageStart']),
      'bridgeEnd': _bridgeCoverage(run['bridgeCoverageEnd']),
    };
  }
  return {
    'version': metadata['applicationVersion'],
    'matrix': metadata['matrix'],
    'route': metadata['routeSha256'],
    'platform': metadata['platform'],
    'renderConditions': {
      for (final k in [
        'platform',
        'graphicsProfile',
        'msaaMode',
        'renderScale',
        'cameraFovDegrees',
        'cameraTiltDegrees',
        'sceneTime',
        'simulationConfiguration',
        'cachePolicy',
        'routeDurationSeconds',
      ])
        k: metadata[k],
    },
    'runs': compact,
  };
}

Map<String, Object?> _compareCoverage(Object? before, Object? after) {
  final a = _map(before), b = _map(after);
  final af = _map(a['features']), bf = _map(b['features']);
  final missing = af.keys.where((id) => !bf.containsKey(id)).toList()..sort();
  final added = bf.keys.where((id) => !af.containsKey(id)).toList()..sort();
  final changed =
      af.keys
          .where(
            (id) =>
                bf.containsKey(id) && _signature(af[id]) != _signature(bf[id]),
          )
          .toList()
        ..sort();
  final sameDataset = a['dataset'] is String && a['dataset'] == b['dataset'];
  final positionsKnown = a['position'] is Map && b['position'] is Map;
  final samePosition =
      positionsKnown &&
      _positionsNear(_map(a['position']), _map(b['position']));
  return {
    'status':
        !sameDataset ||
            !samePosition ||
            a['verified'] != true ||
            b['verified'] != true
        ? 'unverified'
        : missing.isEmpty && added.isEmpty && changed.isEmpty
        ? 'equivalent'
        : 'different',
    'sameDataset': sameDataset,
    'samePosition': samePosition,
    'missing': missing,
    'added': added,
    'changed': changed,
  };
}

bool _positionsNear(Map<String, dynamic> a, Map<String, dynamic> b) {
  final lat = _number(a['latitude']), lon = _number(a['longitude']);
  final lat2 = _number(b['latitude']), lon2 = _number(b['longitude']);
  return lat != null &&
      lon != null &&
      lat2 != null &&
      lon2 != null &&
      math.sqrt(
            math.pow((lat - lat2) * 111320, 2) +
                math.pow(
                  (lon - lon2) * 111320 * math.cos(lat * math.pi / 180),
                  2,
                ),
          ) <=
          .25;
}

Map<String, Object?> _compareBridges(Object? before, Object? after) {
  final a = _map(before), b = _map(after);
  final details = <String, Object?>{};
  var observed = false;
  var different = false;
  for (final kind in ['computed', 'published']) {
    if (!a.containsKey(kind) || !b.containsKey(kind)) {
      return {'status': 'unavailable'};
    }
    final af = _map(a[kind]), bf = _map(b[kind]);
    observed = observed || af.isNotEmpty || bf.isNotEmpty;
    final missing = af.keys.where((id) => !bf.containsKey(id)).toList()..sort();
    final added = bf.keys.where((id) => !af.containsKey(id)).toList()..sort();
    final changed = af.keys.where((id) {
      if (!bf.containsKey(id)) return false;
      final x = _map(af[id]), y = _map(bf[id]);
      if (x['source'] != y['source'] ||
          x['sourceId'] != y['sourceId'] ||
          !_positionsNear(x, y)) {
        return true;
      }
      for (final k in ['top', 'bottom', 'radius']) {
        final m = _number(x[k]), n = _number(y[k]);
        if (m == null || n == null || (m - n).abs() > .01) return true;
      }
      return false;
    }).toList()..sort();
    different =
        different ||
        missing.isNotEmpty ||
        added.isNotEmpty ||
        changed.isNotEmpty;
    details[kind] = {'missing': missing, 'added': added, 'changed': changed};
  }
  return {
    'status': different
        ? 'different'
        : observed
        ? 'equivalent'
        : 'unobserved',
    ...details,
  };
}

/// Compare a baseline with each selected report; never mix warmups, event
/// tests and sustained flights, or infer regression from mismatched settings.
Map<String, dynamic> compareBenchmarkReports(
  List<Map<String, dynamic>> reports,
) {
  if (reports.length < 2 || reports.length > 4) {
    throw const FormatException('Select 2–4 benchmarks');
  }
  final baseline = reports.first;
  final comparisons = <Map<String, Object?>>[];
  for (final after in reports.skip(1)) {
    if (baseline['matrix'] == _fixedMatrix || after['matrix'] == _fixedMatrix) {
      comparisons.add(_compareFixedReference(baseline, after));
      continue;
    }
    final rows = <Map<String, Object?>>[];
    final baseRuns = _map(baseline['runs']), nextRuns = _map(after['runs']);
    final keys = {...baseRuns.keys, ...nextRuns.keys}.toList()..sort();
    for (final key in keys) {
      final a = _map(baseRuns[key]), b = _map(nextRuns[key]);
      final start = _compareCoverage(a['obstacleStart'], b['obstacleStart']);
      final end = _compareCoverage(a['obstacleEnd'], b['obstacleEnd']);
      final sameRoute = baseline['route'] == after['route'];
      final sameDynamics =
          a['dynamics'] is String &&
          a['dynamics'] == b['dynamics'] &&
          a['dynamicsSchema'] == b['dynamicsSchema'];
      final sameKind =
          a['measurementKind'] is String &&
          a['measurementKind'] == b['measurementKind'];
      final sameDuration = a['steps'] is num && a['steps'] == b['steps'];
      final sameConditions =
          _signature(a['conditions']) == _signature(b['conditions']);
      final sameSpeedPlan =
          a['speedPlanReproduced'] != false &&
          b['speedPlanReproduced'] != false &&
          _signature(a['speedPlan']) == _signature(b['speedPlan']);
      final sameConfiguration =
          sameRoute &&
          sameDynamics &&
          sameConditions &&
          sameKind &&
          sameSpeedPlan;
      final sameRendering =
          _signature(baseline['renderConditions']) ==
              _signature(after['renderConditions']) &&
          (a['renderers'] as List?)?.isNotEmpty == true &&
          _signature(a['renderers']) == _signature(b['renderers']) &&
          (a['canvas'] as List?)?.isNotEmpty == true &&
          _signature(a['canvas']) == _signature(b['canvas']);
      final successful =
          a['technicalCompletion'] == true &&
          b['technicalCompletion'] == true &&
          a['validation'] == 'observed' &&
          b['validation'] == 'observed';
      final bridgeStart = _compareBridges(a['bridgeStart'], b['bridgeStart']);
      final bridgeEnd = _compareBridges(a['bridgeEnd'], b['bridgeEnd']);
      final bridgesEnabled =
          _map(_map(a['conditions'])['structureTuning'])['bridgeSupports'] !=
          false;
      final bridgeEquivalent =
          !bridgesEnabled ||
          (bridgeStart['status'] == 'equivalent' &&
              bridgeEnd['status'] == 'equivalent');
      final sameDeviceConditions =
          _signature(a['deviceConditions']) ==
          _signature(b['deviceConditions']);
      final healthyRfPlans =
          a['rfPlanReproduced'] != false &&
          b['rfPlanReproduced'] != false &&
          _signature(a['rfPlan']) == _signature(b['rfPlan']);
      final timingComparable =
          sameDeviceConditions &&
          healthyRfPlans &&
          bridgeEquivalent &&
          sameConfiguration &&
          sameRendering &&
          sameDuration &&
          successful &&
          start['status'] == 'equivalent' &&
          end['status'] == 'equivalent' &&
          a['strictCoverage'] == true &&
          b['strictCoverage'] == true &&
          a['samplesVerified'] == true &&
          b['samplesVerified'] == true &&
          (a['sampleCount'] as int? ?? 0) >= 5 &&
          (b['sampleCount'] as int? ?? 0) >= 5;
      final metrics = <String, Object?>{};
      final am = _map(a['metrics']), bm = _map(b['metrics']);
      for (final metric in am.keys) {
        final x = _number(am[metric]), y = _number(bm[metric]);
        if (x == null || y == null) continue;
        final pct = x == 0 ? null : (y - x) / x * 100;
        final worse =
            pct != null && (metric == 'medianFps' ? pct < -10 : pct > 10);
        metrics[metric] = {
          'before': x,
          'after': y,
          'deltaPercent': pct,
          'regressionCandidate': timingComparable && worse,
        };
      }
      rows.add({
        'key': key,
        'case': a['case'] ?? b['case'],
        'measurementKind': a['measurementKind'] ?? b['measurementKind'],
        'functionalRegression':
            sameConfiguration &&
            a['validation'] == 'observed' &&
            b['validation'] == 'not-exercised',
        'beforeValidation': a['validation'],
        'afterValidation': b['validation'],
        'missingRun': a.isEmpty || b.isEmpty,
        'sameConfiguration': sameConfiguration,
        'sameRendering': sameRendering,
        'sameDuration': sameDuration,
        'sameDeviceConditions': sameDeviceConditions,
        'healthyRfPlans': healthyRfPlans,
        'timingComparable': timingComparable,
        'obstacleStart': start,
        'obstacleEnd': end,
        'bridgeStart': bridgeStart,
        'bridgeEnd': bridgeEnd,
        'metrics': metrics,
      });
    }
    final cases = <Map<String, Object?>>[];
    for (final caseId in rows.map((r) => r['case']).toSet()) {
      final matched = rows
          .where((r) => r['case'] == caseId && r['timingComparable'] == true)
          .toList();
      final metrics = <String, Object?>{};
      for (final name in [
        'medianFps',
        'medianFrameP95Ms',
        'maxGapMs',
        'gapsOver100Ms',
        'excessOver100Ms',
        'firstTurnMaxMs',
        'longTaskMs',
        'collisionPickMs',
        'collisionPicks',
        'nativeBridgePickMs',
        'deckPickMs',
      ]) {
        final pairs = matched
            .map((r) => _map(_map(r['metrics'])[name]))
            .where((m) => m.isNotEmpty);
        final before = _median(pairs.map((p) => p['before'] as num));
        final next = _median(pairs.map((p) => p['after'] as num));
        if (before != null && next != null) {
          metrics[name] = {
            'beforeMedian': before,
            'afterMedian': next,
            'deltaPercent': before == 0 ? null : (next - before) / before * 100,
          };
        }
      }
      cases.add({
        'case': caseId,
        'comparableRepetitions': matched.length,
        'metrics': metrics,
      });
    }
    comparisons.add({
      'baselineVersion': baseline['version'],
      'candidateVersion': after['version'],
      'baselineMatrix': baseline['matrix'],
      'candidateMatrix': after['matrix'],
      'runs': rows,
      'cases': cases,
    });
  }
  return {
    'schemaVersion': 1,
    'comparisons': comparisons,
    'limitations': [
      '10% flags are candidates, not statistical significance or causal proof.',
      'Performance flags require matching configuration, renderer/canvas, physical duration and verified coverage.',
      'Bridge differences describe observed endpoints, not surveyed completeness.',
      'Collision-event and sustained-flight metrics are never pooled.',
    ],
  };
}
