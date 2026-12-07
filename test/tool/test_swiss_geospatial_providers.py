import json
from pathlib import Path
import sys
import unittest
import tempfile
from unittest.mock import patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tool/data'))
import generate_swiss_geospatial_sources as registry
import check_swiss_geospatial_providers as health


class SwissProviderTests(unittest.TestCase):
    def setUp(self):
        self.config = registry.load()
        self.dataset = self.config['datasets']['forestVhi']

    def test_generated_files_match_registry(self):
        for path, text in registry.outputs(self.config).items():
            self.assertEqual((ROOT / path).read_text(encoding='utf-8'), text)
        self.assertIn(registry.ASSET, (ROOT / 'pubspec.yaml').read_text())

    def test_asset_registration_preserves_existing_version_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pubspec = root / 'pubspec.yaml'
            original = 'name: fpvmanager\nversion: 0.21.7+127\nflutter:\n  assets:\n    - web/core/globe_bridge.js\n'
            pubspec.write_text(original, encoding='utf-8')
            with patch.object(registry, 'ROOT', root):
                registry.register_asset()
                registry.register_asset()
            self.assertEqual(pubspec.read_text(encoding='utf-8'), original + f'    - {registry.ASSET}\n')

    def test_discovery_preserves_filters_and_never_downloads_assets(self):
        seen = []
        def get(url):
            seen.append(url)
            item = {'collection': self.dataset['datasetId'], 'id': 'test', 'assets': {'swisseo_vhi_v200_mosaic_1991-01-01t235959_forest-30m.tif': {'type': 'image/tiff; application=geotiff', 'href': 'https://untrusted.example/file'}, 'b': {'type': 'image/png'}}}
            links = [] if len(seen) == 2 else [{'rel': 'next', 'href': self.dataset['services']['stac'] + '/items?cursor=2'}]
            return json.dumps({'type': 'FeatureCollection', 'features': [item], 'links': links})
        result = health.stac_items(self.dataset, bbox=[8,47,9,48], datetime_filter='2026-01-01T00:00:00Z/..', media_type='image/tiff', get=get)
        self.assertEqual(result, {'state': 'compatible', 'pages': 2, 'items': 2, 'matchingAssets': 2})
        self.assertTrue(all('bbox=' in url and 'datetime=' in url for url in seen))
        self.assertTrue(all(url.startswith(self.dataset['services']['stac']) for url in seen))

    def test_shared_collection_product_specific_assets(self):
        vegetation = self.config['datasets']['vegetationVhi']
        self.assertNotEqual(vegetation['datasetId'], self.dataset['datasetId'])
        self.assertEqual(vegetation['services']['stac'], self.dataset['services']['stac'])
        good = lambda _: json.dumps({'id': self.dataset['datasetId'], 'stac_version': '1.0.0'})
        self.assertEqual(health.check(vegetation, 'stac', get=good)['state'], 'compatible')
        assets = {
            'swisseo_vhi_v200_mosaic_1991-01-01t235959_forest-30m.tif': {'type': 'image/tiff; application=geotiff'},
            'swisseo_vhi_v200_mosaic_2026-11-01t235959_vegetation-10m.tif': {'type': 'image/tiff'},
            'swisseo_vhi_v200_1991-01-01t235959_vegetation-warnregions.csv': {'type': 'text/csv'},
            'thumbnail.png': {'type': 'image/png'},
        }
        def get(_):
            return json.dumps({'type': 'FeatureCollection', 'features': [
                {'collection': self.dataset['datasetId'], 'id': 'test', 'assets': assets}], 'links': []})
        self.assertEqual(health.stac_items(vegetation, get=get)['matchingAssets'], 1)
        self.assertEqual(health.stac_items(self.dataset, get=get)['matchingAssets'], 1)
        del assets['swisseo_vhi_v200_mosaic_2026-11-01t235959_vegetation-10m.tif']
        self.assertEqual(health.stac_items(vegetation, get=get)['state'], 'incomplete')

    def test_wms_has_separate_bounded_metadata_budget(self):
        from unittest.mock import patch, MagicMock
        response = MagicMock()
        response.status = 200
        response.headers = {'Content-Length': str(health.MAX_BYTES + 1)}
        response.read.return_value = b'x' * (health.MAX_BYTES + 1)
        opener = MagicMock()
        opener.open.return_value.__enter__.return_value = response
        with patch.object(health, 'build_opener', return_value=opener):
            with self.assertRaisesRegex(ValueError, 'response limit'):
                health.fetch(self.dataset['services']['stac'])
            data = health.fetch(self.dataset['services']['wms'] + '?SERVICE=WMS&REQUEST=GetCapabilities')
            self.assertEqual(len(data), health.MAX_BYTES + 1)
            response.read.assert_called_with(health.MAX_WMS_BYTES + 1)
            response.headers['Content-Length'] = str(health.MAX_WMS_BYTES + 1)
            with self.assertRaisesRegex(ValueError, 'response limit'):
                health.fetch(self.dataset['services']['wms'] + '?SERVICE=WMS&REQUEST=GetCapabilities')

    def test_invalid_continuation_and_scope(self):
        base = self.dataset['services']['stac'] + '/items?limit=32'
        for href in ['https://example.org/items', base.replace('32','100'), base+'&limit=32', base+'&unknown=1']:
            with self.assertRaises(ValueError):
                health.next_page([{'rel':'next','href':href}], base)
        with self.assertRaises(ValueError):
            health.next_page([{'rel':'next','href':base,'method':'POST'}], base)

    def test_collection_identity_and_outage(self):
        good = lambda _: json.dumps({'id':self.dataset['datasetId'],'stac_version':'1.0.0'})
        self.assertEqual(health.check(self.dataset, 'stac', get=good)['state'], 'compatible')
        self.assertEqual(health.check(self.dataset, 'stac', get=lambda _: '{"id":"wrong"}')['state'], 'incomplete')
        def unavailable(url):
            raise HTTPError(url,503,'',{},None)
        self.assertEqual(health.check(self.dataset, 'stac', get=unavailable)['state'], 'unavailable')
        self.assertEqual(health.check(self.dataset, 'tiles3d', get=unavailable)['state'], 'unsupported')

    def test_page_budget(self):
        calls = []
        def get(url):
            calls.append(url)
            return json.dumps({'type':'FeatureCollection','features':[], 'links':[{'rel':'next','href':self.dataset['services']['stac']+'/items?cursor='+str(len(calls))}]})
        result = health.stac_items(self.dataset, get=get)
        self.assertEqual(result['state'], 'incomplete')
        self.assertEqual(len(calls), health.MAX_PAGES)

    def test_wms_and_manifest_contracts(self):
        data = f'<WMS_Capabilities version="1.3.0"><Capability><Layer><Name>{self.dataset["datasetId"]}</Name></Layer></Capability></WMS_Capabilities>'.encode()
        self.assertEqual(health.check(self.dataset, 'wms', get=lambda _: data)['state'],'compatible')
        self.assertEqual(health.check(self.dataset, 'wms', get=lambda _: b'<html/>')['state'],'incomplete')
        terrain = self.config['datasets']['terrain']
        self.assertEqual(health.check(terrain,'terrain',get=lambda _: '{"format":"quantized-mesh-1.0","tiles":["{z}/{x}/{y}.terrain"]}')['state'],'compatible')


if __name__ == '__main__':
    unittest.main()
