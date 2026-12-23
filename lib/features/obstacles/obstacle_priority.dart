import 'dart:math' as math;

import 'obstacle_models.dart';

typedef _ObstacleScore = ({
  ObstacleFeature feature,
  int tier,
  double score,
  double distance,
  double approach,
});

/// Flight admission uses actual line segments, not feature IDs or endpoint distance.
/// The view-independent near tier is never displaced by distant scenery.
class ObstacleFocus {
  const ObstacleFocus(
    this.longitude,
    this.latitude,
    this.heading,
    this.quality, {
    this.velocityEast = 0,
    this.velocityNorth = 0,
  });
  final double longitude, latitude, heading;
  final bool quality;
  final double velocityEast, velocityNorth;
  int get optionalSwaps => quality ? 48 : 24;

  static bool isCable(ObstacleFeature f) =>
      (f.category == ObstacleCategory.powerLines ||
          f.category == ObstacleCategory.cableways) &&
      f.parts.any((p) => p.kind == 'LineString');
  static double landmarkHeight(ObstacleFeature f) {
    final height = double.tryParse(f.attributes['maxHeightAGL'] ?? '') ?? 0;
    return height.isFinite &&
            height >= 80 &&
            f.parts.length == 1 &&
            f.parts.first.kind == 'Point'
        ? height
        : 0;
  }

  // Same local metric as proximity(). Bounds are a conservative lower
  // bound for every vertex and segment, even when both endpoints are far.
  bool _outsideBounds(ObstacleFeature f, double distance, double sx) {
    final x =
        math.max(0.0, math.max(f.west - longitude, longitude - f.east)) * sx;
    final y =
        math.max(0.0, math.max(f.south - latitude, latitude - f.north)) *
        111320;
    return x * x + y * y > (distance + .001) * (distance + .001);
  }

  bool protectedNear(ObstacleFeature f, {bool retained = false}) {
    final distance = (isCable(f) ? 3000.0 : 1500.0) + (retained ? 500 : 0);
    final sx = 111320 * math.cos(latitude * math.pi / 180);
    return !_outsideBounds(f, distance, sx) &&
        proximity(f).distance <= distance;
  }

  double range(ObstacleFeature f) {
    final height = landmarkHeight(f);
    return height > 0 ? math.min(50000.0, height * 400) : 15000.0;
  }

  // Use measured horizontal velocity, not the direction of the camera, for
  // lookahead. Never move the safety zone away from the aircraft.
  ObstacleFocus get predicted {
    final speed = math.sqrt(
      velocityEast * velocityEast + velocityNorth * velocityNorth,
    );
    final seconds = speed > 0 ? math.min(8.0, 800 / speed) : 0.0;
    final sx = 111320 * math.max(.01, math.cos(latitude * math.pi / 180));
    return ObstacleFocus(
      (longitude + velocityEast * seconds / sx).clamp(-180.0, 180.0).toDouble(),
      (latitude + velocityNorth * seconds / 111320)
          .clamp(-89.9, 89.9)
          .toDouble(),
      heading,
      quality,
    );
  }

  int get limit => quality ? 2400 : 1200;

  ({double distance, double forward}) proximity(ObstacleFeature feature) {
    final sx = 111320 * math.cos(latitude * math.pi / 180);
    final sinHeading = math.sin(heading), cosHeading = math.cos(heading);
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
              ? (px * sinHeading + py * cosHeading) / distance
              : 1;
        }
        previous = point;
      }
    }
    return (distance: best, forward: forward);
  }

  // The synchronous and cooperative paths use the same scoring and selection.
  Iterable<_ObstacleScore?> _scoreCandidates(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained,
  ) sync* {
    final ahead = predicted;
    final sx = 111320 * math.cos(latitude * math.pi / 180);
    for (final f in candidates) {
      final old = retained.contains(f.id);
      final height = landmarkHeight(f);
      final landmark = height > 0;
      final maxRange =
          (landmark ? math.min(50000.0, height * 400) : 15000.0) +
          (old && !landmark ? 500 : 0);
      if (_outsideBounds(f, maxRange, sx)) {
        yield null;
        continue;
      }
      final p = proximity(f);
      final cable = isCable(f);
      final near = p.distance <= (cable ? 3000 : 1500);
      final heldNear = old && p.distance <= (cable ? 3500 : 2000);
      // A retained landmark cannot exceed its real model range. Local detail
      // gets a small exit margin, never an unbounded session cache.
      if (p.distance > maxRange) {
        yield null;
        continue;
      }
      final tier = near
          ? 0
          : heldNear
          ? 1
          : landmark && (p.forward > -.15 || old)
          ? 2
          : 3;
      final direction = p.forward > .5
          ? .75
          : p.forward < -.2
          ? 1.3
          : 1.0;
      final forecast = ahead.proximity(f).distance;
      final approach = math.min(p.distance, forecast + 250);
      final score = near || heldNear
          ? p.distance
          : approach *
                direction *
                (cable ? .65 : 1) /
                (landmark ? math.max(1, height / 80) : 1);
      yield (
        feature: f,
        tier: tier,
        score: score,
        distance: p.distance,
        approach: approach,
      );
    }
  }

  List<_ObstacleScore> _sortScores(List<_ObstacleScore> scored) {
    scored.sort((a, b) {
      final tier = a.tier.compareTo(b.tier);
      if (tier != 0) return tier;
      final score = a.score.compareTo(b.score);
      return score != 0 ? score : a.feature.id.compareTo(b.feature.id);
    });
    return scored;
  }

  List<_ObstacleScore> _scores(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained,
  ) => _sortScores(
    _scoreCandidates(candidates, retained).whereType<_ObstacleScore>().toList(),
  );

  List<ObstacleFeature> rank(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained,
  ) => _scores(candidates, retained).map((s) => s.feature).toList();

  /// Protected entrants bypass the optional exchange budget. All other
  /// previously admitted features survive unless a genuinely better candidate
  /// replaces them, or they leave coverage. No dependence on input order.
  List<ObstacleFeature> admit(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained,
  ) {
    return _admitScores(_scores(candidates, retained), retained);
  }

  /// Yield to the event loop during long candidate scans. An invalidated
  /// request never publishes a partially selected obstacle population.
  Future<List<ObstacleFeature>?> admitCooperative(
    Iterable<ObstacleFeature> candidates,
    Set<String> retained, {
    required bool Function() current,
    Duration sliceBudget = const Duration(milliseconds: 4),
    Future<void> Function()? yieldControl,
    void Function(int microseconds)? observeSlice,
  }) async {
    if (!current()) return null;
    final scored = <_ObstacleScore>[];
    final slice = Stopwatch()..start();
    for (final score in _scoreCandidates(candidates, retained)) {
      if (score != null) scored.add(score);
      if (slice.elapsed >= sliceBudget) {
        observeSlice?.call(slice.elapsedMicroseconds);
        if (yieldControl == null) {
          await Future<void>.delayed(Duration.zero);
        } else {
          await yieldControl();
        }
        if (!current()) return null;
        slice.reset();
      }
    }
    if (!current()) return null;
    final result = _admitScores(_sortScores(scored), retained);
    observeSlice?.call(slice.elapsedMicroseconds);
    return result;
  }

  List<ObstacleFeature> _admitScores(
    List<_ObstacleScore> scored,
    Set<String> retained,
  ) {
    final chosen = <String>{};
    void add(ObstacleFeature f) {
      if (chosen.length < limit) chosen.add(f.id);
    }

    for (final s in scored.where((s) => s.tier <= 1)) {
      add(s.feature);
    }
    // Separate bounded landmark reserve, after immediate hazards.
    final landmarkReserve = quality ? 160 : 80;
    final landmarks = scored.where((s) => s.tier == 2).toList();
    for (final s in [
      ...landmarks.where((s) => retained.contains(s.feature.id)),
      ...landmarks.where((s) => !retained.contains(s.feature.id)),
    ].take(landmarkReserve)) {
      add(s.feature);
    }
    for (final s in scored.where((s) => retained.contains(s.feature.id))) {
      add(s.feature);
    }
    for (final s in scored) {
      add(s.feature);
    }
    var exchanges = 0;
    final victims = scored.reversed
        .where(
          (s) =>
              s.tier == 3 &&
              retained.contains(s.feature.id) &&
              chosen.contains(s.feature.id),
        )
        .toList();
    var victimIndex = 0;
    for (final s in scored) {
      if (exchanges >= optionalSwaps || victimIndex >= victims.length) break;
      if (chosen.contains(s.feature.id)) continue;
      final victim = victims[victimIndex];
      // A turn alone cannot swap equally distant objects back and forth.
      // Require actual spatial/forecast improvement as well as view score.
      if (s.tier > victim.tier ||
          s.score >= victim.score * .65 ||
          s.approach >= victim.approach * .85) {
        continue;
      }
      chosen.remove(victim.feature.id);
      chosen.add(s.feature.id);
      victimIndex++;
      exchanges++;
    }
    return scored
        .where((s) => chosen.contains(s.feature.id))
        .map((s) => s.feature)
        .toList();
  }

  /// Deterministic 32-bit hash for coverage comparison; no raw coordinates or
  /// source IDs are included in the performance export.
  static int populationHash(Iterable<String> ids) {
    var hash = 0x811c9dc5;
    for (final id in ids.toSet().toList()..sort()) {
      for (final unit in [...id.codeUnits, 0]) {
        // Split the FNV multiplication to stay exact on Dart compiled to JS.
        hash = ((hash ^ unit) & 0xffffffff);
        hash = ((hash * 0x193) + ((hash & 0xff) << 24)) & 0xffffffff;
      }
    }
    return hash;
  }
}
