import 'dart:convert';

import 'scenery_replacement.dart';

/// Portable survey contract, independent of provider-specific runtime options.
const surveyMinimumAppVersion = '0.21.1';
const surveyExtensionVersion = 1;

Never _invalid(String field) => throw FormatException('Invalid survey $field');

Map<String, dynamic> _object(Object? value, String field, Set<String> keys) {
  if (value is! Map<String, dynamic> ||
      value.keys.any((key) => !keys.contains(key))) {
    _invalid(field);
  }
  return value;
}

void _text(Object? value, String field, {int limit = 256}) {
  if (value is! String || value.trim().isEmpty || value.length > limit) {
    _invalid(field);
  }
}

void _number(Object? value, String field, num low, num high) {
  if (value is! num || !value.isFinite || value < low || value > high) {
    _invalid(field);
  }
}

// Use the same conservative geographic polygon validator as runtime replacement.
List<dynamic> _regions(Object? value, Map anchor) =>
    (validateSceneryReplacement({
              'schemaVersion': 1,
              'buildings': {'enabled': false, 'regions': value, 'features': []},
              'terrain': {'enabled': false, 'regions': []},
            }, anchor)['buildings']
            as Map)['regions']
        as List;

String _regionKey(dynamic region) {
  final points = region as List;
  final keys = points.map((p) => jsonEncode(p)).toList();
  var first = 0;
  for (var i = 1; i < keys.length; i++) {
    if (keys[i].compareTo(keys[first]) < 0) {
      first = i;
    }
  }
  return [...keys.skip(first), ...keys.take(first)].join(';');
}

// Conservative bounding-box test: ambiguous overlaps are rejected, never
// interpreted as complete survey coverage. Unwrap relative to the anchor.
bool _mayOverlap(List a, List b, Map anchor) {
  List<double> extent(List polygon) {
    final xs = polygon.map(
      (p) =>
          (((p as List)[0] as num) - (anchor['longitude'] as num) + 540) % 360 -
          180,
    );
    final ys = polygon.map((p) => ((p as List)[1] as num).toDouble());
    final x = xs.map((v) => v.toDouble()).toList()..sort();
    final y = ys.toList()..sort();
    return [x.first, y.first, x.last, y.last];
  }

  final x = extent(a), y = extent(b);
  return x[0] <= y[2] && y[0] <= x[2] && x[1] <= y[3] && y[1] <= x[3];
}

/// Validates metadata and asset references. Does not certify survey accuracy,
/// convert CRS, or activate candidate replacement regions.
Map<String, dynamic> validateScenerySurvey(
  Object? value,
  Map<String, dynamic> doc,
) {
  final survey = _object(value, 'extension', {
    'version',
    'producer',
    'sourceReference',
    'anchor',
    'localFrame',
    'accuracy',
    'coverage',
    'noData',
    'replacementRegions',
    'resources',
    'orthophotoBounds',
    'buildingFeatureIds',
  });
  if (survey['version'] is! int ||
      survey['version'] != surveyExtensionVersion) {
    throw const FormatException('Unsupported survey extension version');
  }
  final producer = _object(survey['producer'], 'producer', {
    'application',
    'version',
    'reconstructionId',
    'method',
  });
  for (final k in ['application', 'version', 'reconstructionId', 'method']) {
    _text(producer[k], 'producer.$k');
  }
  final reference = _object(survey['sourceReference'], 'sourceReference', {
    'horizontalCrs',
    'verticalDatum',
    'transformation',
  });
  for (final k in ['horizontalCrs', 'verticalDatum', 'transformation']) {
    _text(reference[k], 'sourceReference.$k', limit: 2048);
  }
  if (survey['localFrame'] != 'ENU_METRES') {
    _invalid('localFrame (expected ENU_METRES)');
  }
  final anchor = _object(survey['anchor'], 'anchor', {
    'longitude',
    'latitude',
    'heightM',
    'reference',
  });
  _number(anchor['longitude'], 'anchor.longitude', -180, 180);
  _number(anchor['latitude'], 'anchor.latitude', -90, 90);
  _number(anchor['heightM'], 'anchor.heightM', -10000, 20000);
  if (anchor['reference'] != 'WGS84_ELLIPSOID') {
    _invalid('anchor.reference (expected WGS84_ELLIPSOID)');
  }
  final accuracy = _object(survey['accuracy'], 'accuracy', {
    'horizontalRmseM',
    'verticalRmseM',
    'controlPointCount',
    'method',
  });
  if (![
    'unverified',
    'estimated',
    'checkpoints',
  ].contains(accuracy['method'])) {
    _invalid('accuracy.method');
  }
  for (final k in ['horizontalRmseM', 'verticalRmseM']) {
    if (accuracy[k] != null) {
      _number(accuracy[k], 'accuracy.$k', 0, 10000);
    }
  }
  if (accuracy['controlPointCount'] != null) {
    if (accuracy['controlPointCount'] is! int) {
      _invalid('accuracy.controlPointCount');
    }
    _number(
      accuracy['controlPointCount'],
      'accuracy.controlPointCount',
      0,
      1000000,
    );
  }
  if (accuracy['method'] == 'unverified' &&
      (accuracy['horizontalRmseM'] != null ||
          accuracy['verticalRmseM'] != null)) {
    _invalid('accuracy: unverified results must not claim RMSE');
  }
  if (accuracy['method'] == 'checkpoints' &&
      (accuracy['horizontalRmseM'] == null ||
          accuracy['verticalRmseM'] == null ||
          (accuracy['controlPointCount'] as int? ?? 0) < 3)) {
    _invalid(
      'accuracy: checkpoint RMSE requires at least three control points',
    );
  }
  final coverage = _regions(survey['coverage'], anchor);
  final noData = _regions(survey['noData'], anchor);
  if (coverage.isEmpty) {
    _invalid('coverage: at least one polygon is required');
  }
  final coverageKeys = coverage.map(_regionKey).toSet();
  if (coverageKeys.length != coverage.length ||
      noData.map(_regionKey).toSet().length != noData.length) {
    _invalid('coverage/noData: duplicate polygon');
  }
  final replacements = _object(
    survey['replacementRegions'],
    'replacementRegions',
    {'terrain', 'buildings', 'imagery'},
  );
  final normalized = <String, dynamic>{};
  for (final k in ['terrain', 'buildings', 'imagery']) {
    final polygons = _regions(replacements[k], anchor);
    final keys = polygons.map(_regionKey).toSet();
    if (keys.length != polygons.length ||
        !coverageKeys.containsAll(keys) ||
        polygons.any(
          (p) => noData.any((n) => _mayOverlap(p as List, n as List, anchor)),
        )) {
      _invalid(
        'replacementRegions.$k: use complete coverage polygons outside no-data bounds',
      );
    }
    normalized[k] = polygons;
  }
  final resources = _object(survey['resources'], 'resources', {
    'terrainVisual',
    'terrainCollision',
    'orthophotoVisual',
  });
  final assets = doc['assets'] as List;
  final collision = doc['collision'] as Map;
  final lods = (doc['extensions'] as Map?)?['lods'] as Map?;
  final variants = <Object?>{
    if (lods != null)
      for (final levels in lods.values) ...(levels as Map).values,
  };
  for (final k in resources.keys) {
    final id = resources[k];
    final collider = k == 'terrainCollision';
    final asset =
        assets.where((a) => (a as Map)['id'] == id).firstOrNull as Map?;
    if (id is! String ||
        asset == null ||
        asset['provider'] != 'managed' ||
        asset['role'] != (collider ? 'collision' : 'visual') ||
        variants.contains(id) ||
        (collider && !(collision['assetIds'] as List).contains(id))) {
      _invalid('resources.$k: expected a declared managed base asset');
    }
    if (k == 'orthophotoVisual' &&
        ((asset['model'] as Map)['textures'] as int) < 1) {
      _invalid('resources.orthophotoVisual: expected embedded texture');
    }
  }
  final bounds = survey['orthophotoBounds'];
  if (bounds != null) {
    if (bounds is! List ||
        bounds.length != 4 ||
        bounds.any((v) => v is! num || !v.isFinite) ||
        !resources.containsKey('orthophotoVisual')) {
      _invalid('orthophotoBounds');
    }
    final west = bounds[0] as num,
        south = bounds[1] as num,
        east = bounds[2] as num,
        north = bounds[3] as num;
    final original = survey['anchor'] as Map;
    if (resources['orthophotoVisual'] == resources['terrainVisual'] ||
        !assets.any(
          (a) =>
              (a as Map)['role'] == 'visual' &&
              a['id'] != resources['orthophotoVisual'] &&
              !variants.contains(a['id']),
        )) {
      _invalid('orthophotoBounds: expected a separate visual resource');
    }
    if (west < -180 ||
        east > 180 ||
        south < -90 ||
        north > 90 ||
        west >= east ||
        south >= north ||
        [
          west,
          east,
        ].any((v) => (v - (original['longitude'] as num)).abs() > .02) ||
        [
          south,
          north,
        ].any((v) => (v - (original['latitude'] as num)).abs() > .02)) {
      _invalid('orthophotoBounds: expected local geographic rectangle');
    }
  }
  if ((normalized['terrain'] as List).isNotEmpty &&
          (!resources.containsKey('terrainVisual') ||
              !resources.containsKey('terrainCollision')) ||
      (normalized['imagery'] as List).isNotEmpty &&
          !resources.containsKey('orthophotoVisual')) {
    _invalid('replacementRegions: corresponding survey resources are required');
  }
  final featureIds = survey['buildingFeatureIds'];
  if (featureIds != null) {
    final uuid = RegExp(r'^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$');
    if (featureIds is! List ||
        featureIds.isEmpty ||
        featureIds.length > 1024 ||
        featureIds.any((id) => id is! String || !uuid.hasMatch(id)) ||
        featureIds.toSet().length != featureIds.length ||
        producer['application'] != 'FPVManager regional converter' ||
        producer['method'] != 'official-geodata' ||
        !(reference['horizontalCrs'] as String)
            .split('; ')
            .every((v) => v == 'EPSG:2056+5728') ||
        (collision['assetIds'] as List).isEmpty) {
      _invalid(
        'buildingFeatureIds: expected complete Swiss source UUIDs and collision assets',
      );
    }
    final replacement = doc['replacement'] as Map?;
    final rules =
        (replacement?['buildings'] as Map?)?['features'] as List? ?? [];
    if (rules.any((f) => !surveyBuildingFeatureAllowed(f as Map, survey))) {
      _invalid(
        'buildingFeatureIds: replacement outside declared source identities',
      );
    }
  }
  return {
    ...survey,
    'coverage': coverage,
    'noData': noData,
    'replacementRegions': normalized,
  };
}

/// A local override is deliberately separate from producer accuracy evidence.
bool surveyPlacementIsOriginal(Map<String, dynamic> doc, Map survey) {
  final anchor = doc['anchor'] as Map, original = survey['anchor'] as Map;
  return [
        'longitude',
        'latitude',
        'heightM',
        'reference',
      ].every((k) => anchor[k] == original[k]) &&
      doc['scale'] == 1 &&
      [
        'headingDeg',
        'pitchDeg',
        'rollDeg',
      ].every((k) => (doc['rotation'] as Map)[k] == 0);
}

/// Legacy provider offsets are not valid survey calibration. Reject them
/// rather than interpreting a source datum or terrain height a second time.
String? surveyPlacementConflict(Map<String, dynamic> doc) {
  if ((doc['anchor'] as Map)['reference'] != 'WGS84_ELLIPSOID') {
    return 'Survey placement requires an absolute WGS84 ellipsoid anchor';
  }
  if ((doc['assets'] as List).any(
    (a) => (a as Map)['provider'] == 'remote-tiles',
  )) {
    return 'Survey ENU placement requires local GLB/FPC geometry';
  }
  final c = (doc['extensions'] as Map?)?['cesium'];
  if (c == null) return null;
  if (c is! Map) return 'Invalid survey placement extension';
  if ((c['heightAlignmentMode'] != null &&
          c['heightAlignmentMode'] != 'fixed') ||
      c['requireGroundCalibration'] == true ||
      c['heightCalibration'] != null ||
      c['groundReferenceLocalUp'] != null ||
      c['terrainBaseOffsetM'] != null ||
      (c['terrainRelativeFineAdjustmentM'] ?? 0) != 0 ||
      (c['heightOffsetM'] ?? 0) != 0 ||
      (c['bkgHeightOffsetM'] ?? 0) != 0 ||
      c['terrainCertificate'] != null ||
      c['terrainCertificates'] != null ||
      c['terrainUnderlay'] != null ||
      c['replaceBuildings'] == true ||
      c['clipTerrain'] == true) {
    return 'Survey placement conflicts with legacy provider calibration; restore the survey anchor';
  }
  return null;
}

/// Only exact declared Swiss UUIDs, not a broad EGID or arbitrary property.
bool surveyBuildingFeatureAllowed(Map feature, Map survey) =>
    feature['provider'] == 'swisstopo' &&
    feature['property'] == 'UUID' &&
    ((survey['buildingFeatureIds'] as List?) ?? []).contains(feature['id']);

/// Interchange requires canonical metric placement. Local catalog edits can
/// retain source metadata but cannot be exported as a calibrated survey until
/// restored to the original pose.
void validateSurveyPackagePlacement(Map<String, dynamic> doc, Map survey) {
  final conflict = surveyPlacementConflict(doc);
  if (conflict != null) _invalid(conflict);
  if (!surveyPlacementIsOriginal(doc, survey)) {
    _invalid(
      'package placement: restore original ellipsoid anchor, unit scale and zero rotation',
    );
  }
  final replacement = doc['replacement'] as Map?;
  if (replacement == null) return;
  final plans = survey['replacementRegions'] as Map;
  for (final k in ['buildings', 'terrain']) {
    final active = replacement[k] as Map;
    if (active['enabled'] != true) continue;
    final allowed = (plans[k] as List).map(_regionKey).toSet();
    if (k == 'buildings' &&
            (active['features'] as List).any(
              (f) => !surveyBuildingFeatureAllowed(f as Map, survey),
            ) ||
        (active['regions'] as List).any(
          (p) => !allowed.contains(
            _regionKey(k == 'terrain' ? (p as Map)['polygon'] : p),
          ),
        ) ||
        (doc['collision'] as Map)['enabled'] != true) {
      _invalid(
        'active $k replacement exceeds declared survey regions or lacks collision',
      );
    }
  }
}
