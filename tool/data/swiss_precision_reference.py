#!/usr/bin/env python3
"""Explicit Swiss LV95/LN02 survey point transformation, never a rendering fallback.

Online precision uses the official REFRAME full height model; offline precision
replays only exact previously recorded points, not an interpolated correction.
"""
import argparse
from datetime import datetime, timezone
import json
import hashlib
import math
from pathlib import Path
from urllib.parse import urlencode

from check_swiss_geospatial_providers import fetch

ROOT = 'https://geodesy.geo.admin.ch/reframe/'
METHOD = 'official-reframe-ln02-bessel-wgs84-v1'
ENDPOINTS = ('ln02tobessel', 'lv95towgs84')


def source_point(values):
    if not isinstance(values, (tuple, list)) or len(values) != 3 or any(
            not isinstance(v, (float, int)) or isinstance(v, bool) or not math.isfinite(v) for v in values):
        raise ValueError('Expected finite LV95 easting, northing, LN02 metres')
    e, n, h = map(float, values)
    if not (2400000 <= e <= 2900000 and 1000000 <= n <= 1400000 and -1000 <= h <= 10000):
        raise ValueError('Outside supported Swiss LV95/LN02 point range')
    return [e, n, h]


def request_url(endpoint, xyz):
    return ROOT + endpoint + '?' + urlencode(dict(easting=f'{xyz[0]:.6f}',
        northing=f'{xyz[1]:.6f}', altitude=f'{xyz[2]:.6f}', format='json'))


def response_point(response, endpoint, xyz):
    try:
        result = [float(response[k]) for k in ('easting', 'northing', 'altitude')]
    except (TypeError, KeyError, ValueError) as exc:
        raise ValueError('Invalid REFRAME response') from exc
    if not all(math.isfinite(v) for v in result):
        raise ValueError('Nonfinite REFRAME response')
    if endpoint == ENDPOINTS[0]:
        if math.hypot(result[0]-xyz[0], result[1]-xyz[1]) > .01:
            raise ValueError('REFRAME height operation changed horizontal coordinates')
        if abs(result[2]-xyz[2]) > 20:
            raise ValueError('Unexpected REFRAME Bessel conversion')
    elif not (5 < result[0] < 12 and 45 < result[1] < 49 and abs(result[2]-xyz[2]) < 100):
        raise ValueError('Unexpected REFRAME WGS84 conversion')
    return result


def precision(source, *, get=fetch, recorded=None):
    """Use the actual input height for every call. No surface-grid fallback."""
    xyz = original = source_point(source)
    evidence = []
    if recorded is not None:
        if source_point(recorded['source']) != original or len(recorded['evidence']) != 2:
            raise ValueError('Precision evidence must match the exact source point')
    for i, endpoint in enumerate(ENDPOINTS):
        url = request_url(endpoint, xyz)
        if recorded is None:
            raw = get(url)
            if len(raw) > 65536:
                raise ValueError('Oversized REFRAME response')
            response = json.loads(raw)
        else:
            row = recorded['evidence'][i]
            if row['url'] != url:
                raise ValueError('Precision evidence request mismatch')
            response = row['response']
        xyz = response_point(response, endpoint, xyz)
        evidence.append({'url': url, 'response': response})
    if recorded is not None and recorded['wgs84'] != xyz:
        raise ValueError('Precision evidence result mismatch')
    return {'source': original, 'wgs84': xyz, 'evidence': evidence,
            'method': METHOD, 'mode': 'precision', 'sourceCrs': 'EPSG:2056+5728',
            'targetReference': 'WGS84_ELLIPSOID', 'replayed': recorded is not None,
            'observedUtc': recorded.get('observedUtc') if recorded is not None else datetime.now(timezone.utc).isoformat(),
            'anchor': {'longitude': xyz[0], 'latitude': xyz[1], 'heightM': xyz[2], 'reference': 'WGS84_ELLIPSOID'}}


BUNDLE_LIMIT = 256
BUNDLE_BYTES = 4 * 1024 * 1024


def _bundle_digest(points):
    payload = json.dumps(points, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')
    return hashlib.sha256(payload).hexdigest()


def make_evidence_bundle(records):
    """Offline exact-point library, not an interpolation grid or signed survey."""
    if not isinstance(records, list) or not 1 <= len(records) <= BUNDLE_LIMIT:
        raise ValueError('Expected 1–256 precision evidence records')
    points = {}
    for record in records:
        result = precision(record['source'], recorded=record)
        key = tuple(result['source'])
        if key in points:
            raise ValueError('Duplicate exact source point')
        points[key] = {k: result[k] for k in ('source', 'wgs84', 'evidence', 'observedUtc')}
    ordered = [points[key] for key in sorted(points)]
    return {'schema': 'fpv-precision-exact-points-v1', 'method': METHOD,
            'points': ordered, 'sha256': _bundle_digest(ordered)}


def replay_bundle(source, bundle):
    """Fail closed on unknown point, tampered digest, duplicate or invalid evidence."""
    key = source_point(source)
    if bundle.get('schema') != 'fpv-precision-exact-points-v1' or bundle.get('method') != METHOD:
        raise ValueError('Unsupported exact precision evidence bundle')
    validated = make_evidence_bundle(bundle['points'])
    if validated['points'] != bundle['points'] or validated['sha256'] != bundle.get('sha256'):
        raise ValueError('Precision bundle integrity mismatch')
    for point in validated['points']:
        if point['source'] == key:
            return {**precision(key, recorded=point), 'bundleSha256': validated['sha256']}
    raise ValueError('No exact source point in precision bundle; no interpolation')


def surface(source, grid=None):
    """Approximate geländenahe conversion; deliberately not precision."""
    from pyproj import Transformer
    from vertical_reference import HeightGrid, GRID_SHA
    e,n,h = source_point(source)
    lon,lat = Transformer.from_crs(2056,4326,always_xy=True).transform(e,n)
    z = float((grid or HeightGrid()).transform(lon,lat,h,'ln02','wgs84Ellipsoid'))
    return {'source':[e,n,h], 'wgs84':[lon,lat,z], 'mode':'surface',
            'method':'combined-chgeo2004-htrans-grid', 'gridSha256':GRID_SHA,
            'sourceCrs':'EPSG:2056+5728', 'targetReference':'WGS84_ELLIPSOID',
            'qualification':'surface-approximation-not-survey-certified',
            'anchor':{'longitude':lon,'latitude':lat,'heightM':z,'reference':'WGS84_ELLIPSOID'}}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--mode', choices=('surface','precision'), required=True)
    p.add_argument('--source', type=float, nargs=3, metavar=('E','N','H'))
    p.add_argument('--online', action='store_true', help='Explicitly allow coordinates to be sent to REFRAME')
    p.add_argument('--evidence', type=Path, help='Replay one exact point from a previous precision JSON result')
    p.add_argument('--evidence-bundle', type=Path, help='Replay one exact point from an offline evidence bundle')
    p.add_argument('--bundle-from', type=Path, nargs='+', help='Build a validated offline bundle from individual evidence JSON files')
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args()
    if args.bundle_from:
        if args.mode != 'precision' or args.source or args.online or args.evidence or args.evidence_bundle:
            p.error('Bundle creation is offline precision only; omit source and replay options')
        if len(args.bundle_from) > BUNDLE_LIMIT or any(not 0 < f.stat().st_size <= 65536 for f in args.bundle_from):
            p.error('Too many or oversized individual evidence files')
        result = make_evidence_bundle([json.loads(f.read_text(encoding='utf-8-sig')) for f in args.bundle_from])
    elif args.mode == 'precision':
        if args.source is None or sum(map(bool, (args.online, args.evidence, args.evidence_bundle))) != 1:
            p.error('Precision requires source and exactly one of --online, --evidence or --evidence-bundle; no surface fallback')
        if args.evidence_bundle:
            if not 0 < args.evidence_bundle.stat().st_size <= BUNDLE_BYTES:
                p.error('Evidence bundle too large')
            result = replay_bundle(args.source, json.loads(args.evidence_bundle.read_text(encoding='utf-8-sig')))
        else:
            recorded = None
            if args.evidence:
                if args.evidence.stat().st_size > 65536:
                    p.error('Evidence too large')
                recorded = json.loads(args.evidence.read_text(encoding='utf-8-sig'))
            result = precision(args.source, recorded=recorded)
    else:
        if args.source is None or args.online or args.evidence or args.evidence_bundle:
            p.error('Surface mode requires a source point, is offline and does not consume REFRAME evidence')
        result = surface(args.source)
    if args.bundle_from and len(json.dumps(result, indent=2, allow_nan=False).encode('utf-8')) + 1 > BUNDLE_BYTES:
        p.error('Resulting bundle exceeds the offline byte limit')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, indent=2, allow_nan=False)
        stream.write('\n')
    print(json.dumps({'points': len(result['points']), 'sha256': result['sha256']} if args.bundle_from else result['anchor'], indent=2))


if __name__ == '__main__':
    main()
