import 'package:flutter/widgets.dart' show AppLifecycleState;

/// Windows can lose keyboard focus while its WebView remains visible.
/// Minimize/lock, pause and detach are never valid benchmark conditions.
bool benchmarkLifecycleCancels(
  AppLifecycleState state, {
  required bool allowVisibleInactive,
}) =>
    state != AppLifecycleState.resumed &&
    !(allowVisibleInactive && state == AppLifecycleState.inactive);

/// On ordinary focus regain the Windows view sends a destructive renderer
/// hello. Avoid it only for an uninterrupted, owned benchmark focus cycle.
/// Flutter synthesizes inactive when returning from hidden, so remember
/// any real background transition until resumed.
class WindowsBenchmarkFocusTracker {
  bool _focusOnly = false;
  bool _backgrounded = false;

  bool shouldResumeRenderer(
    AppLifecycleState state, {
    required bool benchmarkActive,
    required bool rendererReady,
  }) {
    if (state == AppLifecycleState.inactive) {
      _focusOnly = !_backgrounded && benchmarkActive && rendererReady;
      return false;
    }
    if (state == AppLifecycleState.resumed) {
      final preserve =
          _focusOnly && !_backgrounded && benchmarkActive && rendererReady;
      _focusOnly = _backgrounded = false;
      return !preserve;
    }
    _backgrounded = true;
    _focusOnly = false;
    return false;
  }
}

/// Sticky renderer evidence also detects a hide/show between Flutter samples.
bool benchmarkRendererHidden(Object? evidence) =>
    evidence is Map &&
    (evidence['visible'] == false ||
        (evidence['hiddenTransitions'] is num &&
            (evidence['hiddenTransitions'] as num) > 0));

bool benchmarkRendererVisibilityKnown(Object? evidence) =>
    evidence is Map &&
    evidence['visible'] is bool &&
    evidence['hiddenTransitions'] is int &&
    (evidence['hiddenTransitions'] as int) >= 0;
