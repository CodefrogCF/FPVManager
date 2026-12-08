import 'dart:typed_data';

import 'package:flutter/services.dart';

import 'geo_coordinate_service.dart';

/// CHGeo2004 + HTRANS, ETRS89 ellipsoid -> LN02; inverse by adding the
/// bilinearly interpolated offset. ETRS89 is used as the WGS84 visualization
/// approximation. No conversion/extrapolation outside the supplied grid.
class SwissHeightGrid {
  SwissHeightGrid(ByteData data) : _data = data {
    if (data.lengthInBytes < 40 ||
        data.getUint32(0, Endian.little) != 0x4e4c4843 ||
        data.getUint32(4, Endian.little) != 0x01003230) {
      throw const FormatException('Invalid Swiss height grid');
    }
    width = data.getUint32(8, Endian.little);
    height = data.getUint32(12, Endian.little);
    west = data.getFloat64(16, Endian.little);
    north = data.getFloat64(24, Endian.little);
    step = data.getFloat64(32, Endian.little);
    if (width != 559 ||
        height != 253 ||
        data.lengthInBytes != 40 + width * height * 4 ||
        west != 5.85 ||
        north != 47.85 ||
        !step.isFinite ||
        (step - 1 / 120).abs() > 1e-12) {
      throw const FormatException('Invalid Swiss height grid dimensions');
    }
  }
  final ByteData _data;
  late final int width, height;
  late final double west, north, step;
  static Future<SwissHeightGrid> load() async =>
      SwissHeightGrid(await rootBundle.load('assets/geo/chgeo2004_ln02.bin'));

  double? offset(double lon, double lat) {
    if (!lon.isFinite || !lat.isFinite) return null;
    final x = (lon - west) / step, y = (north - lat) / step;
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return null;
    final col = x.floor().clamp(0, width - 2),
        row = y.floor().clamp(0, height - 2);
    final dx = x - col, dy = y - row;
    double value(int c, int r) =>
        _data.getFloat32(40 + (r * width + c) * 4, Endian.little);
    final a = value(col, row);
    final b = value(col + 1, row);
    final c = value(col, row + 1);
    final d = value(col + 1, row + 1);
    if (![a, b, c, d].every((v) => v.isFinite && v > 40 && v < 60)) {
      return null;
    }
    return (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
  }

  double? ellipsoidHeight(double lon, double lat, double ln02) => transform(
    lon,
    lat,
    ln02,
    VerticalReference.ln02,
    VerticalReference.wgs84Ellipsoid,
  );

  double? transform(
    double lon,
    double lat,
    double meters,
    VerticalReference from,
    VerticalReference to,
  ) {
    if (!meters.isFinite ||
        !lon.isFinite ||
        !lat.isFinite ||
        lon.abs() > 180 ||
        lat.abs() > 90 ||
        from == VerticalReference.unverified ||
        to == VerticalReference.unverified) {
      return null;
    }
    if (from == to) return meters;
    final forward =
        from == VerticalReference.ln02 &&
        to == VerticalReference.wgs84Ellipsoid;
    final inverse =
        from == VerticalReference.wgs84Ellipsoid &&
        to == VerticalReference.ln02;
    if (!forward && !inverse) return null;
    final correction = offset(lon, lat);
    if (correction == null) return null;
    final result = meters + (forward ? correction : -correction);
    return result.isFinite ? result : null;
  }
}
