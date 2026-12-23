import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/obstacles/obstacle_models.dart';
import 'package:fpvmanager/features/obstacles/obstacle_payload_cache.dart';
import 'package:fpvmanager/features/obstacles/swiss_obstacle_heights.dart';

ObstacleFeature model({double height = 100, String tag = 'tower'}) =>
    ObstacleFeature(
      id: 'same-id',
      name: 'test',
      attributes: {'obstacleType': 'TOWER', 'man_made': tag},
      parts: [
        ObstaclePart('Point', 'absolute', [
          [8.4, 46.7, height],
        ]),
      ],
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('source geometry owns immutable copies of its inputs', () {
    final coordinates = <List<double>>[
      [8.4, 46.7, 100],
    ];
    final attributes = {'obstacleType': 'TOWER'};
    final source = ObstacleFeature(
      id: 'a',
      name: 'a',
      attributes: attributes,
      parts: [ObstaclePart('Point', 'absolute', coordinates)],
    );
    attributes['obstacleType'] = 'POWER_LINE';
    coordinates.first[2] = 900;
    expect(source.attributes['obstacleType'], 'TOWER');
    expect(source.parts.first.coordinates.first[2], 100);
    expect(
      () => source.parts.first.coordinates.first[2] = 300,
      throwsUnsupportedError,
    );
  });

  test(
    'payload cache matches exact source, role and dataset and height grid',
    () async {
      final heights = await SwissObstacleHeights.load();
      final cache = ObstaclePayloadCache();
      final first = cache.begin('snapshot', heights);
      final old = first.prepare(model(), false);
      expect(old.reused, isFalse);
      first.commit();
      final second = cache.begin('snapshot', heights);
      final same = second.prepare(model(), false);
      expect(same.reused, isTrue);
      expect(same.entry.encoded, old.entry.encoded);
      expect(second.prepare(model(height: 101), false).reused, isFalse);
      expect(second.prepare(model(tag: 'mast'), false).reused, isFalse);
      expect(second.prepare(model(), true).reused, isFalse);
      second.prepare(model(), false);
      second.commit();
      expect(
        cache.begin('next', heights).prepare(model(), false).reused,
        isFalse,
      );
      expect(
        cache
            .begin('snapshot', await SwissObstacleHeights.load())
            .prepare(model(), false)
            .reused,
        isFalse,
      );
    },
  );

  test('a cancelled or superseded pass never repopulates the cache', () async {
    final heights = await SwissObstacleHeights.load();
    final cache = ObstaclePayloadCache();
    final first = cache.begin('snapshot', heights);
    first.prepare(model(), false);
    final second = cache.begin('snapshot', heights);
    second.commit(); // empty current population
    first.commit(); // stale
    expect(
      cache.begin('snapshot', heights).prepare(model(), false).reused,
      isFalse,
    );
    final pending = cache.begin('snapshot', heights);
    pending.prepare(model(), false);
    cache.clear();
    pending.commit();
    expect(
      cache.begin('snapshot', heights).prepare(model(), false).reused,
      isFalse,
    );
  });
}
