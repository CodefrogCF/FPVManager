import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/globe/scene_memory_recovery.dart';

Future<void> flush() => Future<void>.delayed(Duration.zero);

void main() {
  test('pressure before renderer ready is trimmed on readiness; polling stops after recovery', () async {
    var ready = false, foreground = true, trims = 0, samples = 0, reports = 0;
    final recovery = SceneMemoryRecovery(
      ready: () => ready,
      foreground: () => foreground,
      trim: () async => ++trims,
      sample: () async {
        samples++;
        return {'lowMemory': false};
      },
      report: (epoch, headroom) async {
        expect(epoch, 1);
        expect(headroom?['lowMemory'], isFalse);
        reports++;
        return {'pressureEpoch': epoch, 'pressureActive': reports < 2};
      },
      canRecover: true,
      interval: const Duration(hours: 1),
    );
    try {
      recovery.pressure();
      await flush();
      expect(trims, 0);
      ready = true;
      recovery.rendererChanged();
      await flush();
      expect(trims, 1);
      foreground = false;
      await recovery.poll();
      expect(samples, 0);
      foreground = true;
      await recovery.poll();
      await recovery.poll();
      await recovery.poll();
      expect(samples, 2);
      expect(reports, 2);
    } finally {
      recovery.dispose();
    }
  });

  test(
    'newer pressure invalidates in-flight headroom and trims again',
    () async {
      var epoch = 0, reports = 0;
      final firstSample = Completer<Map<String, Object?>?>();
      var sampling = 0;
      final recovery = SceneMemoryRecovery(
        ready: () => true,
        foreground: () => true,
        trim: () async => ++epoch,
        sample: () async =>
            ++sampling == 1 ? await firstSample.future : {'lowMemory': false},
        report: (observed, headroom) async {
          expect(observed, 2);
          reports++;
          return {'pressureEpoch': observed, 'pressureActive': false};
        },
        canRecover: true,
        interval: const Duration(hours: 1),
      );
      try {
        recovery.pressure();
        await flush();
        final pending = recovery.poll();
        await flush();
        recovery.pressure();
        await flush();
        expect(epoch, 2);
        firstSample.complete({'lowMemory': false});
        await pending;
        expect(reports, 0);
        await recovery.poll();
        expect(reports, 1);
      } finally {
        recovery.dispose();
      }
    },
  );

  test('unavailable recovery API leaves pressure active without background sampling', () async {
    var trims = 0, reports = 0;
    final recovery = SceneMemoryRecovery(
      ready: () => true,
      foreground: () => true,
      trim: () async => ++trims,
      sample: () async => throw StateError('unavailable'),
      report: (_, _) async {
        reports++;
        return null;
      },
      canRecover: false,
      interval: const Duration(hours: 1),
    );
    try {
      recovery.pressure();
      await flush();
      await recovery.poll();
      expect(trims, 1);
      expect(reports, 0);
    } finally {
      recovery.dispose();
    }
  });
}
