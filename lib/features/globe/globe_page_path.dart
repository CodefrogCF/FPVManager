String globePagePath({
  bool offline = false,
  bool cachedMaps = false,
  bool floatingControls = false,
}) {
  // A single opt-in qualification profile, not a production approval.
  const swissQualification = bool.fromEnvironment('FPV_SWISS_QUALIFICATION');
  const nationwideDatum =
      swissQualification ||
      bool.fromEnvironment('FPV_SWISS_NATIONWIDE_DATUM_TEST');
  const sceneryPreset = String.fromEnvironment('FPV_SCENERY_PRESET');
  final parameters = {
    if (const ['low', 'balanced', 'high'].contains(sceneryPreset))
      'sceneryPreset': sceneryPreset,
    if (offline) 'offline': '1' else if (cachedMaps) 'cachedMaps': '1',
    if (floatingControls) 'chrome': 'floating',
    // Local developer preview only. Must be explicitly opted into at build time.
    if (const bool.fromEnvironment('FPV_SCENERY_PREVIEW'))
      'sceneryPreview': '1',
    // BKG service terms currently restrict the service to test operation.
    if (const bool.fromEnvironment('FPV_SCENERY_COLLISION_DEBUG'))
      'sceneryCollisionDebug': '1',
    // Explicit diagnostic build; do not normalize unverified sources by default.
    if (nationwideDatum ||
        const bool.fromEnvironment('FPV_SWISS_VERTICAL_REFERENCE_TEST') ||
        const bool.fromEnvironment('FPV_SWISS_LN02_TERRAIN_TEST'))
      'swissTerrainDatumTest': '1',
    if (nationwideDatum ||
        const bool.fromEnvironment('FPV_SWISS_VERTICAL_REFERENCE_TEST') ||
        const bool.fromEnvironment('FPV_SWISS_LN02_BUILDINGS_TEST'))
      'swissBuildingDatumTest': '1',
    if (nationwideDatum ||
        const bool.fromEnvironment('FPV_SWISS_VERTICAL_REFERENCE_TEST') ||
        const bool.fromEnvironment('FPV_SWISS_LN02_VEGETATION_TEST'))
      'swissVegetationDatumTest': '1',
    if (nationwideDatum) 'swissNationwideDatumTest': '1',
    if (const bool.fromEnvironment('FPV_LEGACY_SCENE_RENDERING_TEST'))
      'fpvLegacySceneRendering': '1',
    if (const bool.fromEnvironment('FPV_WIDE_SCENE_HEADERS_TEST'))
      'fpvWideSceneHeadersTest': '1',
    if (swissQualification ||
        const bool.fromEnvironment('FPV_SWISS_LN02_STRUCTURES_TEST'))
      'swissStructuresDatumTest': '1',
    if (const bool.fromEnvironment('FPV_REGIONAL_3D_TEST'))
      'regional3DTest': '1',
  };
  return Uri(
    path: 'globe.html',
    queryParameters: parameters.isEmpty ? null : parameters,
  ).toString();
}
