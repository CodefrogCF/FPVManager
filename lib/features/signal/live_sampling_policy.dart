import 'dart:math' as math;

import 'radio_analysis.dart';

/// A bounded policy for live terrain profiling. The tiers are performance
/// budgets, not guarantees about the resolution of available Cesium terrain.
class LiveSamplingTier {
  const LiveSamplingTier({
    required this.name,
    required this.coarsePoints,
    required this.refinementPoints,
    required this.coverageGapMeters,
    required this.minimumInterval,
  });

  final String name;
  final int coarsePoints, refinementPoints;
  final double coverageGapMeters;
  final Duration minimumInterval;
}

class LiveSamplingPolicy {
  static const maximumPathMeters = radioMaximumPathMeters;
  // The established route/profile geometry bound. A logical terrain query can
  // carry a complete first pass while Cesium's tile workers remain bounded.
  static const maximumQueryPoints = 4096;

  static LiveSamplingTier forDistance(double distanceMeters) {
    if (!distanceMeters.isFinite ||
        distanceMeters < 0 ||
        distanceMeters > maximumPathMeters) {
      throw ArgumentError.value(distanceMeters, 'distanceMeters');
    }
    if (distanceMeters <= 6000) {
      return const LiveSamplingTier(
        name: 'highResolution',
        // The first 256 points cover short paths. Fast flight fuses the next
        // complete midpoint wave when the 16 m coverage limit requires it,
        // spending this same refinement budget without another round trip.
        coarsePoints: 256,
        refinementPoints: 384,
        coverageGapMeters: 16,
        minimumInterval: Duration(milliseconds: 200),
      );
    }
    if (distanceMeters <= 15000) {
      return const LiveSamplingTier(
        name: 'adaptive',
        coarsePoints: 128,
        refinementPoints: 128,
        coverageGapMeters: 80,
        minimumInterval: Duration(milliseconds: 450),
      );
    }
    if (distanceMeters <= 30000) {
      return const LiveSamplingTier(
        name: 'longRange',
        coarsePoints: 96,
        refinementPoints: 96,
        coverageGapMeters: 165,
        minimumInterval: Duration(milliseconds: 850),
      );
    }
    // Smooth the resource reduction around the 30-km boundary. This avoids
    // a sudden quality drop solely because a profile crossed a tier limit.
    final fraction = ((distanceMeters - 30000) / 20000).clamp(0.0, 1.0);
    return LiveSamplingTier(
      name: 'extendedRange',
      coarsePoints: 96,
      refinementPoints: (96 - 32 * fraction).round(),
      coverageGapMeters: 300,
      minimumInterval: const Duration(milliseconds: 1500),
    );
  }

  static Duration interval(
    double speedMetersPerSecond, [
    double distanceMeters = 0,
  ]) {
    final speedInterval = speedMetersPerSecond >= 30
        ? 200
        : speedMetersPerSecond >= 12
        ? 400
        : 800;
    if (distanceMeters < 1 ||
        !distanceMeters.isFinite ||
        distanceMeters > maximumPathMeters) {
      return Duration(milliseconds: speedInterval);
    }
    return Duration(
      milliseconds: math.max(
        speedInterval,
        forDistance(distanceMeters).minimumInterval.inMilliseconds,
      ),
    );
  }

  static Duration urgentInterval(double distance) {
    if (!distance.isFinite ||
        distance < 1 ||
        distance > maximumPathMeters ||
        distance <= 6000) {
      return const Duration(milliseconds: 120);
    }
    return Duration(
      milliseconds: math.max(
        250,
        forDistance(distance).minimumInterval.inMilliseconds ~/ 2,
      ),
    );
  }

  /// Start the next exact current-pose query before expected motion consumes
  /// the established freshness allowance. Never change the allowance itself.
  static Duration motionInterval(
    double speed,
    double distance,
    double latencyMs, {
    double verticalSpeed = 0,
  }) {
    final normal = interval(speed, distance);
    if (!speed.isFinite ||
        (speed < 12 && verticalSpeed.abs() < 3) ||
        !distance.isFinite ||
        distance < 0 ||
        distance > maximumPathMeters ||
        !latencyMs.isFinite ||
        !verticalSpeed.isFinite) {
      return normal;
    }
    final horizontalBudget = speed >= 12
        ? maximumStaleness(speed, distance) / speed * 1000
        : double.infinity;
    final verticalBudget = verticalSpeed.abs() >= 3
        ? 12 / verticalSpeed.abs() * 1000
        : double.infinity;
    // Turnaround starts at request dispatch. Reserve a separate pose
    // interval for fast near-field flight before dispatch.
    final poseReserveMs = speed >= 40 && distance <= 6000 ? 80 : 0;
    final available =
        math.min(horizontalBudget, verticalBudget) - latencyMs - poseReserveMs;
    return Duration(
      milliseconds: available
          .round()
          .clamp(urgentInterval(distance).inMilliseconds, normal.inMilliseconds)
          .toInt(),
    );
  }

  /// Keep the actual drift already consumed by the previous observation in
  /// the scheduling budget. This is only an admission decision, not a change
  /// to the validity thresholds or to the sampled path.
  static bool hasCoalescingHeadroom({
    required double speed,
    required double verticalSpeed,
    required double distance,
    required double horizontalDrift,
    required double verticalDrift,
    required double turnaroundMs,
    required Duration normalInterval,
  }) {
    if (![
      speed,
      verticalSpeed,
      distance,
      horizontalDrift,
      verticalDrift,
      turnaroundMs,
    ].every((v) => v.isFinite)) {
      return false;
    }
    final seconds = (turnaroundMs + normalInterval.inMilliseconds) / 1000;
    return horizontalDrift + speed.abs() * seconds <
            maximumStaleness(speed, distance) &&
        verticalDrift + verticalSpeed.abs() * seconds < 12;
  }

  /// Coalesce acceleration requests under measured turnaround pressure while
  /// a verified result is still fresh. Urgent recovery of an unknown/stale
  /// observation must not be delayed by this policy.
  static Duration loadAwareInterval(
    Duration requested,
    Duration normal,
    double turnaroundMs, {
    required bool previousFresh,
  }) {
    if (!previousFresh || !turnaroundMs.isFinite || turnaroundMs < 250) {
      return requested;
    }
    final floor = math.min(
      normal.inMilliseconds,
      math.min(350, (turnaroundMs * .6).round()),
    );
    return Duration(milliseconds: math.max(requested.inMilliseconds, floor));
  }

  /// A fast near-field ray can be materially obsolete long before the
  /// four-second hard deadline. Keep the existing long-range delay and
  /// cap the acceleration of cancellation to avoid starving slow providers.
  static Duration motionSupersessionDelay(double speed, double distance) {
    if (!speed.isFinite ||
        speed < 30 ||
        !distance.isFinite ||
        distance < 0 ||
        distance > 6000) {
      return const Duration(milliseconds: 2500);
    }
    final driftMs = maximumStaleness(speed, distance) * 1.5 / speed * 1000;
    return Duration(milliseconds: driftMs.ceil().clamp(750, 2500).toInt());
  }

  /// Only the regular route planner creates candidate positions. Their actual
  /// terrain heights can be sampled much more sparsely, within a fixed budget.
  static double spacing(double distanceMeters) => distanceMeters <= 6000
      // RouteSamplingPlan requires spacing >= 5 m. A finer value would
      // invalidate the entire live profile, leaving even nearby links unknown.
      ? math.max(5.0, math.min(6.0, distanceMeters / 1000))
      : math.min(100.0, math.max(8.0, distanceMeters / 750));

  static double maximumStaleness(
    double speedMetersPerSecond, [
    double? distanceMeters,
  ]) {
    // A 60–70 m/s aircraft can travel tens of metres while terrain is being
    // sampled. Never treat an old, clear near-field ray as verified across a
    // 40 m displacement near a cliff or ridge. Recompute instead. Unknown is
    // preferable to a false clear if the provider cannot keep up.
    if (distanceMeters != null &&
        distanceMeters >= 0 &&
        distanceMeters <= 6000) {
      return math.max(12, math.min(24, speedMetersPerSecond * 0.35));
    }
    return math.max(
      12,
      speedMetersPerSecond *
          math.min(3.5, 0.6 + math.max(0, distanceMeters ?? 0) / 18000),
    );
  }
}
