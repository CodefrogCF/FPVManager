import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Best effort, local developer measurements. PSS covers the app process only,
/// not the separate WebView renderer. The OS may deny frequency reads.
class DeveloperDeviceResources {
  static const _channel = MethodChannel(
    'com.codefrog.fpvmanager/device_resources',
  );
  static const keys = [
    'thermalStatus',
    'processPssKiB',
    'systemAvailableBytes',
    'systemTotalBytes',
    'systemLowMemory',
    'displayRefreshHz',
    'cpuReadableCores',
    'cpuMinKHz',
    'cpuMaxKHz',
    'gpuHz',
    'interactive',
    'powerSaveMode',
    'displayState',
    'screenBrightnessSetting',
    'screenBrightnessMode',
    'windowBrightness',
    'keepScreenOn',
  ];
  final _clock = Stopwatch()..start();
  int? _last;
  Map<String, Object?> _cached = {};

  Future<bool> keepScreenOn(bool enabled) async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return false;
    try {
      return await _channel
              .invokeMethod<bool>('keepScreenOn', enabled)
              .timeout(const Duration(seconds: 2)) ==
          true;
    } catch (_) {
      return false;
    }
  }

  Future<Map<String, Object?>?> sample({bool force = false}) async {
    final now = _clock.elapsedMilliseconds;
    if (!force && _last != null && now - _last! < 5000) return null;
    _last = now;
    final timer = Stopwatch()..start();
    Map<Object?, Object?>? result;
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      try {
        result = await _channel
            .invokeMapMethod<Object?, Object?>('sample')
            .timeout(const Duration(seconds: 1));
      } catch (_) {
        /* unavailable is not a zero measurement */
      }
    }
    _cached = {
      'available': result != null,
      'sampleElapsedMs': now,
      'collectionWallMs': timer.elapsedMilliseconds,
      for (final key in keys) key: result?[key],
    };
    return Map.unmodifiable(_cached);
  }
}
