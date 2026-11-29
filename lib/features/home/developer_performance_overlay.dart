import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// Only the overlay repaints when the bounded renderer snapshot arrives.
/// No gesture interception, coordinate telemetry or additional terrain requests.
class DeveloperPerformanceOverlay extends StatelessWidget {
  const DeveloperPerformanceOverlay({super.key, required this.samples});
  final ValueListenable<Map<String, dynamic>?> samples;

  static String _number(Object? value, [int decimals = 0]) =>
      value is num && value.isFinite ? value.toStringAsFixed(decimals) : '—';
  static Map _map(Object? value) => value is Map ? value : const {};
  static String _mib(Object? bytes) =>
      bytes is num ? _number(bytes / (1024 * 1024), 1) : '—';

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: ValueListenableBuilder<Map<String, dynamic>?>(
      valueListenable: samples,
      builder: (context, sample, _) {
        final german = Localizations.localeOf(context).languageCode == 'de';
        final s = sample ?? const <String, dynamic>{};
        final cpu = _map(s['cpuRenderMs']);
        final gpu = _map(s['gpuRenderMs']);
        final pacing = _map(s['framePacingMs']);
        final step = _map(s['physicsStep']);
        final flight = _map(s['flightPhysics']);
        final tiles = _map(s['tilesets']);
        final scenery = _map(s['scenery']);
        final rf = _map(s['rf']);
        final renderer = _map(s['renderer']);
        final canvas = _map(s['canvas']);
        final cadence = _map(s['animationCadence']);
        final update = _map(s['cpuUpdateMs']);
        final scene = _map(s['cpuSceneMs']);
        final streaming = _map(s['terrainStreaming']);
        final ground = _map(scenery['groundAlignment']);
        final requests = _map(s['terrainRequests']);
        final layers = _map(s['layerStats']);
        final infra = _map(s['infrastructure']);
        final vectors = _map(infra['obstacleVectors']);
        final discovery = _map(infra['obstacleDiscovery']);
        final startup = _map(s['flightStartup']);
        final models = _map(infra['obstacleModels']);
        final physical = _map(models['physical']);
        final tunnels = _map(infra['schematicTunnels']);
        final collision = _map(infra['modelCollision']);
        final supports = _map(s['bridgeSupports']);
        final adaptive = _map(s['adaptiveRendering']);
        final age = s['frameAgeMs'];
        final fps = age is num && age <= 1500
            ? _number(s['renderFps'], 1)
            : '—';
        final rows = <String>[
          if (sample == null)
            german ? 'Warte auf Renderer…' : 'Waiting for renderer…'
          else ...[
            'FPS $fps · P95 ${_number(pacing['p95'], 1)} ms',
            if (adaptive['enabled'] == true)
              'Adaptive L${_number(adaptive['level'])} · ${_number(adaptive['effectiveTargetFps'])} FPS · ${adaptive['reason']} · SSE ${_number(adaptive['structuresSse'])}${adaptive['depthCollisionLocked'] == true ? ' (locked)' : ''}',
            if (adaptive['enabled'] == true)
              'Adaptive cadence ${_number(adaptive['cadenceHz'], 1)} Hz · ↓${_number(adaptive['degradations'])} ↑${_number(adaptive['recoveries'])}',
            'CPU ${_number(cpu['p50'], 1)}/${_number(cpu['p95'], 1)} ms',
            'GPU ${_number(gpu['p50'], 1)}/${_number(gpu['p95'], 1)} ms',
            'Update / scene P95 ${_number(update['p95'], 1)}/${_number(scene['p95'], 1)} ms',
            'rAF ${_number(cadence['medianHz'], 1)} Hz · fast ${_number(cadence['fastHz'], 1)} Hz',
            'Canvas ${_number(canvas['width'])}×${_number(canvas['height'])} · CSS ${_number(canvas['cssWidth'])}×${_number(canvas['cssHeight'])}',
            'Buffer ${_number(canvas['bufferWidth'])}×${_number(canvas['bufferHeight'])} · DPR ${_number(canvas['devicePixelRatio'], 2)} · scale ${_number(canvas['resolutionScale'], 2)}',
            'GL ${renderer['unmasked'] == true ? '' : '(masked) '}${renderer['renderer'] ?? '—'}',
            'Vendor ${renderer['vendor'] ?? '—'} · Chromium ${renderer['chromiumVersion'] ?? '—'}',
            'Frames >33/100 ms: ${_number(s['over33Ms'])}/${_number(s['over100Ms'])}',
            'Physics ${flight['model'] ?? '—'} ${_number(flight['stepHz'])} Hz',
            'Step P95 ${_number(step['p95Ms'], 2)} ms · sub ${_number(flight['lastSubsteps'])}',
            'Queue ${_number(flight['queuedSeconds'], 3)} s · drop ${_number(flight['droppedSeconds'], 3)} s',
            if (startup.isNotEmpty)
              'Startup ${startup['state']} · ${_number(startup['waitMs'])} ms',
            'Terrain ${s['terrainState'] ?? '—'}${s['terrainWarning'] == true ? ' · !' : ''} · pending ${_number(s['pendingTerrainTiles'])}',
            'Provider ${s['terrainProvider'] ?? '—'} · peak ${_number(streaming['peak'])}',
            'Tile busy / last ${_number(streaming['activeMs'])}/${_number(streaming['lastBatchMs'])} ms',
            '3D tiles ${_number(tiles['resident'])}/${_number(tiles['visible'])} · pending ${_number(tiles['pending'])}',
            '3D est. ${_mib(tiles['estimatedBytes'])} MiB',
            for (final kind in ['render', 'sample'])
              if (requests[kind] is Map)
                'Terrain $kind: ${_number(_map(requests[kind])['count'])} · active ${_number(_map(requests[kind])['active'])} · mean ${_number(_map(requests[kind])['meanMs'], 1)} ms',
            for (final kind in ['buildings', 'vegetation', 'structures'])
              if (layers[kind] is Map)
                '$kind: ${_number(_map(layers[kind])['pending'])}/${_number(_map(layers[kind])['processing'])} · ${_mib(_map(layers[kind])['estimatedBytes'])} MiB',
            if (infra.isNotEmpty) ...[
              'Obs: ${_number(vectors['admittedFeatures'])} · models ready ${_number(models['ready'])}/${_number(models['requested'])}',
              'Obs build/update ${_number(vectors['buildMs'], 1)}/${_number(vectors['updateMs'], 1)} ms',
              if (discovery.isNotEmpty)
                'Obs budget ${_number(discovery['featureLimit'])} · +${_number(discovery['admissionAdditions'])}/−${_number(discovery['admissionEvictions'])}',
              'Near ${_number(vectors['nearReady'])}/${_number(vectors['nearRequested'])} · models ${_number(vectors['nearModelsReady'])}/${_number(vectors['nearModelsRequested'])}',
              'Obs LOD ${_number(models['lodFull'])}/${_number(models['lodMedium'])}/${_number(models['lodFar'])}/${_number(models['lodUltraFar'])} · Δ ${_number(models['triangles'])}/${_number(models['sourceTriangles'])}',
              if (infra['scheduler'] is Map)
                'Scheduler · RF ${_number(_map(infra['scheduler'])['radioActive'])} · waiting ${_number(_map(infra['scheduler'])['waitingLanes'])}',
              'Obs collision ${_number(physical['objects'])} · queries ${_number(physical['queries'])} · ${_number(physical['queryMs'], 1)} ms',
              'Tunnel ${_number(tunnels['admitted'])} · builds ${_number(tunnels['builds'])}',
              'Bridge ${_number(supports['instances'])}/${_number(supports['computedSupports'])} · chunks ${_number(supports['spatialChunks'])} · queued ${_number(supports['queuedChunks'])}',
              'Bridge builds ${_number(supports['chunkBuilds'])} · reuse ${_number(supports['chunkReuses'])} · full ${_number(supports['fullRebuilds'])}',
              'Collision picks ${_number(collision['pickAttempts'])} · ${_number(collision['pickMs'], 1)} ms',
            ],
            'Scenery ${_number(scenery['residentModels'])} · loading ${_number(scenery['loading'])}',
            'Scenery FPC ${_mib(scenery['collisionBytes'])} MiB · Δ ${_number(scenery['activeCollisionTriangles'])}',
            if (ground.isNotEmpty) ...[
              'Ground ${ground['state'] ?? '—'} ${_number(ground['groundHeightM'], 1)} · model ${_number(ground['modelGroundReferenceM'], 1)} m',
              'Δ ${_number(ground['groundResidualM'], 2)} m · BKG ${_number(ground['bkgHeightOffsetM'], 2)} · seams ${_number(ground['approved'])}/${_number(ground['candidates'])}',
            ],
            'RF ${rf['quality'] ?? '—'} · ${rf['provider'] ?? '—'}',
            'RF ${_number(rf['durationMs'])} ms · age ${_number(rf['ageMs'])} ms',
            'RF samples ${_number(rf['validSamples'])}/${_number(rf['samples'])}',
            if (rf['error'] != null) 'RF: ${rf['error']}',
          ],
        ];
        return DecoratedBox(
          decoration: BoxDecoration(
            color: Colors.black.withValues(alpha: .80),
            borderRadius: BorderRadius.circular(6),
          ),
          child: Padding(
            padding: const EdgeInsets.all(7),
            child: DefaultTextStyle(
              style: const TextStyle(
                color: Colors.white,
                fontFamily: 'monospace',
                fontSize: 10,
                height: 1.2,
              ),
              child: Text(
                '${german ? 'ENTWICKLER' : 'DEVELOPER'}\n${rows.join('\n')}',
                maxLines: 40,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
        );
      },
    ),
  );
}
