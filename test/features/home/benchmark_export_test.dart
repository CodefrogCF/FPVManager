import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/home/benchmark_checkpoint_io.dart'
    as checkpoint;
import 'package:fpvmanager/features/home/benchmark_export_io.dart' as codec;
import 'package:fpvmanager/features/home/developer_performance_recording.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('large full JSON automatically exports losslessly as gzip', () async {
    final recording = DeveloperPerformanceRecording();
    recording.start(metadata: {'runs': <Object?>[]});
    recording.add({}, {
      'large': ''.padRight(
        DeveloperPerformanceRecording.maxExportBytes + 1,
        'x',
      ),
    });
    final file = await recording.prepareExport(csv: false);
    expect(file.name, endsWith('.json.gz'));
    expect(file.mime, 'application/gzip');
    expect(
      file.bytes.length,
      lessThan(DeveloperPerformanceRecording.maxExportBytes),
    );
    expect(codec.decode(file.bytes), utf8.decode(recording.encode(csv: false)));
  });

  test('plain JSON and explicit gzip remain compatible; corrupted gzip is rejected', () async {
    final recording = DeveloperPerformanceRecording();
    recording.start();
    recording.add({'renderFps': 60}, {});
    final plain = await recording.prepareExport(csv: false);
    final gz = await recording.prepareExport(csv: false, compressed: true);
    expect(plain.name, endsWith('.json'));
    expect(codec.decode(gz.bytes), codec.decode(plain.bytes));
    expect(
      () => codec.decode(Uint8List.fromList([0x1f, 0x8b, 0, 0, 0])),
      throwsA(anything),
    );
  });

  test('checkpoint retains latest published gzip and removes abandoned temporary file', () async {
    final dir = await Directory.systemTemp.createTemp('fpv-checkpoint-test');
    try {
      final first = codec.compress(
        Uint8List.fromList(utf8.encode('{"first":1}')),
      );
      final second = codec.compress(
        Uint8List.fromList(utf8.encode('{"second":2}')),
      );
      await checkpoint.checkpoint(first, directory: dir);
      await File('${dir.path}${Platform.pathSeparator}abandoned.tmp')
          .writeAsString('partial');
      expect(await checkpoint.recover(directory: dir), first);
      await checkpoint.checkpoint(second, directory: dir);
      expect(await checkpoint.recover(directory: dir), second);
      expect(await dir.list().length, 1);
      await checkpoint.clearCheckpoint(directory: dir);
      expect(await dir.exists(), isFalse);
    } finally {
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  });
}
