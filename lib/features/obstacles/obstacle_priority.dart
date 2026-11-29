import 'dart:math' as math;

import 'obstacle_models.dart';

/// Flight admission uses actual line segments, not feature IDs or endpoint distance.
/// The view-independent near tier is never displaced by distant scenery.
class ObstacleFocus {
  const ObstacleFocus(
    this.longitude,
    this.latitude,
    this.heading,
    this.quality,
  );
  final double longitude, latitude, heading;
  final bool quality;
  int get limit => quality ? 2400 : 1200;

  ({double distance, double forward}) proximity(ObstacleFeature feature) {
    final sx = 111320 * math.cos(latitude * math.pi / 180);
    var best = double.infinity, forward = 0.0;
    for (final part in feature.parts) {
      List<double>? previous;
      for (final point in part.coordinates) {
        final x = (point[0] - longitude) * sx;
        final y = (point[1] - latitude) * 111320;
        var px = x, py = y;
        if (previous != null && part.kind != 'Point') {
          final ax = (previous[0] - longitude) * sx;
          final ay = (previous[1] - latitude) * 111320;
          final dx = x - ax, dy = y - ay;
          final length = dx * dx + dy * dy;
          final t = length > 0
              ? (-(ax * dx + ay * dy) / length).clamp(0.0, 1.0).toDouble()
              : 0.0;
          px = ax + dx * t;
          py = ay + dy * t;
        }
        final distance = math.sqrt(px * px + py * py);
        if (distance < best) {
          best = distance;
          forward = distance > 0
              ? (px * math.sin(heading) + py * math.cos(heading)) / distance
              : 1;
        }
        previous = point;
      }
    }
    return (distance: best, forward: forward);
  }

  List<ObstacleFeature> rank(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained,
  ) {
    final scored = <({ObstacleFeature feature, int tier, double score})>[];
    for (final f in candidates) {
      final p = proximity(f);
      final height = double.tryParse(f.attributes['maxHeightAGL'] ?? '') ?? 0;
      final landmark =
          height.isFinite &&
          height >= 80 &&
          f.parts.length == 1 &&
          f.parts.first.kind == 'Point';
      final cable =
          (f.category == ObstacleCategory.powerLines ||
              f.category == ObstacleCategory.cableways) &&
          f.parts.any((p) => p.kind == 'LineString');
      final near = p.distance <= 1500 || (cable && p.distance <= 3000);
      final range = landmark ? math.min(50000.0, height * 400) : 15000.0;
      if (p.distance > range) continue;
      // Near hazards first (including lines crossing the aircraft vicinity),
      // then prominent visible landmarks, then direction-weighted local detail.
      final tier = near
          ? 0
          : landmark && (p.forward > -.15 || retained.contains(f.id))
          ? 1
          : 2;
      final direction = near
          ? 1.0
          : p.forward > .5
          ? .6
          : p.forward < -.2
          ? 1.5
          : 1.0;
      final score =
          p.distance *
          direction *
          (cable ? .65 : 1) *
          (retained.contains(f.id) && !near ? .85 : 1) /
          (landmark && !near ? math.max(1, height / 80) : 1);
      scored.add((feature: f, tier: tier, score: score));
    }
    scored.sort((a, b) {
      final tier = a.tier.compareTo(b.tier);
      if (tier != 0) return tier;
      final score = a.score.compareTo(b.score);
      return score != 0 ? score : a.feature.id.compareTo(b.feature.id);
    });
    return scored.map((s) => s.feature).toList();
  }
}
