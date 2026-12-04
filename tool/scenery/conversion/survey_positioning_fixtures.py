#!/usr/bin/env python3
"""Independent PROJ topocentric positioning references (synthetic, not surveyed).

Run with the scenery conversion dependencies installed. No network required.
"""
import json
from pathlib import Path
from pyproj import Transformer, __version__ as pyproj_version, proj_version_str
from pyproj.enums import TransformDirection


def generate():
    ecef_to_geo = Transformer.from_crs('EPSG:4978', 'EPSG:4979', always_xy=True)
    cases = []
    for lon, lat, height in [(8.2, 47.4, 450), (9, 47.85, 3500),
                             (179.9998, 65, 1200), (-45, -80, 400), (0, 0, 0)]:
        frame = Transformer.from_pipeline(
            f'+proj=topocentric +ellps=WGS84 +lon_0={lon} +lat_0={lat} +h_0={height}')
        points = []
        for enu in [(0, 0, 0), (2, 3, 4), (12, 3, 4), (2, 23, 4),
                    (2, 3, 10), (900, -200, 30), (-30, 100, -4)]:
            ecef = frame.transform(*enu, direction=TransformDirection.INVERSE)
            geographic = ecef_to_geo.transform(*ecef)
            points.append({'enu': enu, 'glb': [enu[1], enu[2], enu[0]],
                           'ecef': ecef, 'geographic': geographic})
        bounds = [-30, -200, -4, 900, 100, 30]
        corners = [frame.transform(*(bounds[j + (3 if mask & (1 << j) else 0)]
                                     for j in range(3)), direction=TransformDirection.INVERSE)
                   for mask in range(8)]
        rays = [[ecef_to_geo.transform(*frame.transform(*p, direction=TransformDirection.INVERSE))
                 for p in ray] for ray in [[(-10, -5, 2), (10, -5, 2)],
                                            [(-10, 0, 2), (10, 0, 2)]]]
        cases.append({'rays': rays, 'anchor': {'longitude': lon, 'latitude': lat, 'heightM': height,
                                 'reference': 'WGS84_ELLIPSOID'},
                      'points': points, 'localBounds': bounds,
                      'minimum': [min(p[j] for p in corners) for j in range(3)],
                      'maximum': [max(p[j] for p in corners) for j in range(3)]})
    return {'schemaVersion': 1, 'source': 'Synthetic independent PROJ topocentric inverse',
            'pyproj': pyproj_version, 'proj': proj_version_str, 'cases': cases}


if __name__ == '__main__':
    target = Path(__file__).resolve().parents[3] / 'test/fixtures/scenery/survey_positioning_reference.json'
    target.write_text(json.dumps(generate(), indent=2) + '\n', encoding='utf-8')
