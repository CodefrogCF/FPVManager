/// The package anchor is a translation in metres, not a local mesh vertex.
/// Old terrain-relative renderer edits stored the *total* relative translation
/// as heightOffsetM. Subtract the base once when reading that representation.
num validateSceneryFineAdjustment(Object? value) {
  if (value is! num || !value.isFinite || value.abs() > 20) {
    throw const FormatException('Height fine adjustment must be within ±20 m');
  }
  return value;
}

num legacySceneryFineAdjustment(Object? total, num base) {
  if (total is! num || !total.isFinite) {
    throw const FormatException('Invalid legacy relative height offset');
  }
  final fine = total - base;
  // Only legacy subtraction can introduce round-off at the inclusive limit.
  if ((fine.abs() - 20).abs() <= 1e-9) return fine.isNegative ? -20 : 20;
  return validateSceneryFineAdjustment(fine);
}

num terrainRelativeFineAdjustment(Map doc, {bool allowLegacy = true}) {
  final anchor = doc['anchor'] as Map;
  if (anchor['reference'] != 'TERRAIN_RELATIVE') return 0;
  final raw = (doc['extensions'] as Map?)?['cesium'];
  if (raw != null && raw is! Map) {
    throw const FormatException('Invalid scenery placement extension');
  }
  final cesium = raw as Map?;
  if (cesium?.containsKey('terrainRelativeFineAdjustmentM') == true) {
    return validateSceneryFineAdjustment(
      cesium!['terrainRelativeFineAdjustmentM'],
    );
  }
  if (allowLegacy && cesium?['heightOffsetM'] != null) {
    return legacySceneryFineAdjustment(
      cesium!['heightOffsetM'],
      anchor['heightM'] as num,
    );
  }
  return 0;
}
