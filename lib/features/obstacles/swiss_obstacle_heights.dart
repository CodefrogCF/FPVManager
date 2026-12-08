import 'package:flutter/services.dart';

import '../../core/geo/vertical_reference_service.dart';

/// Compatibility adapter; all grid interpolation lives in core/geo.
class SwissObstacleHeights extends SwissHeightGrid {
  SwissObstacleHeights(super.data);

  static Future<SwissObstacleHeights> load() async => SwissObstacleHeights(
    await rootBundle.load('assets/geo/chgeo2004_ln02.bin'),
  );
}
