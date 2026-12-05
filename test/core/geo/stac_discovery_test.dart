import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/core/geo/stac_discovery.dart';
import 'package:fpvmanager/core/geo/swiss_geospatial_sources.g.dart';

void main() {
  test('collection scoped STAC v1 query retains filters and root', () {
    final query = StacDiscovery().items(
      SwissGeoSources.forestVhiId,
      bounds: [8, 47, 9, 48],
      datetime: '2026-01-01T00:00:00Z/..',
      limit: 12,
    );
    expect(query.host, 'data.geo.admin.ch');
    expect(query.path, endsWith('/${SwissGeoSources.forestVhiId}/items'));
    expect(query.queryParameters['bbox'], '8.0,47.0,9.0,48.0');
    expect(query.queryParameters['datetime'], '2026-01-01T00:00:00Z/..');
    final next = StacDiscovery.nextPage([
      {
        'rel': 'next',
        'href': query.replace(queryParameters: {'cursor': 'abc'}).toString(),
      },
    ], query)!;
    expect(next.queryParameters['bbox'], query.queryParameters['bbox']);
    expect(next.queryParameters['limit'], '12');
    expect(next.queryParameters['cursor'], 'abc');
  });

  test('foreign, POST and widened continuation links fail closed', () {
    final query = StacDiscovery().items(SwissGeoSources.sentinelId, limit: 16);
    for (final link in [
      {'rel': 'next', 'href': 'https://example.com/items'},
      {'rel': 'next', 'href': '$query', 'method': 'POST'},
      {
        'rel': 'next',
        'href': query.replace(queryParameters: {'limit': '100'}).toString(),
      },
      {'rel': 'next', 'href': '$query', 'headers': <String, String>{}},
    ]) {
      expect(
        () => StacDiscovery.nextPage([link], query),
        throwsFormatException,
      );
    }
    expect(StacDiscovery.nextPage([], query), isNull);
    expect(() => StacDiscovery().collection('../bad'), throwsFormatException);
  });

  test('asset MIME filter respects CRS without granting access', () {
    final asset = {
      'type': 'image/tiff; application=geotiff',
      'proj:epsg': 2056,
    };
    expect(
      StacDiscovery.assetMatches(asset, mediaType: 'image/tiff', epsg: 2056),
      isTrue,
    );
    expect(
      StacDiscovery.assetMatches(asset, mediaType: 'image/tiff', epsg: 4326),
      isFalse,
    );
    expect(StacDiscovery.assetMatches(asset, mediaType: 'image/png'), isFalse);
  });
}
