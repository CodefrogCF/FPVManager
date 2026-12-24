import 'package:flutter/widgets.dart' show AppLifecycleState;
import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/globe/benchmark_lifecycle.dart';

void main() {
  test('only visible inactive native Windows is permitted', () {
    for (final state in AppLifecycleState.values) {
      expect(
        benchmarkLifecycleCancels(state, allowVisibleInactive: true),
        state != AppLifecycleState.resumed &&
            state != AppLifecycleState.inactive,
      );
      expect(
        benchmarkLifecycleCancels(state, allowVisibleInactive: false),
        state != AppLifecycleState.resumed,
      );
    }
    expect(
      benchmarkRendererHidden({'visible': true, 'hiddenTransitions': 0}),
      isFalse,
    );
    expect(
      benchmarkRendererHidden({'visible': true, 'hiddenTransitions': 1}),
      isTrue,
    );
    expect(
      benchmarkRendererHidden({'visible': false, 'hiddenTransitions': 0}),
      isTrue,
    );
    expect(benchmarkRendererHidden(null), isFalse);
    expect(
      benchmarkRendererVisibilityKnown({
        'visible': true,
        'hiddenTransitions': 0,
      }),
      isTrue,
    );
    expect(benchmarkRendererVisibilityKnown({'visible': true}), isFalse);
    expect(benchmarkRendererVisibilityKnown(null), isFalse);
  });

  test('focus-only regain preserves a live benchmark without hello', () {
    final tracker = WindowsBenchmarkFocusTracker();
    bool step(
      AppLifecycleState state, {
      bool active = true,
      bool ready = true,
    }) => tracker.shouldResumeRenderer(
      state,
      benchmarkActive: active,
      rendererReady: ready,
    );
    expect(step(AppLifecycleState.inactive), isFalse);
    expect(step(AppLifecycleState.resumed), isFalse);
    expect(step(AppLifecycleState.inactive, active: false), isFalse);
    expect(step(AppLifecycleState.resumed, active: false), isTrue);
    expect(step(AppLifecycleState.inactive), isFalse);
    expect(step(AppLifecycleState.resumed, ready: false), isTrue);
  });

  test(
    'hidden and suspended cycles still recover, including synthesized inactive',
    () {
      final tracker = WindowsBenchmarkFocusTracker();
      bool step(AppLifecycleState state) => tracker.shouldResumeRenderer(
        state,
        benchmarkActive: true,
        rendererReady: true,
      );
      for (final interrupted in [
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.detached,
      ]) {
        expect(step(AppLifecycleState.inactive), isFalse);
        expect(step(interrupted), isFalse);
        expect(step(AppLifecycleState.inactive), isFalse);
        expect(step(AppLifecycleState.resumed), isTrue);
      }
      expect(step(AppLifecycleState.inactive), isFalse);
      expect(step(AppLifecycleState.resumed), isFalse);
    },
  );
}
