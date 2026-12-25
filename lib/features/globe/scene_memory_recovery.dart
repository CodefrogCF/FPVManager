import 'dart:async';

/// The native side forwards real OS pressure immediately, then samples only
/// while the app is foregrounded and the renderer is still under pressure.
/// The renderer independently validates recovery headroom, time and epoch.
class SceneMemoryRecovery {
  SceneMemoryRecovery({
    required this.ready,
    required this.foreground,
    required this.trim,
    required this.sample,
    required this.report,
    required this.canRecover,
    this.interval = const Duration(seconds: 15),
  }) : _ready = ready();

  final bool Function() ready, foreground;
  final Future<int?> Function() trim;
  final Future<Map<String, Object?>?> Function() sample;
  final Future<Map<String, dynamic>?> Function(
    int epoch,
    Map<String, Object?>? headroom,
  )
  report;
  final bool canRecover;
  final Duration interval;
  bool _active = false, _disposed = false, _trimming = false, _polling = false;
  bool _ready;
  int _revision = 0;
  int? _epoch;
  Timer? _timer;

  void pressure() {
    if (_disposed) return;
    _active = true;
    _revision++;
    _epoch = null;
    if (canRecover) {
      _timer ??= Timer.periodic(interval, (_) => unawaited(poll()));
    }
    unawaited(_trim());
  }

  void rendererChanged({bool replaced = false}) {
    if (_disposed) return;
    final next = ready();
    if (replaced || next != _ready) {
      _revision++;
      _epoch = null;
      _ready = next;
      if (_active && next) unawaited(_trim());
    }
  }

  Future<void> _trim() async {
    if (_disposed || !_active || !ready() || _trimming || _epoch != null) {
      return;
    }
    _trimming = true;
    final revision = _revision;
    try {
      final epoch = await trim();
      if (!_disposed && revision == _revision && _active) _epoch = epoch;
    } catch (_) {
      // A failed native/bridge call is not a recovery observation.
    } finally {
      _trimming = false;
      // A newer notice or renderer replacement must not inherit an older
      // acknowledgement. Apply the newest trim as soon as the old one ends.
      if (!_disposed && revision != _revision && _active) unawaited(_trim());
    }
  }

  Future<void> poll() async {
    if (_disposed ||
        !_active ||
        !canRecover ||
        !foreground() ||
        !ready() ||
        _polling) {
      return;
    }
    if (_epoch == null) {
      await _trim();
      return;
    }
    _polling = true;
    final revision = _revision, epoch = _epoch!;
    try {
      final snapshot = await sample();
      if (_disposed ||
          !_active ||
          revision != _revision ||
          !foreground() ||
          !ready()) {
        return;
      }
      final response = await report(epoch, snapshot);
      if (_disposed || !_active || revision != _revision) return;
      if (response?['pressureActive'] == false &&
          response?['pressureEpoch'] == epoch) {
        _active = false;
        _epoch = null;
        _timer?.cancel();
        _timer = null;
      } else if (response != null && response['pressureEpoch'] != epoch) {
        // Renderer restarted or received a newer trim; reacquire evidence.
        _epoch = null;
        unawaited(_trim());
      }
    } catch (_) {
      // Stay under pressure; a later foreground sample can retry.
    } finally {
      _polling = false;
    }
  }

  void dispose() {
    _disposed = true;
    _revision++;
    _timer?.cancel();
    _timer = null;
  }
}
