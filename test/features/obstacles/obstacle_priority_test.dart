import 'package:flutter_test/flutter_test.dart';
import 'package:drift/native.dart';
import 'package:fpvmanager/core/osint/osint_cache_database.dart';
import 'package:fpvmanager/features/obstacles/obstacle_models.dart';
import 'package:fpvmanager/features/obstacles/obstacle_priority.dart';

ObstacleFeature point(
  String id,
  double lon,
  double lat, {
  double height = 20,
}) => ObstacleFeature(
  id: id,
  name: id,
  attributes: {'obstacleType': 'TOWER', 'maxHeightAGL': '$height'},
  parts: [
    ObstaclePart('Point', 'absolute', [
      [lon, lat, 1000],
    ]),
  ],
);

void main() {
  test('canonical snapshot migration preserves duplicate geometry and ignores generated group numbers', () async {
    final db = OsintCacheDatabase(NativeDatabase.memory());
    addTearDown(db.close);
    final now = DateTime.utc(2026, 11, 29);
    ObstacleSnapshot snapshot(String key) => ObstacleSnapshot(
      key: key,
      assetUrl: 'fixture',
      checksum: '',
      sourceUpdated: null,
      fetchedAt: now,
      checkedAt: now,
      count: 3,
      skipped: 0,
      metadata: const {},
    );
    final a = point('kml-11-1-C', 8.4, 46.7);
    final b = point('kml-92-1-C', 8.4, 46.7);
    expect(a.canonicalized().id, b.canonicalized().id);
    expect(
      a.geometrySha256,
      isNot(point('kml-11-1-C', 8.41, 46.7).geometrySha256),
    );
    await db.stageObstacles('old', [a, b, point('source-stable', 8.41, 46.7)]);
    await db.publishObstacles(snapshot('old'));
    final first = await db.canonicalObstacleSnapshot(snapshot('old'));
    expect((await db.obstacleSnapshot())!.key, 'old');
    await db.stageObstacles('other', [
      point('source-stable', 8.41, 46.7),
      point('kml-700-8-C', 8.4, 46.7),
      point('kml-2-3-C', 8.4, 46.7),
    ]);
    final second = await db.canonicalObstacleSnapshot(snapshot('other'));
    expect(first.metadata['datasetSha256'], second.metadata['datasetSha256']);
    final features = await db.queryObstacles(
      second.key,
      const ObstacleViewport(8, 46, 9, 47),
      {...ObstacleCategory.values},
      localViewOnly: false,
    );
    expect(features.length, 3);
    expect(features.map((f) => f.id).toSet().length, 3);
    expect(features.any((f) => f.id == 'source-stable'), isTrue);
    await db.publishObstacles(second);
    expect((await db.obstacleSnapshot())!.key, second.key);
  });
  test(
    'focused database query ranks before limiting and finds tall landmarks',
    () async {
      final db = OsintCacheDatabase(NativeDatabase.memory());
      addTearDown(db.close);
      await db.stageObstacles('priority', [
        point('a-distant', 8.4, 46.75),
        point('z-near', 8.4, 46.701),
        point('tower', 8.4, 46.38, height: 130),
      ]);
      const area = ObstacleViewport(8.0, 46.0, 9.0, 47.0);
      final nearest = await db.queryObstacles(
        'priority',
        area,
        {...ObstacleCategory.values},
        limit: 1,
        localViewOnly: false,
        focusLongitude: 8.4,
        focusLatitude: 46.7,
      );
      expect(nearest.single.id, 'z-near');
      final landmarks = await db.queryObstacles(
        'priority',
        area,
        {...ObstacleCategory.values},
        localViewOnly: false,
        landmarksOnly: true,
        focusLongitude: 8.4,
        focusLatitude: 46.7,
      );
      expect(landmarks.single.id, 'tower');
    },
  );
  test(
    'near cable crossing is selected before ID-ordered distant obstacles',
    () {
      const focus = ObstacleFocus(8.4, 46.7, 0, false);
      final cable = ObstacleFeature(
        id: 'zz-cable',
        name: 'line',
        attributes: {'obstacleType': 'TRANSMISSION_LINE'},
        parts: [
          const ObstaclePart('LineString', 'absolute', [
            [8.3, 46.7, 1000],
            [8.5, 46.7, 1000],
          ]),
        ],
      );
      final far = List.generate(2500, (i) => point('a$i', 8.4, 46.75));
      final ranked = focus.rank([...far, cable], {});
      expect(ranked.first.id, cable.id);
      expect(focus.proximity(cable).distance, closeTo(0, 0.001));
    },
  );
  test(
    'direction and large retained landmarks do not depend on input order',
    () {
      const focus = ObstacleFocus(8.4, 46.7, 0, false);
      final north = point('north', 8.4, 46.74),
          south = point('south', 8.4, 46.66),
          tower = point('tower', 8.4, 46.38, height: 130);
      final a = focus
          .rank([south, north, tower], {'tower'})
          .map((f) => f.id)
          .toList();
      final b = focus
          .rank([tower, north, south], {'tower'})
          .map((f) => f.id)
          .toList();
      expect(a, b);
      expect(a, ['tower', 'north', 'south']);
      expect(focus.limit, 1200);
      expect(const ObstacleFocus(8.4, 46.7, 0, true).limit, 2400);
    },
  );
  test('stable admission limits distant swaps but immediately admits a nearby cable', () {
    const focus = ObstacleFocus(8.4, 46.7, 0, false);
    final old = List.generate(1200, (i) => point('old-$i', 8.4, 46.78));
    final retained = old.map((f) => f.id).toSet();
    final better = List.generate(200, (i) => point('new-$i', 8.4, 46.73));
    final chosen = focus.admit([...old, ...better], retained);
    expect(chosen.length, 1200);
    expect(chosen.where((f) => !retained.contains(f.id)).length, 24);
    final cable = ObstacleFeature(
      id: 'near-wire',
      name: 'wire',
      attributes: {'obstacleType': 'TRANSMISSION_LINE'},
      parts: [
        const ObstaclePart('LineString', 'absolute', [
          [8.3, 46.7, 1000],
          [8.5, 46.7, 1000],
        ]),
      ],
    );
    final withCable = focus.admit([...old, ...better, cable], retained);
    expect(withCable.first.id, cable.id);
    expect(withCable.length, 1200);
  });
  test(
    'cooperative flight admission preserves ranking and cancels stale scans',
    () async {
      const focus = ObstacleFocus(8.4, 46.7, 0, false, velocityEast: 50);
      final candidates = List.generate(
        1400,
        (i) => point(
          'candidate-$i',
          8.4 + (i % 40) * .001,
          46.7 + (i ~/ 40) * .001,
        ),
      );
      // Include out-of-range candidates, which must also permit yielding.
      candidates.add(point('outside', 9.4, 47.7));
      final retained = candidates.take(1100).map((f) => f.id).toSet();
      var yields = 0;
      final result = await focus.admitCooperative(
        candidates,
        retained,
        current: () => true,
        sliceBudget: Duration.zero,
        yieldControl: () async {
          yields++;
        },
      );
      expect(
        result!.map((f) => f.id),
        focus.admit(candidates, retained).map((f) => f.id),
      );
      expect(yields, candidates.length);
      var valid = true;
      final cancelled = await focus.admitCooperative(
        candidates,
        retained,
        current: () => valid,
        sliceBudget: Duration.zero,
        yieldControl: () async {
          valid = false;
        },
      );
      expect(cancelled, isNull);
    },
  );

  test('rotation alone does not replace equally distant retained objects', () {
    const focus = ObstacleFocus(8.4, 46.7, 0, false);
    final south = List.generate(1200, (i) => point('south-$i', 8.4, 46.65));
    final north = List.generate(1200, (i) => point('north-$i', 8.4, 46.75));
    final retained = south.map((f) => f.id).toSet();
    expect(
      focus.admit([...north, ...south], retained).map((f) => f.id).toSet(),
      retained,
    );
    const quality = ObstacleFocus(8.4, 46.7, 0, true);
    expect(quality.admit([...north, ...south], retained).length, 2400);
  });
  test(
    'lookahead follows measured velocity and hashes are order independent',
    () {
      const focus = ObstacleFocus(8.4, 46.7, 0, false, velocityEast: 1000);
      expect(focus.predicted.longitude, greaterThan(focus.longitude));
      expect(focus.predicted.latitude, focus.latitude);
      expect(
        ObstacleFocus.populationHash(['a', 'b']),
        ObstacleFocus.populationHash(['b', 'a']),
      );
      expect(
        ObstacleFocus.populationHash(['a']),
        isNot(ObstacleFocus.populationHash(['b'])),
      );
    },
  );
}
