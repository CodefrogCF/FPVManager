import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:drift/native.dart';
import 'package:fpvmanager/core/osint/osint_cache_database.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:fpvmanager/features/mobility/road_routing.dart';
import 'package:fpvmanager/features/mobility/drought/drought_metadata.dart';
import 'package:fpvmanager/features/mobility/drought/drought_metadata_service.dart';

class FakeMetadataCache implements DroughtMetadataCache {
  DroughtVhiMetadata? stored;
  @override
  Future<DroughtVhiMetadata?> read() async => stored?.asCached();
  @override
  Future<void> write(DroughtVhiMetadata metadata) async {
    stored = metadata;
  }
}

const collection = '{"id":"ch.swisstopo.swisseo_vhi_v200"}';
const items =
    '{"features":[{"collection":"ch.swisstopo.swisseo_vhi_v200",'
    '"properties":{"datetime":"2026-11-01T00:00:00Z"},"assets":{'
    '"swisseo_vhi_v200_mosaic_2026-11-01t000000_forest-10m.tif":{"type":"image/tiff"},'
    '"swisseo_vhi_v200_mosaic_2026-11-01t000000_vegetation-10m.tif":{"type":"image/tiff"}}}]}';

void main() {
  final now = DateTime.utc(2026, 11, 3, 12);
  test(
    'metadata refresh is bounded, coalesced and persists source timestamps',
    () async {
      var requests = 0;
      final cache = FakeMetadataCache();
      final httpClient = MockClient((req) async {
        requests++;
        return http.Response(
          req.url.path.endsWith('/items') ? items : collection,
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final transport = MobilityHttp(client: httpClient);
      final service = DroughtMetadataService(
        cache: cache,
        transport: transport,
        budget: DroughtRequestBudget(clock: () => now),
        clock: () => now,
      );
      final first = service.check();
      final second = service.check();
      expect(identical(first, second), true);
      final parsed = await first;
      expect(parsed.observedUtc, DateTime.utc(2026, 11, 1));
      expect(requests, 2);
      final reused = await service.check();
      expect(reused.fromCache, true);
      expect(requests, 2);
      await service.dispose();
      transport.dispose();
    },
  );

  test(
    'failed refresh preserves dated cache and never shows fresh status',
    () async {
      final cache = FakeMetadataCache()
        ..stored = DroughtVhiMetadata(
          collection: swissEoVhiCollection,
          fetchedUtc: now.subtract(const Duration(days: 2)),
          observedUtc: now.subtract(const Duration(days: 5)),
        );
      final transport = MobilityHttp(
        client: MockClient((_) async => http.Response('unavailable', 503)),
      );
      final service = DroughtMetadataService(
        cache: cache,
        transport: transport,
        clock: () => now,
      );
      final data = await service.check(refresh: true);
      expect(data.refreshFailed, true);
      expect(data.fromCache, true);
      expect(data.observedUtc, cache.stored!.observedUtc);
      await service.dispose();
      transport.dispose();
    },
  );

  test('failed refresh without cache propagates failure', () async {
    final transport = MobilityHttp(
      client: MockClient((_) async => http.Response('unavailable', 503)),
    );
    final service = DroughtMetadataService(
      cache: FakeMetadataCache(),
      transport: transport,
      clock: () => now,
    );
    await expectLater(service.check(), throwsFormatException);
    await service.dispose();
    transport.dispose();
  });

  test(
    'rejects oversized metadata and does not replace the cached observation',
    () async {
      final cache = FakeMetadataCache()
        ..stored = DroughtVhiMetadata(
          collection: swissEoVhiCollection,
          fetchedUtc: now.subtract(const Duration(days: 2)),
          observedUtc: now.subtract(const Duration(days: 3)),
        );
      final transport = MobilityHttp(
        client: MockClient(
          (request) async =>
              http.Response(utf8.decode(utf8.encode('x' * 100001)), 200),
        ),
      );
      final service = DroughtMetadataService(
        cache: cache,
        transport: transport,
        clock: () => now,
      );
      final data = await service.check(refresh: true);
      expect(data.refreshFailed, true);
      expect(cache.stored!.observedUtc, now.subtract(const Duration(days: 3)));
      await service.dispose();
      transport.dispose();
    },
  );
  test(
    'vegetation request and cache-only read never use forest metadata',
    () async {
      var requests = 0;
      final cache = FakeMetadataCache()
        ..stored = DroughtVhiMetadata(
          collection: swissEoVhiCollection,
          fetchedUtc: now,
        );
      final transport = MobilityHttp(
        client: MockClient((req) async {
          requests++;
          expect(req.url.path, isNot(contains(swissEoVegetationVhiCollection)));
          expect(req.url.path, contains('/$swissEoVhiCollection'));
          if (req.url.path.endsWith('/items')) {
            expect(req.url.queryParameters['datetime'], isNotNull);
          }
          final body = req.url.path.endsWith('/items') ? items : collection;
          return http.Response(body, 200);
        }),
      );
      final service = DroughtMetadataService(
        collection: swissEoVegetationVhiCollection,
        cache: cache,
        transport: transport,
        clock: () => now,
      );
      addTearDown(service.dispose);
      addTearDown(transport.dispose);
      expect(await service.offline(), isNull);
      expect(requests, 0);
      expect(
        (await service.check()).collection,
        swissEoVegetationVhiCollection,
      );
      expect(requests, 2);
      expect(
        (await service.offline())!.collection,
        swissEoVegetationVhiCollection,
      );
      expect(requests, 2);
    },
  );

  test(
    'SQLite migration isolates v100 and both v200 cache namespaces',
    () async {
      final db = OsintCacheDatabase(NativeDatabase.memory());
      addTearDown(db.close);
      final current = DateTime.now().toUtc();
      final forest = SqliteDroughtMetadataCache(database: db);
      final vegetation = SqliteDroughtMetadataCache(
        database: db,
        collection: swissEoVegetationVhiCollection,
      );
      final legacy = DroughtVhiMetadata(
        collection: 'ch.swisstopo.swisseo_vhi_v100',
        fetchedUtc: current,
      ).encode();
      await db.writeSnapshot(
        'drought-swiss-eo-vhi-metadata-v1',
        legacy,
        sha256.convert(utf8.encode(legacy)).toString(),
        current.add(const Duration(days: 30)),
      );
      expect(await forest.read(), isNull);
      expect(await vegetation.read(), isNull);
      final forestData = DroughtVhiMetadata(
        collection: swissEoVhiCollection,
        fetchedUtc: current,
      );
      final previous = forestData.encode().replaceAll(
        '"metadataVersion":3,',
        '',
      );
      await db.writeSnapshot(
        'drought-vhi-metadata-v2-$swissEoVhiCollection',
        previous,
        sha256.convert(utf8.encode(previous)).toString(),
        current.add(const Duration(days: 30)),
      );
      expect(await forest.read(), isNull);
      await forest.write(forestData);
      expect((await forest.read())!.collection, swissEoVhiCollection);
      expect(await vegetation.read(), isNull);
      await expectLater(vegetation.write(forestData), throwsFormatException);
      await vegetation.write(
        DroughtVhiMetadata(
          collection: swissEoVegetationVhiCollection,
          fetchedUtc: current,
        ),
      );
      expect(
        (await vegetation.read())!.collection,
        swissEoVegetationVhiCollection,
      );
      expect((await forest.read())!.collection, swissEoVhiCollection);
    },
  );
}
