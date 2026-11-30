import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/home/developer_device_resources.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('com.codefrog.fpvmanager/device_resources');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
  });
  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  test(
    'keep screen on is scoped to explicit enable and release calls',
    () async {
      final calls = <bool>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'keepScreenOn');
        calls.add(call.arguments as bool);
        return true;
      });
      final resources = DeveloperDeviceResources();
      expect(await resources.keepScreenOn(true), isTrue);
      expect(await resources.keepScreenOn(false), isTrue);
      expect(calls, [true, false]);
    },
  );

  test(
    'resource sample separates thermal, power and display diagnostics',
    () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'sample');
        return <String, Object?>{
          'thermalStatus': 3,
          'interactive': true,
          'powerSaveMode': false,
          'displayState': 2,
          'keepScreenOn': true,
          'displayRefreshHz': 120.0,
          'screenBrightnessSetting': 100,
        };
      });
      final resources = DeveloperDeviceResources();
      final first = await resources.sample();
      expect(first?['thermalStatus'], 3);
      expect(first?['powerSaveMode'], false);
      expect(first?['interactive'], true);
      expect(first?['keepScreenOn'], true);
      expect(first?['gpuHz'], isNull);
      expect(await resources.sample(), isNull);
      expect(await resources.sample(force: true), isNotNull);
    },
  );

  test('unsupported native observations remain unknown', () async {
    messenger.setMockMethodCallHandler(channel, (_) async => null);
    final resources = DeveloperDeviceResources();
    expect(await resources.keepScreenOn(true), isFalse);
    final sample = await resources.sample();
    expect(sample?['available'], false);
    expect(sample?['powerSaveMode'], isNull);
    expect(sample?['thermalStatus'], isNull);
  });
}
