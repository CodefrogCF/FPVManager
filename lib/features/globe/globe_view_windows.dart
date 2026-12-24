import 'dart:async';

import '../../core/localization/app_localizations.dart';

import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:webview_flutter_windows/webview_flutter_windows.dart' as win;

import '../../core/performance/app_lifecycle_probe.dart';
import 'globe_view_status.dart';
import '../offline/offline_map_store_native.dart';
import 'globe_asset_server.dart';
import 'benchmark_lifecycle.dart';
import 'globe_controller.dart';
import 'globe_page_path.dart';
import 'globe_windows_bridge.dart';

/// Windows implementation of the same CesiumJS renderer used on Android/iOS.
/// WebView2 loads assets from FPVManager's private, manifest-restricted server.
class GlobeViewWindows extends StatefulWidget {
  const GlobeViewWindows({
    super.key,
    required this.controller,
    this.offline = false,
    this.cachedMaps = false,
    this.cacheRevision = 0,
    this.floatingControls = false,
    this.menuOpen = false,
  });

  final GlobeController controller;
  final bool offline;
  final bool cachedMaps;
  final int cacheRevision;
  final bool floatingControls;
  final bool menuOpen;

  @override
  State<GlobeViewWindows> createState() => _GlobeViewWindowsState();
}

class _GlobeViewWindowsState extends State<GlobeViewWindows>
    with WidgetsBindingObserver {
  final win.WebviewController _webview = win.WebviewController();
  final List<StreamSubscription<dynamic>> _subscriptions = [];
  GlobeAssetServer? _assetServer;
  late final Future<void> _initialization;
  String? _error;
  String? _coordinates;
  bool _initialized = false;
  bool _loading = true;
  bool _disposed = false;
  final _benchmarkFocus = WindowsBenchmarkFocusTracker();

  String get _page => globePagePath(
    offline: widget.offline,
    cachedMaps: widget.cachedMaps,
    floatingControls: widget.floatingControls,
  );

  @override
  void initState() {
    super.initState();
    AppLifecycleProbe.record('windows-webview-created');
    widget.controller.attach(_sendCommand);
    widget.controller.addListener(_onControllerChanged);
    WidgetsBinding.instance.addObserver(this);
    _initialization = _initialize();
  }

  Future<void> _initialize() async {
    try {
      final version = await win.WebviewController.getWebViewVersion();
      if (version == null) {
        throw StateError(
          'Microsoft Edge WebView2 Runtime is not installed. '
          'Install it from https://developer.microsoft.com/microsoft-edge/webview2/',
        );
      }
      if (_disposed) return;

      final server = await GlobeAssetServer.start(
        managedScenery: widget.controller.readManagedScenery,
        offlineCache: NativeOfflineMapStore(),
      );
      _assetServer = server;
      if (_disposed) return;

      await _webview.initialize();
      AppLifecycleProbe.record('windows-webview-initialized');
      if (_disposed) return;

      await _webview.setBackgroundColor(const Color(0xff10140f));
      await _webview.setPopupWindowPolicy(win.WebviewPopupWindowPolicy.deny);
      await _webview.setDevToolsEnabled(false);

      final secureRandom = Random.secure();
      final nonceBytes = List<int>.generate(
        24,
        (_) => secureRandom.nextInt(256),
      );
      final nonce = base64UrlEncode(nonceBytes);

      // Register the bridge before navigation; Cesium sends "globe-ready"
      // during page startup and would otherwise lose the first event.
      _subscriptions.add(
        _webview.webMessage.listen((Object? message) {
          if (_disposed || !mounted) return;
          final event = decodeWindowsGlobeMessage(message, nonce);
          if (event != null) widget.controller.handleEvent(event);
        }),
      );
      _subscriptions.add(
        _webview.loadingState.listen((state) {
          if (_disposed || !mounted) return;
          if (state == win.LoadingState.loading) {
            widget.controller.rendererLoading();
            setState(() {
              _loading = true;
              _error = null;
            });
          } else if (state == win.LoadingState.navigationCompleted) {
            setState(() => _loading = false);
          }
        }),
      );
      _subscriptions.add(
        _webview.onLoadError.listen((error) {
          if (_disposed || !mounted) return;
          setState(() {
            _error = 'WebView2: $error';
            _loading = false;
          });
        }),
      );
      _subscriptions.add(
        _webview.url.listen((url) {
          if (_disposed || !mounted) return;
          if (!isTrustedWindowsGlobeUrl(url, server.origin)) {
            // A document should never leave our private asset-server origin.
            // Revert an accidental navigation without launching the URL.
            unawaited(
              _webview.loadUrl(server.origin.resolve(_page).toString()),
            );
          }
        }),
      );
      await _webview.addScriptToExecuteOnDocumentCreated(
        windowsGlobeInjection(assetOrigin: server.origin, nonce: nonce),
      );
      if (_disposed || !mounted) return;
      setState(() => _initialized = true);
      await _webview.loadUrl(server.origin.resolve(_page).toString());
      AppLifecycleProbe.record('windows-document-requested');
      if (widget.menuOpen) unawaited(_setMenuFocus(true));
    } catch (error) {
      if (_disposed || !mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _sendCommand(String command) async {
    if (!_initialized || _disposed) {
      throw StateError('Windows 3D globe is not initialized');
    }
    await _webview.executeScript(
      'window.FPVManager.receive(${jsonEncode(command)});',
    );
  }

  void _onControllerChanged() {
    if (!mounted) return;
    final next = GlobeViewStatus.fromController(widget.controller);
    if (next == GlobeViewStatus(coordinates: _coordinates, error: _error)) {
      return;
    }
    setState(() {
      _coordinates = next.coordinates;
      _error = next.error;
    });
  }

  Future<void> _setMenuFocus(bool open) async {
    if (_disposed || !_initialized) return;
    try {
      if (open) {
        await win.WebviewController.releaseFocus();
      } else if (mounted && ModalRoute.isCurrentOf(context) == true) {
        // Do not take focus from a new Flutter page or from a text input.
        final focusedContext = FocusManager.instance.primaryFocus?.context;
        final editing =
            focusedContext?.widget is EditableText ||
            focusedContext?.findAncestorWidgetOfExactType<EditableText>() !=
                null;
        if (!editing) await _webview.focus();
      }
    } catch (_) {
      // Keyboard focus is best-effort while WebView2 is initializing or closing.
    }
  }

  @override
  void didUpdateWidget(covariant GlobeViewWindows oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.menuOpen != widget.menuOpen) {
      if (widget.menuOpen) {
        unawaited(_setMenuFocus(true));
      } else {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && !widget.menuOpen) unawaited(_setMenuFocus(false));
        });
      }
    }
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_onControllerChanged);
      oldWidget.controller.detach();
      widget.controller.attach(_sendCommand);
      widget.controller.addListener(_onControllerChanged);
    }
    if (_initialized &&
        (oldWidget.controller != widget.controller ||
            oldWidget.cachedMaps != widget.cachedMaps ||
            oldWidget.cacheRevision != widget.cacheRevision ||
            oldWidget.floatingControls != widget.floatingControls)) {
      final server = _assetServer;
      if (server != null) {
        unawaited(_webview.loadUrl(server.origin.resolve(_page).toString()));
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    AppLifecycleProbe.appState(state);
    if (!_initialized || _disposed) return;
    if (state == AppLifecycleState.paused) widget.controller.suspend();
    final resume = _benchmarkFocus.shouldResumeRenderer(
      state,
      benchmarkActive: widget.controller.benchmarkActive,
      rendererReady: widget.controller.isReady,
    );
    if (resume) {
      unawaited(_resumeRenderer());
    } else if (state == AppLifecycleState.resumed) {
      AppLifecycleProbe.record('windows-benchmark-focus-restored');
    }
  }

  Future<void> _resumeRenderer() async {
    try {
      await _webview.executeScript('window.FPVManager?.hello();');
      AppLifecycleProbe.record('windows-resume-hello-sent');
    } catch (_) {
      if (!_disposed) {
        AppLifecycleProbe.record('windows-resume-reload');
        await _webview.reload();
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    widget.controller.removeListener(_onControllerChanged);
    widget.controller.detach();
    AppLifecycleProbe.record('windows-webview-disposed');
    unawaited(_cleanup());
    super.dispose();
  }

  Future<void> _cleanup() async {
    try {
      await _initialization;
    } catch (_) {
      // The initialization path displays its own error.
    }
    for (final subscription in _subscriptions) {
      await subscription.cancel();
    }
    try {
      await _webview.dispose();
    } catch (_) {
      // WebView2 may already have been torn down during window shutdown.
    }
    await _assetServer?.close();
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(
                Icons.error_outline,
                color: Colors.orangeAccent,
                size: 48,
              ),
              const SizedBox(height: 16),
              Text(
                context.localized(
                  "Failed to load 3D globe",
                  (l10n) => l10n.globeFailedToLoadDd6e93076,
                ),
                style: TextStyle(fontSize: 20),
              ),
              const SizedBox(height: 8),
              SelectableText(_error!, textAlign: TextAlign.center),
            ],
          ),
        ),
      );
    }

    return Column(
      children: [
        Expanded(
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (_initialized) win.Webview(_webview),
              if (_loading || !_initialized)
                const Center(child: CircularProgressIndicator()),
            ],
          ),
        ),
        if (_coordinates != null && !widget.floatingControls)
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Text(_coordinates!, textAlign: TextAlign.center),
            ),
          ),
      ],
    );
  }
}
