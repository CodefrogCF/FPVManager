import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/core/geo/geo_coordinate_service.dart';
import 'package:fpvmanager/core/geo/vertical_reference_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Swiss grid controls, inverse and canonical identity', () async {
    final grid = await SwissHeightGrid.load();
    final fixture = jsonDecode(
      File('test/fixtures/vertical_reference_controls.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    for (final p in fixture['controls'] as List<dynamic>) {
      final lon = (p['longitude'] as num).toDouble();
      final lat = (p['latitude'] as num).toDouble();
      final raw = (p['ln02'] as num).toDouble();
      final expected = raw + (p['offset'] as num).toDouble();
      final h = grid.ellipsoidHeight(lon, lat, raw)!;
      expect(h, closeTo(expected, 0.02));
      expect(
        grid.transform(
          lon,
          lat,
          h,
          VerticalReference.wgs84Ellipsoid,
          VerticalReference.ln02,
        ),
        closeTo(raw, 1e-9),
      );
      expect(
        grid.transform(
          lon,
          lat,
          h,
          VerticalReference.wgs84Ellipsoid,
          VerticalReference.wgs84Ellipsoid,
        ),
        h,
      );
    }
    expect(grid.ellipsoidHeight(0, 0, 400), isNull);
    expect(
      grid.transform(
        8,
        47,
        400,
        VerticalReference.lhn95,
        VerticalReference.wgs84Ellipsoid,
      ),
      isNull,
    );
  });
}
