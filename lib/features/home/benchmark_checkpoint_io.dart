import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show compute;
import 'package:path_provider/path_provider.dart';

import 'benchmark_export_io.dart';

Future<Directory> _directory() async {
  final base = await getApplicationSupportDirectory();
  return Directory('${base.path}${Platform.pathSeparator}benchmark-checkpoint');
}

// Keep one complete latest checkpoint. A uniquely named temporary file is
// flushed before publishing; the previous checkpoint survives write failures.
Future<void> checkpoint(Uint8List bytes, {Directory? directory}) async {
  final dir = directory ?? await _directory();
  await dir.create(recursive: true);
  final stamp = DateTime.now().microsecondsSinceEpoch;
  final temp = File('${dir.path}${Platform.pathSeparator}$stamp.tmp');
  try {
    await temp.writeAsBytes(bytes, flush: true);
    final published = await temp.rename(
      '${dir.path}${Platform.pathSeparator}$stamp.json.gz',
    );
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is File &&
          entity.path != published.path &&
          (entity.path.endsWith('.json.gz') || entity.path.endsWith('.tmp'))) {
        try {
          await entity.delete();
        } on FileSystemException {
          // Keep the recoverable copy if cleanup fails.
        }
      }
    }
  } finally {
    if (await temp.exists()) await temp.delete();
  }
}

Future<Uint8List?> recover({Directory? directory}) async {
  final dir = directory ?? await _directory();
  if (!await dir.exists()) return null;
  final files = await dir
      .list(followLinks: false)
      .where((e) => e is File && e.path.endsWith('.json.gz'))
      .cast<File>()
      .toList();
  files.sort((a, b) => b.path.compareTo(a.path));
  for (final file in files) {
    if (await file.length() > maxCompressedBytes) continue;
    final bytes = await file.readAsBytes();
    // Check integrity before offering the file for export.
    try {
      await compute(decode, bytes);
      return bytes;
    } catch (_) {
      continue;
    }
  }
  return null;
}

Future<void> clearCheckpoint({Directory? directory}) async {
  final dir = directory ?? await _directory();
  if (await dir.exists()) await dir.delete(recursive: true);
}
