import 'dart:convert';

import 'package:flutter/foundation.dart';

import 'obstacle_models.dart';
import 'swiss_obstacle_heights.dart';

/// Retain only the previous admitted population (including attachment-only
/// points). Source features are immutable. Re-read DB objects are compared
/// exactly before reusing geometry: IDs alone are not sufficient.
class PreparedObstaclePayload {
  PreparedObstaclePayload(
    this.source,
    this.supportOnly,
    this.payload,
    this.encoded,
    this.projected,
  );
  final ObstacleFeature source;
  final bool supportOnly;
  final Map<String, dynamic> payload;
  final String encoded;
  final int projected;
}

bool _sameSource(ObstacleFeature a, ObstacleFeature b) {
  if (identical(a, b)) return true;
  if (a.id != b.id ||
      !mapEquals(a.attributes, b.attributes) ||
      a.parts.length != b.parts.length) {
    return false;
  }
  for (var i = 0; i < a.parts.length; i++) {
    final p = a.parts[i], q = b.parts[i];
    if (p.kind != q.kind ||
        p.mode != q.mode ||
        p.coordinates.length != q.coordinates.length) {
      return false;
    }
    for (var j = 0; j < p.coordinates.length; j++) {
      final x = p.coordinates[j], y = q.coordinates[j];
      if (x.length != y.length) return false;
      for (var k = 0; k < x.length; k++) {
        if (x[k] != y[k] || (x[k] == 0 && x[k].isNegative != y[k].isNegative)) {
          return false;
        }
      }
    }
  }
  return true;
}

class ObstaclePayloadCache {
  String? _snapshot;
  SwissObstacleHeights? _heights;
  Map<String, PreparedObstaclePayload> _entries = {};
  int _generation = 0;

  void clear() {
    _generation++;
    _snapshot = null;
    _heights = null;
    _entries = {};
  }

  ObstaclePayloadPass begin(String snapshot, SwissObstacleHeights heights) {
    final generation = ++_generation;
    final previous = _snapshot == snapshot && identical(_heights, heights)
        ? _entries
        : <String, PreparedObstaclePayload>{};
    return ObstaclePayloadPass._(previous, heights, (next) {
      if (_generation != generation) return;
      _snapshot = snapshot;
      _heights = heights;
      _entries = next;
    });
  }
}

class ObstaclePayloadPass {
  ObstaclePayloadPass._(this._previous, this._heights, this._publish);
  final Map<String, PreparedObstaclePayload> _previous;
  final SwissObstacleHeights _heights;
  final void Function(Map<String, PreparedObstaclePayload>) _publish;
  final Map<String, PreparedObstaclePayload> _next = {};

  ({PreparedObstaclePayload entry, bool reused}) prepare(
    ObstacleFeature feature,
    bool supportOnly,
  ) {
    final old = _previous[feature.id];
    if (old != null &&
        old.supportOnly == supportOnly &&
        _sameSource(old.source, feature)) {
      _next[feature.id] = old;
      return (entry: old, reused: true);
    }
    final entry = _convert(feature, supportOnly, _heights);
    _next[feature.id] = entry;
    return (entry: entry, reused: false);
  }

  void commit() => _publish(Map.unmodifiable(_next));
}

PreparedObstaclePayload _convert(
  ObstacleFeature f,
  bool supportOnly,
  SwissObstacleHeights heights,
) {
  var projected = 0;
  final converted = <Map<String, dynamic>>[];
  for (final p in f.parts) {
    final positions = p.coordinates
        .map(
          (a) => List<double?>.unmodifiable([
            a[0],
            a[1],
            p.mode == 'absolute' && a.length == 3
                ? heights.ellipsoidHeight(a[0], a[1], a[2])
                : null,
          ]),
        )
        .toList();
    final elevated = positions.every((p) => p[2] != null);
    // For an isolated Point, the published maxHeightAGL describes
    // the actual object height at the same position. For a line or
    // polygon it may apply anywhere on the feature, not each vertex.
    final agl = double.tryParse(f.attributes['maxHeightAGL'] ?? '');
    final heightAgl =
        p.kind == 'Point' &&
            f.parts.length == 1 &&
            agl != null &&
            agl.isFinite &&
            agl > 0 &&
            agl < 1500
        ? agl
        : null;
    if (!elevated && heightAgl == null) projected++;
    converted.add(
      Map<String, dynamic>.unmodifiable({
        'kind': p.kind,
        'elevated': elevated,
        'coordinates': List<List<double?>>.unmodifiable(positions),
        'heightAgl': ?heightAgl,
      }),
    );
  }
  // Optional OSM-style tags from imported metadata refine only the
  // schematic model selection. The BAZL obstacle classification and
  // source geometry remain authoritative for safety/route analysis.
  const towerKeys = <String>{
    'man_made',
    'tower:type',
    'tower:construction',
    'construction',
    'power',
    'communication:mobile_phone',
    'communication:radio',
    'communication:television',
  };
  final osmTags = <String, String>{
    for (final entry in f.attributes.entries)
      if (towerKeys.contains(entry.key) && entry.value.length <= 100)
        entry.key: entry.value,
  };
  final payload = Map<String, dynamic>.unmodifiable({
    'id': f.id,
    'category': f.category.name,
    'sourceType': f.sourceType,
    if (osmTags.isNotEmpty)
      'osmTags': Map<String, String>.unmodifiable(osmTags),
    if (supportOnly) 'supportOnly': true,
    'parts': List<Map<String, dynamic>>.unmodifiable(converted),
  });
  return PreparedObstaclePayload(
    f,
    supportOnly,
    payload,
    jsonEncode(payload),
    projected,
  );
}
