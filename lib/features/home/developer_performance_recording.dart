import 'dart:convert';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'benchmark_checkpoint_stub.dart'
    if (dart.library.io) 'benchmark_checkpoint_io.dart'
    as checkpoints;
import 'benchmark_export_stub.dart'
    if (dart.library.io) 'benchmark_export_io.dart'
    as storage;

/// Explicit, local-only recording of bounded profiler snapshots. No positions,
/// source URLs, raw provider errors or credentials are retained.
class DeveloperPerformanceRecording {
  static const maxSamples = 600;
  static const maxBenchmarkSamples = 1500;
  // Keep in sync with the Android savePerformance channel limit.
  static const maxExportBytes = 32 * 1024 * 1024;
  DeveloperPerformanceRecording({this.sampleLimit = maxSamples})
    : assert(sampleLimit > 0 && sampleLimit <= maxBenchmarkSamples);
  final int sampleLimit;
  final _samples = <Map<String, Object?>>[];
  bool active = false;
  int get count => _samples.length;
  DateTime? _started;
  Map<String, Object?>? _metadata;

  void start({Map<String, Object?>? metadata}) {
    _metadata = metadata;
    _samples.clear();
    _started = DateTime.now().toUtc();
    active = true;
  }

  void stop() => active = false;

  void clear() {
    stop();
    _samples.clear();
    _started = null;
    _metadata = null;
  }

  void add(Map<String, dynamic> snapshot, Map<String, Object?> settings) {
    if (!active) return;
    final row = <String, Object?>{
      'elapsedMs': DateTime.now().toUtc().difference(_started!).inMilliseconds,
      ...settings,
    };
    void flatten(String prefix, Object? value) {
      if (value is Map) {
        for (final entry in value.entries) {
          final key = entry.key.toString();
          if (const {'id', 'errorDetail', 'loadSamples'}.contains(key)) {
            continue;
          }
          flatten('$prefix.$key', entry.value);
        }
      } else if (value == null &&
          (prefix.startsWith('infrastructure.') ||
              prefix.startsWith('bridgeSupports.') ||
              prefix.startsWith('adaptiveRendering.') ||
              prefix.startsWith('deviceResources.') ||
              prefix == 'radioRenderer' ||
              prefix.startsWith('radioRenderer.') ||
              prefix.endsWith('.verticalQualification') ||
              prefix.contains('.verticalQualification.'))) {
        // Explicitly unavailable; null in JSON and blank in CSV.
        row[prefix] = null;
      } else if (value is num && value.isFinite || value is bool) {
        row[prefix] = value;
      } else if (value is String &&
          const {
            'adaptiveRendering.reason',
            'adaptiveRendering.lastAdjustment',
            'renderer.vendor',
            'renderer.renderer',
            'renderer.chromiumVersion',
            'terrainProvider',
            'terrainRequests.qualification.cesiumVersion',
            'terrainState',
            'flightPhysics.model',
            'flightStartup.state',
            'activeFlightBenchmark.collision',
            'activeFlightBenchmark.stage',
            'activeFlightBenchmark.scenario',
            'activeFlightBenchmark.terminalReason',
            'radioRenderer.nativeRfEvidence.buildings.state',
            'radioRenderer.nativeRfEvidence.structures.state',
            'bridgeSupports.supportTransformHash',
            'bridgeSupports.publishedTransformHash',
            'bridgeSupports.lastRemovalReason',
            'bridgeSupports.supportAudit',
            'rf.quality',
            'rf.los',
            'rf.provider',
            'rf.error',
            'rf.lastAttemptError',
            'rf.requestPhase',
            'radioRenderer.terrainRequests.last.outcome',
            'radioRenderer.observationQuality',
            'radioRenderer.observationErrorCategory',
            'graphicsRaster.msaaMode',
            'terrainRequests.flightBudget.flightStreaming',
            'terrainRequests.flightBudget.terrainHorizon',
            'activeFlightBenchmark.probeMode',
            'radioRenderer.los',
            'layerStats.buildings.state',
            'layerStats.vegetation.state',
            'layerStats.structures.state',
            'layerStats.buildings.partialReason',
            'layerStats.vegetation.partialReason',
            'layerStats.structures.partialReason',
          }.contains(prefix)) {
        row[prefix] = value.length <= 200 ? value : value.substring(0, 200);
      }
    }

    for (final key in const [
      'renderFps',
      'frameAgeMs',
      'continuous',
      'frames',
      'framePacingMs',
      'frameHitches',
      'frameStalls',
      'adaptiveRendering',
      'cpuRenderMs',
      'gpuRenderMs',
      'cpuUpdateMs',
      'cpuSceneMs',
      'cpuBetweenUpdateAndRenderMs',
      'mainThreadLongTasks',
      'sceneCommands',
      'diagnosticCollection',
      'sceneTileLoading',
      'bridgeSupports',
      'infrastructure',
      'bridgeCommands',
      'animationCadence',
      'canvas',
      'renderer',
      'deviceResources',
      'physicsStep',
      'physicsPhases',
      'physicsPhaseTiming',
      'physicsHeightCache',
      'activeFlightBenchmark',
      'flightStartup',
      'flightPhysics',
      'terrainProvider',
      'terrainState',
      'terrainStreaming',
      'terrainRequests',
      'graphicsRaster',
      'pendingTerrainTiles',
      'terrainWarning',
      'renderSamples',
      'intervalSamples',
      'layerStats',
      'tilesets',
      'scenery',
      'rf',
      'radioRenderer',
      'over33Ms',
      'over100Ms',
    ]) {
      flatten(key, snapshot[key]);
    }
    _samples.add(row);
    if (count >= sampleLimit) stop();
  }

  Uint8List encode({required bool csv}) {
    if (!csv) {
      return Uint8List.fromList(
        utf8.encode(
          jsonEncode({
            'schemaVersion': 1,
            'application': 'FPVManager',
            'startedUtc': _started?.toIso8601String(),
            if (_metadata != null) 'benchmark': _metadata,
            'samples': _samples,
          }),
        ),
      );
    }
    final columns = _samples.expand((row) => row.keys).toSet().toList();
    String cell(Object? value) {
      var s = value?.toString() ?? '';
      // Treat strings as data, not spreadsheet formulas.
      if (value is String && RegExp(r'^[=+\-@\t\r]').hasMatch(s)) s = "'$s";
      return '"${s.replaceAll('"', '""')}"';
    }

    return Uint8List.fromList(
      utf8.encode(
        [
          columns.map(cell).join(','),
          for (final row in _samples)
            columns.map((key) => cell(row[key])).join(','),
        ].join('\r\n'),
      ),
    );
  }

  Uint8List encodeForExport({required bool csv}) {
    final bytes = encode(csv: csv);
    if (bytes.length > maxExportBytes) {
      throw StateError('Diagnostic export exceeds 32 MiB');
    }
    return bytes;
  }

  static bool get checkpointSupported => storage.supported;

  // Keep the legacy raw encoder bounded. The file export can automatically
  // choose GZIP without dropping any samples or changing schemaVersion.
  Future<({Uint8List bytes, String name, String mime})> prepareExport({
    required bool csv,
    bool compressed = false,
  }) async {
    var bytes = encode(csv: csv);
    final useGzip =
        !csv &&
        storage.supported &&
        (compressed || bytes.length > maxExportBytes);
    if (useGzip) bytes = await compute(storage.compress, bytes);
    if (bytes.length > maxExportBytes) {
      throw StateError('Diagnostic export exceeds 32 MiB');
    }
    final extension = csv
        ? 'csv'
        : useGzip
        ? 'json.gz'
        : 'json';
    return (
      bytes: bytes,
      name: 'fpv-performance-${_started!.millisecondsSinceEpoch}.$extension',
      mime: csv
          ? 'text/csv'
          : useGzip
          ? 'application/gzip'
          : 'application/json',
    );
  }

  Future<bool> save({required bool csv, bool compressed = false}) async {
    final file = await prepareExport(csv: csv, compressed: compressed);
    return _saveBytes(file.bytes, file.name, file.mime);
  }

  Future<void> saveCheckpoint() async {
    if (!storage.supported || _started == null) return;
    final file = await prepareExport(csv: false, compressed: true);
    await checkpoints.checkpoint(file.bytes);
  }

  static Future<bool> exportCheckpoint() async {
    final bytes = await checkpoints.recover();
    if (bytes == null) return false;
    return _saveBytes(
      bytes,
      'fpv-performance-recovered-${DateTime.now().millisecondsSinceEpoch}.json.gz',
      'application/gzip',
    );
  }

  static Future<void> clearCheckpoint() => checkpoints.clearCheckpoint();

  static Future<bool> saveRfPackage(String raw) {
    final bytes = Uint8List.fromList(utf8.encode(raw));
    if (bytes.length > 1024 * 1024) {
      throw StateError('RF package exceeds 1 MiB');
    }
    final name =
        'fpv-performance-rf-package-${DateTime.now().millisecondsSinceEpoch}.json';
    return _saveBytes(bytes, name, 'application/json');
  }

  static Future<bool> _saveBytes(
    Uint8List bytes,
    String name,
    String mime,
  ) async {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return await const MethodChannel('com.codefrog.fpvmanager/route_files')
              .invokeMethod<bool>('savePerformance', {
                'name': name,
                'mimeType': mime,
                'bytes': bytes,
              }) ??
          false;
    }
    final file = XFile.fromData(bytes, name: name, mimeType: mime);
    if (kIsWeb) {
      await file.saveTo(name);
      return true;
    }
    final location = await getSaveLocation(suggestedName: name);
    if (location == null) return false;
    await file.saveTo(location.path);
    return true;
  }
}
