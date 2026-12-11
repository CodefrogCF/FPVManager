"""Regression against recorded Swiss qualification evidence, no network."""
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import sys
import unittest
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / 'test/fixtures/vertical_reference'
sys.path.insert(0, str(ROOT / 'tool/data'))
import qualify_swiss_providers as qualification
from swiss_precision_reference import precision
from vertical_reference import GRID_SHA, HeightGrid


def read(relative):
    return json.loads((FIXTURES / relative).read_text(encoding='utf-8-sig'))


class SwissQualificationEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.grid = HeightGrid()

    def no_network(self, _):
        self.fail('Qualification regression must not access the network')

    def test_original_bytes_and_grid_binding(self):
        manifest = read('manifest.json')
        self.assertEqual(manifest['schemaVersion'], 1)
        self.assertFalse(manifest['productionApproved'])
        self.assertEqual(manifest['gridPath'], 'assets/geo/chgeo2004_ln02.bin')
        self.assertEqual(manifest['gridSha256'], GRID_SHA)
        self.assertEqual(hashlib.sha256((ROOT / manifest['gridPath']).read_bytes()).hexdigest(), GRID_SHA)
        self.assertEqual(set(manifest['files']), {
            'swiss/grid-surface.json', 'swiss/grid-height-profile.json',
            'swiss/terrain-controls.json', 'swiss/precision-point.json',
            'swiss/precision-point-replay.json', 'providers/swiss-streamed-20261211.json',
        })
        for name, digest in manifest['files'].items():
            with self.subTest(file=name):
                self.assertEqual(hashlib.sha256((FIXTURES / name).read_bytes()).hexdigest(), digest)

    def check_stats(self, actual, expected):
        if expected is None:
            self.assertIsNone(actual)
            return
        self.assertEqual(actual['count'], expected['count'])
        for key in ('meanSignedM', 'p95AbsoluteM', 'maxAbsoluteM'):
            self.assertAlmostEqual(actual[key], expected[key], delta=1e-8)

    def check_profile(self, name, profile):
        doc = read(name)
        self.assertEqual(doc['method'], 'official-reframe-not-field-survey')
        self.assertEqual(doc['profile'], profile)
        self.assertEqual(doc['gridSha256'], GRID_SHA)
        self.assertEqual(set(doc['regions']), set(qualification.REGIONS))
        self.assertEqual(len(doc['regions']), 12)
        self.assertTrue(doc['complete'])
        self.assertTrue(doc['candidate'])
        self.assertFalse(doc['productionApproved'])
        self.assertEqual(doc['failures'], [])
        offsets = qualification.HEIGHT_PROFILES[profile]
        self.assertEqual(len(doc['rows']), doc['expected'])
        self.assertEqual(doc['expected'], 36 * len(offsets))
        stations = defaultdict(set)
        surface = defaultdict(list)
        all_errors, underground = [], []
        terrain_controls = []
        for row in doc['rows']:
            ref, terrain = row['reference'], row['terrain']
            e, n, h = ref['source']
            delta, region = row['heightAboveTerrainM'], row['region']
            self.assertIn(region, qualification.REGIONS)
            self.assertIn(delta, offsets)
            self.assertNotIn(delta, stations[(region, e, n)])
            stations[(region, e, n)].add(delta)
            expected_url = 'https://api3.geo.admin.ch/rest/services/height?' + urlencode(
                dict(easting=f'{e:.6f}', northing=f'{n:.6f}', sr=2056))
            self.assertEqual(terrain['url'], expected_url)
            self.assertEqual(terrain['heightM'], float(terrain['response']['height']))
            self.assertAlmostEqual(h, terrain['heightM'] + delta, delta=1e-8)
            replay = precision(ref['source'], recorded=ref, get=self.no_network)
            self.assertEqual(replay['anchor'], ref['anchor'])
            lon, lat, z = replay['wgs84']
            center_lon, center_lat = qualification.REGIONS[region]
            self.assertLess(abs(lon - center_lon), .01)
            self.assertLess(abs(lat - center_lat), .01)
            predicted = float(self.grid.transform(lon, lat, h, 'ln02', 'wgs84Ellipsoid'))
            error = predicted - z
            self.assertAlmostEqual(predicted, row['surfaceHeightM'], delta=1e-8)
            self.assertAlmostEqual(error, row['residualM'], delta=1e-8)
            all_errors.append(error)
            if delta >= 0:
                surface[region].append(error)
            else:
                underground.append(error)
            if delta == 0:
                terrain_controls.append(dict(region=region, longitude=lon, latitude=lat,
                    sourceLn02HeightM=h, sourceEllipsoidHeightM=z, reference=ref, terrain=terrain))
        self.assertEqual(len(stations), 36)
        for region in qualification.REGIONS:
            self.assertEqual(sum(key[0] == region for key in stations), 3)
            self.assertEqual(len(surface[region]), 9)
            self.check_stats(qualification.stats(surface[region]), doc['surfaceByRegion'][region])
        self.assertTrue(all(v == set(offsets) for v in stations.values()))
        self.assertEqual(terrain_controls, doc['terrainControls'])
        surface_stats = qualification.stats([error for group in surface.values() for error in group])
        self.check_stats(surface_stats, doc['surfaceStatistics'])
        self.check_stats(qualification.stats(all_errors), doc['statistics'])
        self.check_stats(qualification.stats(underground), doc['subsurfaceStatistics'])
        self.assertLessEqual(surface_stats['p95AbsoluteM'], .10)
        self.assertLessEqual(surface_stats['maxAbsoluteM'], .20)
        return doc

    def test_surface_and_all_profiles(self):
        surface = self.check_profile('swiss/grid-surface.json', 'surface')
        all_heights = self.check_profile('swiss/grid-height-profile.json', 'all')
        self.assertEqual(surface['terrainControls'], read('swiss/terrain-controls.json'))
        self.assertEqual(all_heights['surfaceStatistics'], surface['surfaceStatistics'])
        self.assertEqual(all_heights['subsurfaceStatistics']['count'], 72)
        # Regression of the observed subsurface differences, not release thresholds.
        self.assertLessEqual(all_heights['subsurfaceStatistics']['p95AbsoluteM'], .10)
        self.assertLessEqual(all_heights['subsurfaceStatistics']['maxAbsoluteM'], .20)

    def test_gotthard_exact_offline_replay(self):
        online = read('swiss/precision-point.json')
        offline = read('swiss/precision-point-replay.json')
        self.assertFalse(online['replayed'])
        self.assertTrue(offline['replayed'])
        self.assertEqual(precision(online['source'], recorded=online, get=self.no_network), offline)
        self.assertEqual(online['anchor'], offline['anchor'])

    def test_live_header_diagnostics_are_not_provider_approval(self):
        doc = read('providers/swiss-streamed-20261211.json')
        buildings = doc['buildings']['experiment']
        vegetation = doc['vegetation']['experiment']
        self.assertEqual(buildings['sourceVersions'], ['20261116'])
        self.assertEqual(buildings['skipped'], 34)
        self.assertEqual(buildings['skipReasons'], {'approximation-budget': 6, 'tile-too-large': 28})
        self.assertEqual(len(buildings['skippedSamples']), 34)
        self.assertEqual(buildings['unsupported'], 1)
        root = buildings['failedManifests'][0]
        self.assertEqual(root['path'], 'root')
        self.assertEqual(root['volumeKeys'], ['box'])
        self.assertEqual(root['contentKeys'], [])
        self.assertEqual(root['uri'], '')
        self.assertEqual(root['discardedCorrections'], 0)
        self.assertEqual(vegetation['skipped'], 0)
        self.assertEqual(vegetation['failedManifests'], [])
        for provider in doc.values():
            self.assertEqual(provider['reference']['reference'], 'unverified')
            self.assertEqual(provider['qualification'], 'experimental-national-mixed')
