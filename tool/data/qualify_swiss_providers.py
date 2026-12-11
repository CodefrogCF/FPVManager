#!/usr/bin/env python3
"""Developer evidence pipeline; never promotes a streaming datum automatically."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

REGIONS = {
    'lenzburg': (8.18019, 47.38730), 'birrfeld': (8.230, 47.414),
    'zurich': (8.5417, 47.3769), 'bern': (7.4474, 46.9480),
    'basel': (7.5886, 47.5596), 'geneva': (6.1432, 46.2044),
    'chur': (9.5329, 46.8508), 'gotthard': (8.567, 46.556),
    'saentis': (9.343, 47.249), 'foroglio': (8.55, 46.373),
    'lugano': (8.951, 46.0037), 'zermatt': (7.749, 46.0207),
}
PROVIDERS = {'buildings': 'swissBuildings', 'vegetation': 'swissVegetation',
             'forest': 'swissVegetation', 'structures': 'swissStructures'}
ROOT = Path(__file__).resolve().parents[2]


def read(path):
    path = Path(path)
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('Evidence exceeds size limit')
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(value, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def stats(values):
    if not values:
        return None
    ordered = sorted(abs(v) for v in values)
    return {'count': len(values), 'meanSignedM': sum(values)/len(values),
            'p95AbsoluteM': ordered[math.ceil(.95*len(values))-1], 'maxAbsoluteM': ordered[-1]}


def rows(doc):
    return doc['rows'] if isinstance(doc, dict) else doc


def key(row):
    lon, lat = row['longitude'], row['latitude']
    if not finite(lon) or not finite(lat) or not (-180 <= lon <= 180 and -90 < lat < 90):
        raise ValueError('Invalid coordinate')
    return (round(lon, 8), round(lat, 8))


def indexed(doc):
    result = {}
    for row in rows(doc):
        k = key(row)
        if k in result:
            raise ValueError('Repeated observation coordinate')
        result[k] = row
    return result


def compare(region, provider, controls, before, after, grid, source_version):
    if region not in REGIONS or provider not in PROVIDERS or not source_version.strip():
        raise ValueError('Unknown region/provider or missing reviewed source edition')
    after_experiment = after.get('final', {}).get('experiment') if isinstance(after, dict) and isinstance(after.get('final'), dict) else None
    before_experiment = before.get('final', {}).get('experiment') if isinstance(before, dict) and isinstance(before.get('final'), dict) else None
    if before_experiment and before_experiment.get('corrected', 0):
        raise ValueError('Before observation already transformed')
    if after_experiment and source_version not in after_experiment.get('sourceVersions', []):
        raise ValueError('Corrected stream version mismatch')
    controls = indexed(controls)
    before, after = indexed(before), indexed(after)
    if not 1 <= len(controls) <= 64 or set(before)-set(controls) or set(after)-set(controls):
        raise ValueError('Expected 1–64 controls; unexpected observation coordinates')
    expected_provider = PROVIDERS[provider]
    records, raw_errors, corrected_errors, shift_errors = [], [], [], []
    def identity(value):
        return str(value).strip('{}').upper()
    for pos, c in controls.items():
        a, b = before.get(pos, {}), after.get(pos, {})
        r = {'longitude': c['longitude'], 'latitude': c['latitude'], 'status': 'unqualified'}
        lon, lat = REGIONS[region]
        if abs(pos[0]-lon) > .08 or abs(pos[1]-lat) > .05:
            raise ValueError('Control outside named region')
        for observation in (a, b):
            if observation and observation.get('reference', {}).get('id') != expected_provider:
                raise ValueError('Observation provider mismatch')
        prop, ident = c.get('featureProperty'), c.get('featureId')
        # Unidentified canopy/structures can measure a shift, not certify the datum.
        identified = bool(prop and ident) and all(x.get('status') == 'observed' and
            identity(x.get('properties', {}).get(prop)) == identity(ident) and
            (c.get('egid') is None or str(x.get('properties', {}).get('EGID')) == str(c['egid']))
            for x in (a, b))
        ha, hb, source = a.get('renderedEllipsoidHeightM'), b.get('renderedEllipsoidHeightM'), c.get('sourceEllipsoidHeightM')
        if all(finite(v) for v in (ha, hb)) and all(x.get('status') in ('observed','unverified-observation') for x in (a,b)):
            offset = float(grid.offsets(*pos))
            shift = hb-ha-offset
            r.update(shiftResidualM=shift, expectedShiftM=offset)
            shift_errors.append(shift)
            if identified and finite(source):
                raw, corrected = ha-source, hb-source
                raw_errors.append(raw); corrected_errors.append(corrected)
                r.update(status='identified-reference', rawResidualM=raw, correctedResidualM=corrected)
            else:
                r['status'] = 'shift-only'
        else:
            r['reason'] = 'missing-or-unmatched-observation'
        records.append(r)
    n = len(controls)
    raw, corrected, shift = map(stats, (raw_errors, corrected_errors, shift_errors))
    # Only an evidence candidate: source independence, edition and field review remain human gates.
    candidate = (len(corrected_errors) >= 10 and len(corrected_errors)/n >= .9 and
                 corrected['p95AbsoluteM'] <= .5 and corrected['maxAbsoluteM'] <= 1 and
                 shift['p95AbsoluteM'] <= .10 and shift['maxAbsoluteM'] <= .20 and
                 raw['p95AbsoluteM'] > 30)
    return {'region': region, 'provider': provider, 'reviewedSourceVersion': source_version,
            'requested': n, 'identified': len(corrected_errors), 'raw': raw, 'corrected': corrected,
            'shift': shift, 'rows': records, 'candidate': bool(candidate),
            'qualification': 'requires-independent-review', 'productionApproved': False}


def terrain_reference(e, n, get=None):
    from check_swiss_geospatial_providers import fetch
    from urllib.parse import urlencode
    url = 'https://api3.geo.admin.ch/rest/services/height?' + urlencode(dict(
        easting=f'{e:.6f}', northing=f'{n:.6f}', sr=2056))
    raw = (get or fetch)(url)
    if len(raw) > 65536:
        raise ValueError('Unexpected terrain response size')
    response = json.loads(raw)
    height = float(response['height'])
    if not math.isfinite(height) or not 100 <= height <= 5000:
        raise ValueError('Unexpected Swiss terrain reference height')
    return {'url': url, 'response': response, 'heightM': height,
            'reference': 'ln02-assumed-from-height-service', 'method': 'official-height-service-not-field-survey'}


HEIGHT_PROFILES = {'surface': (0, 30, 120), 'all': (-500, -50, 0, 30, 120), 'legacy': ()}


def grid_controls(profile='all', regions=None, *, get=None, grid=None, forward=None, progress=None):
    from datetime import datetime, timezone
    from swiss_precision_reference import precision
    from vertical_reference import HeightGrid, GRID_SHA
    from pyproj import Transformer
    grid = grid or HeightGrid()
    forward = forward or Transformer.from_crs(4326, 2056, always_xy=True)
    names = list(regions or REGIONS)
    if not names or len(set(names)) != len(names) or any(n not in REGIONS for n in names):
        raise ValueError('Invalid qualification region selection')
    offsets = HEIGHT_PROFILES[profile]
    result, failures, terrain_controls = [], [], []
    for name in names:
        if progress: progress(name)
        lon, lat = REGIONS[name]
        for dx, dy in ((0, 0), (.008, .004), (-.008, -.004)):
            x, y = forward.transform(lon+dx, lat+dy)
            try:
                terrain = None if profile == 'legacy' else terrain_reference(x, y, get=get)
            except (OSError, ValueError, KeyError, TypeError) as exc:
                failures.append({'region': name, 'sourceXY': [x,y], 'stage': 'terrain', 'error': str(exc)})
                continue
            heights = [(None, 500)] if terrain is None else [(delta, terrain['heightM']+delta) for delta in offsets]
            for delta, height in heights:
                try:
                    options = {} if get is None else {'get':get}
                    control = precision([x,y,height], **options)
                    gx, gy, gh = control['wgs84']
                    predicted = float(grid.transform(gx,gy,height,'ln02','wgs84Ellipsoid'))
                    result.append({'region':name, 'reference':control, 'terrain':terrain,
                        'heightAboveTerrainM':delta, 'surfaceHeightM':predicted, 'residualM':predicted-gh})
                    if delta == 0:
                        terrain_controls.append({'region':name, 'longitude':gx, 'latitude':gy,
                            'sourceLn02HeightM':height, 'sourceEllipsoidHeightM':gh, 'reference':control, 'terrain':terrain})
                except (OSError, ValueError, KeyError, TypeError) as exc:
                    failures.append({'region':name, 'source':[x,y,height], 'stage':'precision', 'error':str(exc)})
    surface_rows = [r for r in result if r['heightAboveTerrainM'] is not None and r['heightAboveTerrainM'] >= 0]
    subsurface = [r for r in result if r['heightAboveTerrainM'] is not None and r['heightAboveTerrainM'] < 0]
    summary = stats([r['residualM'] for r in result])
    surface_stats = stats([r['residualM'] for r in surface_rows])
    expected = 3*len(names)*(len(offsets) or 1)
    complete = len(result)==expected and not failures
    regional = {name:stats([r['residualM'] for r in surface_rows if r['region']==name]) for name in names}
    candidate = (complete and set(names)==set(REGIONS) and surface_stats is not None and
        len(surface_rows)==108 and surface_stats['p95AbsoluteM']<=.10 and surface_stats['maxAbsoluteM']<=.20)
    return {'method':'official-reframe-not-field-survey', 'profile':profile,
        'generatedUtc':datetime.now(timezone.utc).isoformat(), 'gridSha256':GRID_SHA,
        'regions':names, 'expected':expected, 'complete':complete, 'rows':result, 'failures':failures,
        'statistics':summary, 'surfaceStatistics':surface_stats,
        'subsurfaceStatistics':stats([r['residualM'] for r in subsurface]),
        'surfaceByRegion':regional, 'terrainControls':terrain_controls,
        'candidate':bool(candidate), 'productionApproved':False}


# Separate discovery plans so a missing LiDAR format does not block buildings.
EXTENDED_DATASETS = {
    'terrain': ('terrainRaster', r'.*_2_2056_5728\.tif'),
    'lidar': ('surfaceLidar', r'(?i).*(?:\.las|\.laz|\.zip)'),
    'structures': ('tlmDownload', r'(?i).*\.gdb\.zip'),
}


def discovery_plans(directory, extended=False, building_year=None):
    plans = {}
    for name, (lon,lat) in REGIONS.items():
        specs = {'buildings': {'key':'buildingDownload3', 'assetPattern':r'.*_2056_5728\.gdb\.zip'}}
        if building_year:
            specs['buildings']['itemPattern'] = rf'swissbuildings3d_3_0_{building_year}(?:_.*)?'
        if extended:
            specs.update({kind:{'key':key,'assetPattern':pattern} for kind,(key,pattern) in EXTENDED_DATASETS.items()})
        for kind,spec in specs.items():
            suffix = '' if kind=='buildings' else '-'+kind
            path=Path(directory)/f'{name}{suffix}-discovery.json'
            plans[path]={'id':name+'-qualification'+suffix,'name':name+' qualification '+kind,
                         'area':{'centerRadius':[lon,lat,200]},'datasets':[spec]}
    for path in plans:
        if path.exists():
            raise ValueError(f'Plan already exists: {path}; choose another directory')
    for path,doc in plans.items():
        write(path,doc)
    return len(plans)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='command', required=True)
    sub.add_parser('regions')
    plan = sub.add_parser('plan'); plan.add_argument('--directory', required=True)
    plan.add_argument('--extended', action='store_true')
    plan.add_argument('--building-year', type=int, choices=range(2010,2101), metavar='YEAR')
    g = sub.add_parser('grid'); g.add_argument('--output', required=True)
    g.add_argument('--profile', choices=HEIGHT_PROFILES, default='all')
    g.add_argument('--region', choices=REGIONS, action='append', help='Subset for debugging; never a national candidate')
    g.add_argument('--terrain-controls', help='Separate browser-compatible terrain control array')
    c = sub.add_parser('compare')
    c.add_argument('--region', choices=REGIONS, required=True); c.add_argument('--provider', choices=PROVIDERS, required=True)
    for name in ('controls', 'before', 'after', 'source-version', 'output'):
        c.add_argument('--'+name, required=True)
    args = p.parse_args()
    if args.command == 'regions':
        print(json.dumps(REGIONS, indent=2)); return
    if args.command == 'plan':
        count = discovery_plans(args.directory,args.extended,args.building_year)
        print(f'Wrote {count} metadata discovery plans; review source edition, rights, CRS and AOI before acquisition.')
        return
    if args.command == 'grid':
        report = grid_controls(args.profile, args.region, progress=lambda name:print(f'Qualifying {name} ({args.profile})',file=sys.stderr,flush=True))
        if args.terrain_controls:
            write(args.terrain_controls, report['terrainControls'])
    else:
        from vertical_reference import HeightGrid
        inputs = {name: Path(getattr(args, name)) for name in ('controls','before','after')}
        documents = {k: read(v) for k,v in inputs.items()}
        # Existing reviewed building-control generator produces streamControls.
        if isinstance(documents['controls'], dict) and 'streamControls' in documents['controls']:
            documents['controls'] = documents['controls']['streamControls']
        report = compare(args.region, args.provider, **documents, grid=HeightGrid(), source_version=args.source_version)
        report['inputSha256'] = {k: hashlib.sha256(v.read_bytes()).hexdigest() for k,v in inputs.items()}
        from vertical_reference import GRID_SHA
        report['gridSha256'] = GRID_SHA
        snapshots = {k:documents[k].get('final',{}).get('experiment') if isinstance(documents[k],dict) and isinstance(documents[k].get('final'),dict) else None for k in ('before','after')}
        report['streamEvidence'] = snapshots
        # A version string supplied on the command line is not an observed source edition.
        actual = snapshots['after'] or {}
        report['editionBoundCandidate'] = bool(report['candidate'] and actual.get('sourceVersions') == [args.source_version]
            and actual.get('corrected',0)>0 and actual.get('scope')=='swiss-grid-experiment'
            and not actual.get('unsupported',0) and not actual.get('skipped',0))
    write(args.output, report)
    print(json.dumps({k:v for k,v in report.items() if k not in ('rows','terrainControls')}, indent=2))


if __name__ == '__main__':
    main()
