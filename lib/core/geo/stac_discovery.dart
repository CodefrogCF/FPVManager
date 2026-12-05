import 'swiss_geospatial_sources.g.dart';

/// A collection-scoped, GET-only STAC v1 adapter. Callers retain their own
/// request budgets, consent, asset allowlists and offline cache policies.
class StacDiscovery {
  StacDiscovery({Uri? root}) : root = root ?? Uri.parse(SwissGeoSources.stac) {
    if (this.root.scheme != 'https' ||
        this.root.host.isEmpty ||
        this.root.hasPort ||
        this.root.userInfo.isNotEmpty ||
        this.root.hasQuery ||
        this.root.hasFragment ||
        this.root.path.endsWith('/')) {
      throw const FormatException('Invalid STAC collections endpoint');
    }
  }

  final Uri root;

  Uri collection(String id) {
    if (!RegExp(r'^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,199}$').hasMatch(id) ||
        id.contains('..')) {
      throw const FormatException('Invalid STAC collection ID');
    }
    return root.replace(path: '${root.path}/$id');
  }

  Uri items(
    String id, {
    List<double>? bounds,
    String? datetime,
    int limit = 100,
    String? sortBy,
  }) {
    if (limit < 1 ||
        limit > 100 ||
        (bounds != null &&
            (bounds.length != 4 ||
                bounds.any((n) => !n.isFinite) ||
                bounds[0] < -180 ||
                bounds[2] > 180 ||
                bounds[1] < -90 ||
                bounds[3] > 90 ||
                bounds[0] >= bounds[2] ||
                bounds[1] >= bounds[3]))) {
      throw const FormatException('Invalid STAC query bounds or limit');
    }
    final base = collection(id);
    return base.replace(
      path: '${base.path}/items',
      queryParameters: {
        'limit': '$limit',
        if (bounds != null) 'bbox': bounds.join(','),
        'datetime': ?datetime,
        'sortby': ?sortBy,
      },
    );
  }

  /// Accept only GET continuation links on the initial collection-items path.
  /// The server can add a cursor but must not widen the original query.
  static Uri? nextPage(
    Object? links,
    Uri first, {
    Set<String> cursorKeys = const {'cursor'},
  }) {
    if (links is! List) {
      throw const FormatException('STAC pagination links missing');
    }
    final next = links.where((l) => l is Map && l['rel'] == 'next').toList();
    if (next.isEmpty) return null;
    if (next.length != 1) {
      throw const FormatException('Ambiguous STAC pagination');
    }
    final link = next.single as Map;
    final value = link['href'];
    final uri = value is String ? Uri.tryParse(value) : null;
    if (uri == null ||
        uri.scheme != first.scheme ||
        uri.host != first.host ||
        uri.hasPort ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment ||
        uri.path != first.path ||
        (link['method'] != null && link['method'] != 'GET') ||
        link.containsKey('body') ||
        link.containsKey('headers') ||
        uri.queryParametersAll.values.any((values) => values.length != 1) ||
        !uri.queryParameters.keys.every(
          (key) =>
              first.queryParameters.containsKey(key) ||
              cursorKeys.contains(key),
        )) {
      throw const FormatException('Untrusted STAC pagination');
    }
    // GeoAdmin cursor links may omit the original filter parameters. Carry
    // them forward; reject any explicit change to the initial search.
    final query = Map<String, String>.of(first.queryParameters);
    for (final entry in uri.queryParameters.entries) {
      if (query.containsKey(entry.key) && query[entry.key] != entry.value) {
        throw const FormatException('STAC pagination changed query scope');
      }
      query[entry.key] = entry.value;
    }
    return uri.replace(queryParameters: query);
  }

  /// Asset filtering does not authorize downloading the returned URL.
  static bool assetMatches(
    Object? asset, {
    required String mediaType,
    int? epsg,
  }) {
    if (asset is! Map || asset['type'] is! String) return false;
    final type = (asset['type'] as String)
        .split(';')
        .first
        .trim()
        .toLowerCase();
    return type == mediaType.toLowerCase() &&
        (epsg == null || asset['proj:epsg'] == epsg);
  }
}
