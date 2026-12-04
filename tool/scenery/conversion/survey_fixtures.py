#!/usr/bin/env python3
"""Create synthetic survey interchange fixtures using existing conversion tools.

These are not ScanManager exports or real-world accuracy evidence. Run with
scenery conversion requirements installed; output directory must already exist.
"""
import argparse
import json
from pathlib import Path
import tempfile
import zipfile

import numpy as np
import rasterio
from rasterio.transform import from_origin

import convert


def write_survey(source, output, *, coverage, no_data, replacements, resources):
    with zipfile.ZipFile(source) as archive:
        entries = {name: archive.read(name) for name in archive.namelist()}
    root = json.loads(entries['manifest.json'])
    root['version'] = 2
    scenery = root['scenery']
    scenery['minimumAppVersion'] = '0.21.1'
    scenery['extensions'] = {**scenery.get('extensions', {}), 'survey': {
        'version': 1,
        'producer': {'application': 'FPVManager synthetic fixture generator',
                     'version': '1.0.0', 'reconstructionId': scenery['id'],
                     'method': 'synthetic'},
        'sourceReference': {'horizontalCrs': 'EPSG:25832',
                            'verticalDatum': 'WGS84 ellipsoidal',
                            'transformation': 'Offline pyproj to WGS84 ECEF then ENU'},
        'anchor': scenery['anchor'].copy(), 'localFrame': 'ENU_METRES',
        'accuracy': {'method': 'unverified'},
        'coverage': coverage, 'noData': no_data,
        'replacementRegions': replacements, 'resources': resources,
    }}
    entries['manifest.json'] = convert.json_bytes(root)
    with zipfile.ZipFile(output, 'x', compression=zipfile.ZIP_STORED,
                         allowZip64=False) as archive:
        for name, data in entries.items():
            info = zipfile.ZipInfo(name)
            info.create_system = 0
            archive.writestr(info, data)


def generate(output):
    example = Path(__file__).parent / 'examples'
    recipe = json.loads((example / 'open_wall.json').read_text())
    frame = convert.Frame(recipe['anchor'])
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        wall = base / 'wall.fpvscenery'
        m = convert.convert(recipe, example, wall)
        coverage = m['scenery']['replacement']['buildings']['regions']
        write_survey(wall, output / 'survey_open_wall.fpvscenery',
                     coverage=coverage, no_data=[],
                     replacements={'terrain': [], 'buildings': coverage, 'imagery': []},
                     resources={})
        # 5x5 synthetic DEM and RGB: canonical textured mesh, lower LOD and
        # independently generated FPC from the existing conversion pipeline.
        profile = dict(driver='GTiff', width=5, height=5, count=1,
                       dtype='float32', crs='EPSG:25832',
                       transform=from_origin(500000, 5300005, 1, 1), nodata=-9999)
        with rasterio.open(base / 'dem.tif', 'w', **profile) as ds:
            ds.write(np.full((5, 5), 100, dtype='float32'), 1)
        with rasterio.open(base / 'rgb.tif', 'w', **dict(profile, count=3,
                           dtype='uint8', nodata=None)) as ds:
            ds.write(np.full((3, 5, 5), 150, dtype='uint8'))
        spec = dict(recipe['visual'][0], type='dem', path='dem.tif',
                    orthophoto='rgb.tif', orthophotoSource=dict(author='Tests',
                    license='CC0-1.0', attribution='Synthetic RGB',
                    redistributionAllowed=True))
        terrain = dict(recipe, id='survey-synthetic-terrain',
                       name='Synthetic survey terrain', description='Synthetic test data only.',
                       visual=[spec], collision=[[dict(spec, orthophoto=None)]],
                       lods={'low': [dict(spec, stride=2, textureMaxSize=3)]})
        terrain.pop('replacementEnu', None)
        ground = base / 'ground.fpvscenery'
        convert.convert(terrain, base, ground)
        def polygon(points):
            return frame.to_geographic(np.array([[x, y, 0] for x, y in points]))[:, :2].tolist()
        coverage = [polygon([(1, 1), (4, 1), (4, 4), (1, 4)])]
        no_data = [polygon([(6, 1), (8, 1), (8, 3), (6, 3)])]
        write_survey(ground, output / 'survey_textured_terrain.fpvscenery',
                     coverage=coverage, no_data=no_data,
                     replacements={'terrain': coverage, 'buildings': [], 'imagery': coverage},
                     resources={'terrainVisual': 'visual', 'terrainCollision': 'collision-0',
                                'orthophotoVisual': 'visual'})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    generate(parser.parse_args().output)
