import 'dart:convert';
import 'dart:typed_data';

const supported = false;
const maxDecodedBytes = 32 * 1024 * 1024;
Uint8List compress(Uint8List bytes) =>
    throw UnsupportedError('Native GZIP export required');
String decode(Uint8List bytes) {
  if (bytes.length > maxDecodedBytes ||
      (bytes.length >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b)) {
    throw const FormatException(
      'Native GZIP import required or benchmark too large',
    );
  }
  return utf8.decode(bytes);
}
