import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

const supported = true;
const maxDecodedBytes = 128 * 1024 * 1024;
const maxCompressedBytes = 32 * 1024 * 1024;

Uint8List compress(Uint8List bytes) {
  if (bytes.length > maxDecodedBytes) {
    throw StateError('Diagnostic export exceeds 128 MiB uncompressed');
  }
  final compressed = Uint8List.fromList(gzip.encode(bytes));
  if (compressed.length > maxCompressedBytes) {
    throw StateError('Compressed diagnostic export exceeds 32 MiB');
  }
  return compressed;
}

String decode(Uint8List bytes) {
  if (bytes.length > maxDecodedBytes) {
    throw const FormatException('Benchmark too large');
  }
  if (bytes.length < 2 || bytes[0] != 0x1f || bytes[1] != 0x8b) {
    return utf8.decode(bytes);
  }
  if (bytes.length > maxCompressedBytes) {
    throw const FormatException('Compressed benchmark too large');
  }
  final sink = _BoundedSink();
  final decoder = gzip.decoder.startChunkedConversion(sink);
  // Feed bounded input slices; the sink checks every decoded output chunk.
  for (var i = 0; i < bytes.length; i += 16384) {
    final end = (i + 16384).clamp(0, bytes.length).toInt();
    decoder.add(Uint8List.sublistView(bytes, i, end));
  }
  decoder.close();
  return utf8.decode(sink.bytes.takeBytes());
}

class _BoundedSink implements Sink<List<int>> {
  final bytes = BytesBuilder();
  @override
  void add(List<int> data) {
    if (bytes.length + data.length > maxDecodedBytes) {
      throw const FormatException('Decoded benchmark exceeds 128 MiB');
    }
    bytes.add(data);
  }

  @override
  void close() {}
}
