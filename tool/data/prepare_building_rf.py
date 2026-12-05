"""Prepare bounded regional RF proxies from qualified WGS84 footprint data.

This is an offline converter, not a building-data downloader. Source coordinates
must already be WGS84 longitude/latitude and absolute WGS84 ellipsoid heights.
Coverage and original provenance are assertions made by the data preparer.
"""
import argparse
import json
import math
from pathlib import Path

from pyproj import Transformer, network

LIMIT = 2 * 1024 * 1024
MATERIALS = {'unknown', 'concrete', 'reinforcedConcrete', 'brick', 'metal', 'glass', 'wood'}


def finite(value, lower, upper):
    return type(value) in (float, int) and math.isfinite(value) and lower <= value <= upper


def checked_box(values):
    if (len(values) != 4 or not all(finite(v, -5000, 5000) for v in values)
            or values[0] >= values[2] or values[1] >= values[3]):
        raise ValueError('Invalid ENU coverage box')
    return list(values)


def contains(box, p):
    return box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]


def cross(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def convex(ring):
    return all(cross(a, ring[(i + 1) % len(ring)], c) > 1e-6
               for i, a in enumerate(ring) for j, c in enumerate(ring)
               if j not in (i, (i + 1) % len(ring)))


def prepare(data, anchor, coverage, source, complete=False, no_data=()):
    if (len(anchor) != 3 or not finite(anchor[0], -180, 180)
            or not finite(anchor[1], -85, 85) or not finite(anchor[2], -10000, 20000)):
        raise ValueError('Invalid WGS84 ellipsoid anchor')
    coverage = checked_box(coverage)
    no_data = [checked_box(b) for b in no_data]
    if len(no_data) > 64 or any(not contains(coverage, b[:2]) or not contains(coverage, b[2:]) for b in no_data):
        raise ValueError('No-data region outside coverage or over limit')
    if any(not isinstance(source.get(k), str) or not source[k].strip() or len(source[k]) > 512
           for k in ('dataset', 'edition', 'attribution', 'license', 'horizontalReference', 'verticalReference')):
        raise ValueError('Explicit source, licence and datum metadata required')
    features = data.get('features')
    if data.get('type') != 'FeatureCollection' or not isinstance(features, list) or len(features) > 4096:
        raise ValueError('Expected a bounded FeatureCollection (maximum 4096 buildings)')
    if data.get('crs') is not None:
        raise ValueError('Transform to WGS84 longitude/latitude before exporting GeoJSON')
    network.set_network_enabled(False)
    transform = Transformer.from_crs(4979, 4978, always_xy=True)
    origin = transform.transform(*anchor, errcheck=True)
    lon, lat = map(math.radians, anchor[:2])
    sl, cl, sp, cp = math.sin(lon), math.cos(lon), math.sin(lat), math.cos(lat)
    axes = ((-sl, cl, 0), (-sp*cl, -sp*sl, cp), (cp*cl, cp*sl, sp))

    def enu(p, height):
        delta = [a - b for a, b in zip(transform.transform(*p, height, errcheck=True), origin)]
        return tuple(sum(a*b for a, b in zip(axis, delta)) for axis in axes)

    buildings, ids, memberships = [], set(), 0
    for feature in features:
        props = feature.get('properties') or {}
        id_ = props.get('id', feature.get('id'))
        base, roof = props.get('baseEllipsoidM'), props.get('roofEllipsoidM')
        material = props.get('material', 'unknown')
        geom = feature.get('geometry') or {}
        coordinates = geom.get('coordinates')
        if (feature.get('type') != 'Feature' or not isinstance(id_, (str, int)) or isinstance(id_, bool)
                or not str(id_).strip() or len(str(id_)) > 512 or str(id_) in ids
                or not finite(base, -10000, 20000) or not finite(roof, -10000, 20000)
                or not 0 < roof-base <= 1000 or material not in MATERIALS
                or geom.get('type') != 'Polygon' or not isinstance(coordinates, list) or len(coordinates) != 1):
            raise ValueError(f'Invalid building {id_!r}: use unique ID, explicit ellipsoid heights and a simple convex footprint')
        ring = coordinates[0]
        if not isinstance(ring, list) or not 4 <= len(ring) <= 9 or ring[0] != ring[-1] or any(
                not isinstance(p, list) or len(p) != 2 or not finite(p[0], -180, 180) or not finite(p[1], -85, 85) for p in ring):
            raise ValueError(f'Invalid footprint {id_!r}')
        bottom = [enu(p, base) for p in ring[:-1]]
        top = [enu(p, roof) for p in ring[:-1]]
        # Flat ENU extrusion from the base footprint. Use the local height
        # envelope; this is an approximation, not the original roof geometry.
        footprint = [[round(p[0], 6), round(p[1], 6)] for p in bottom]
        if not convex(footprint):
            footprint.reverse()
        if not convex(footprint) or not all(contains(coverage, p) for p in footprint):
            raise ValueError(f'Nonconvex, degenerate or out-of-coverage building {id_!r}')
        low, high = min(p[2] for p in bottom), max(p[2] for p in top)
        if not finite(low, -5000, 5000) or not finite(high, -5000, 5000) or not 0 < high-low <= 1000:
            raise ValueError(f'Local height outside region limits for {id_!r}')
        x, y = zip(*footprint)
        cells = (math.floor(max(x)/250)-math.floor(min(x)/250)+1)*(math.floor(max(y)/250)-math.floor(min(y)/250)+1)
        memberships += cells
        if cells > 64 or memberships > 16384:
            raise ValueError('Spatial index membership limit exceeded')
        ids.add(str(id_))
        buildings.append(dict(id=str(id_), footprint=footprint, baseM=low, roofM=high, material=material))
    return dict(schemaVersion=1, frame='WGS84_ENU_METRES', anchor=dict(zip(('longitude','latitude','heightM'), anchor)),
                source=source, coverage=coverage, coverageComplete=bool(complete), noData=no_data, buildings=buildings)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('input', type=Path)
    p.add_argument('output', type=Path)
    p.add_argument('--anchor', nargs=3, type=float, required=True, metavar=('LON','LAT','ELLIPSOID_M'))
    p.add_argument('--coverage', nargs=4, type=float, required=True, metavar=('MIN_E','MIN_N','MAX_E','MAX_N'))
    p.add_argument('--no-data', nargs=4, type=float, action='append', default=[])
    p.add_argument('--confirm-coverage', action='store_true', help='Assert that the input inventories all buildings in the declared region except no-data boxes')
    for key in ('dataset','edition','attribution','license','horizontal-reference','vertical-reference'):
        p.add_argument('--'+key, required=True)
    a = p.parse_args()
    if a.input.resolve() == a.output.resolve():
        p.error('Use a separate output file')
    try:
        if a.input.stat().st_size > 8*1024*1024:
            raise ValueError('Input exceeds 8 MiB')
        source = dict(dataset=a.dataset, edition=a.edition, attribution=a.attribution, license=a.license,
                      horizontalReference=a.horizontal_reference, verticalReference=a.vertical_reference)
        result = prepare(json.loads(a.input.read_text(encoding='utf-8')), a.anchor, a.coverage, source, a.confirm_coverage, a.no_data)
        payload = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
        if len(payload) > LIMIT:
            raise ValueError('Output exceeds 2 MiB')
        a.output.write_bytes(payload)
        print(f'{len(result["buildings"])} building proxies; {len(payload)} bytes; coverage asserted: {result["coverageComplete"]}')
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        p.error(str(error))


if __name__ == '__main__':
    main()
