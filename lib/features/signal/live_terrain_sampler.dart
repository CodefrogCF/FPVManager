import 'dart:math' as math;

import '../../core/geo/geo_coordinate_service.dart';
import '../../core/models/flight_route.dart';
import '../../core/models/signal_settings.dart';
import '../routes/analysis/route_analysis.dart';
import 'live_sampling_policy.dart';
import 'radio_analysis.dart';

/// Diagnostics for the live profile, not a guarantee of terrain completeness.
class LiveTerrainSampleResult {
  const LiveTerrainSampleResult({
    required this.path,
    required this.coarseCount,
    required this.refinedCount,
    required this.queryCount,
    required this.maximumGapMeters,
    required this.coverageLimited,
    required this.tier,
  });
  final RadioPathResult path;
  final int coarseCount, refinedCount, queryCount;
  final double maximumGapMeters;
  final bool coverageLimited;
  final LiveSamplingTier tier;
  int get sampleCount => coarseCount + refinedCount;
}

/// Reuses the route radio kernel and route point interpolation. All terrain
/// calls are sequential and bounded by the existing 4096-point geometry limit.
/// A sparse *clear* profile must remain explicitly uncertain.
class LiveTerrainSampler {
  const LiveTerrainSampler._();

  static Future<LiveTerrainSampleResult> calculate({
    required SignalSettings signal,
    required Wgs84Coordinate target,
    required double targetHeight,
    required double distanceMeters,
    required LiveSamplingTier tier,
    required Future<List<double>> Function(List<Wgs84Coordinate>) sample,
    required bool Function() valid,
    bool Function()? shouldRefine,
    bool completeFirstPass = false,
    double? preferredGapMeters,
    bool refineObstructed = false,
  }) async {
    if (tier.coarsePoints < 2 ||
        tier.coarsePoints > 256 ||
        tier.refinementPoints < 0 ||
        tier.refinementPoints > 768 ||
        !tier.coverageGapMeters.isFinite ||
        tier.coverageGapMeters <= 0) {
      throw ArgumentError('Invalid live sampling budget');
    }
    final preferredGap = preferredGapMeters ?? tier.coverageGapMeters;
    if (!preferredGap.isFinite ||
        preferredGap <= 0 ||
        preferredGap > tier.coverageGapMeters) {
      throw ArgumentError('Invalid preferred live terrain gap');
    }
    final plan = RouteSamplingPlan.create([
      RouteWaypointInput(position: signal.pilot),
      RouteWaypointInput(position: target),
    ], spacing: LiveSamplingPolicy.spacing(distanceMeters));
    final all = plan.samples;
    final count = all.length;
    final indices = <int>{};
    final coarseCount = math.min(count, tier.coarsePoints);
    for (var i = 0; i < coarseCount; ++i) {
      indices.add((i * (count - 1) / (coarseCount - 1)).round());
    }
    final originalCoarseCount = indices.length;
    var refined = 0;
    if (completeFirstPass) {
      // Spend the existing refinement budget before the first round trip when
      // uniform gaps already prove that a clear path needs another pass.
      // This changes neither the candidate grid nor the clear-coverage limit.
      while (refined < tier.refinementPoints) {
        final ordered = indices.toList()..sort();
        final needsCoverage = Iterable<int>.generate(ordered.length - 1).any(
          (i) =>
              distanceMeters *
                  (all[ordered[i + 1]].fraction - all[ordered[i]].fraction) >
              preferredGap,
        );
        if (!needsCoverage) break;
        final additions = <int>[];
        for (var i = 1; i < ordered.length; ++i) {
          final left = ordered[i - 1], right = ordered[i];
          if (right - left > 1) {
            additions.add((left + right) ~/ 2);
          }
        }
        if (additions.isEmpty) break;
        // A partial wave needs measured relief/Fresnel priorities. Do not
        // spend a limited far-range budget only near the ground station.
        if (additions.length > tier.refinementPoints - refined) break;
        for (final index in additions) {
          if (refined >= tier.refinementPoints) break;
          if (indices.add(index)) ++refined;
        }
      }
    }
    final data = <int, double>{};
    var requests = 0;

    Future<void> fetch(List<int> positions) async {
      if (!valid()) {
        return;
      }
      for (
        var offset = 0;
        offset < positions.length;
        offset += LiveSamplingPolicy.maximumQueryPoints
      ) {
        final batch = positions
            .skip(offset)
            .take(LiveSamplingPolicy.maximumQueryPoints)
            .toList();
        final heights = await sample([
          for (final index in batch) all[index].position,
        ]);
        ++requests;
        if (!valid()) {
          return;
        }
        if (heights.length != batch.length ||
            heights.any((h) => !h.isFinite || h.abs() > 100000)) {
          throw const FormatException('Incomplete live terrain profile');
        }
        for (var i = 0; i < batch.length; ++i) {
          data[batch[i]] = heights[i];
        }
      }
    }

    RadioPathResult evaluate() {
      final sorted = data.keys.toList()..sort();
      return calculateRadioLink(
        settings: signal,
        target: target,
        altitude: targetHeight,
        pilotHeight: data[0]! + signal.antennaHeight,
        positions: [for (final i in sorted) all[i].position],
        heights: [for (final i in sorted) data[i]!],
      );
    }

    await fetch(indices.toList()..sort());
    if (!valid()) {
      throw const FormatException('Stale live terrain request');
    }
    // Reuse the first usable terrain pass immediately when it already proves a
    // physical blockage. A sampled obstruction needs only one valid terrain
    // intersection; proving a clear corridor requires adequate coverage.
    // Otherwise the old implementation always exhausted every refinement
    // point, even on a flat 500 m path already sampled every few metres.
    double maximumGap() {
      final ordered = data.keys.toList()..sort();
      var gap = 0.0;
      for (var i = 1; i < ordered.length; ++i) {
        gap = math.max(
          gap,
          distanceMeters *
              (all[ordered[i]].fraction - all[ordered[i - 1]].fraction),
        );
      }
      return gap;
    }

    LiveTerrainSampleResult snapshot(RadioPathResult path) {
      final gap = maximumGap();
      return LiveTerrainSampleResult(
        path: path,
        coarseCount: originalCoarseCount,
        refinedCount: refined,
        queryCount: requests,
        maximumGapMeters: gap,
        coverageLimited: gap > tier.coverageGapMeters,
        tier: tier,
      );
    }

    // Bounded adaptive refinement. If the aircraft has already left the
    // sampled ray, do not spend additional most-detailed terrain requests
    // refining an obsolete *clear* profile. The controller rejects that
    // outdated result and queues the newest pose. Confirmed obstacles may
    // still be rechecked against the current ray before publication.
    while (true) {
      if (!valid()) throw const FormatException('Stale live terrain request');
      final evaluated = evaluate();
      if ((evaluated.state == RadioPathState.obstructed &&
              (!refineObstructed || maximumGap() <= preferredGap)) ||
          (evaluated.state == RadioPathState.noSampledObstruction &&
              maximumGap() <= preferredGap) ||
          refined >= tier.refinementPoints ||
          data.length >= count ||
          (shouldRefine != null && !shouldRefine())) {
        return snapshot(evaluated);
      }
      final sorted = data.keys.toList()..sort();
      final profile = evaluated.profile;
      final candidates = <(int, double)>[];
      for (var i = 1; i < sorted.length; ++i) {
        final left = sorted[i - 1], right = sorted[i];
        if (right - left <= 1) continue;
        final a = profile[i - 1], b = profile[i];
        final leftMargin = a.clearance - signal.clearanceFraction * a.radius;
        final rightMargin = b.clearance - signal.clearanceFraction * b.radius;
        final rise = (a.surface - b.surface).abs();
        final gap = distanceMeters * (all[right].fraction - all[left].fraction);
        final nearRay = math.max(
          0,
          140 - math.min(leftMargin.abs(), rightMargin.abs()),
        );
        final crossing = (leftMargin <= 0) != (rightMargin <= 0);
        final priority =
            gap / tier.coverageGapMeters +
            math.min(rise, 500) / 8 +
            nearRay / 7 +
            (crossing ? 30 : 0);
        candidates.add(((left + right) ~/ 2, priority));
      }
      if (candidates.isEmpty) return snapshot(evaluated);
      candidates.sort((a, b) {
        final score = b.$2.compareTo(a.$2);
        return score != 0 ? score : a.$1.compareTo(b.$1);
      });
      final remaining = tier.refinementPoints - refined;
      final selected = <int>[];
      for (final candidate in candidates) {
        if (selected.length >= math.min(remaining, 256)) break;
        if (!data.containsKey(candidate.$1)) selected.add(candidate.$1);
      }
      if (selected.isEmpty) return snapshot(evaluated);
      selected.sort();
      await fetch(selected);
      if (!valid()) throw const FormatException('Stale live terrain request');
      refined += selected.length;
    }
  }
}
