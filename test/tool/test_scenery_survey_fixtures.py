import hashlib
import json
from pathlib import Path
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / 'test/fixtures/scenery'


class SurveyFixtures(unittest.TestCase):
    def test_portable_archive_and_metric_contract(self):
        for name in ('survey_open_wall', 'survey_textured_terrain'):
            with self.subTest(name=name), zipfile.ZipFile(FIXTURES / (name + '.fpvscenery')) as z:
                self.assertIsNone(z.testzip())
                self.assertLessEqual((FIXTURES / (name + '.fpvscenery')).stat().st_size, 64 * 1024**2)
                self.assertTrue(all(i.compress_type == 0 and not i.extra and not i.comment for i in z.infolist()))
                root = json.loads(z.read('manifest.json'))
                self.assertEqual(root['format'], 'fpvmanager-scenery')
                self.assertEqual(root['version'], 2)
                self.assertEqual(set(z.namelist()), {'manifest.json', *root['files']})
                for path, info in root['files'].items():
                    data = z.read(path)
                    self.assertEqual(info['bytes'], len(data))
                    self.assertEqual(info['sha256'], hashlib.sha256(data).hexdigest())
                    self.assertEqual(Path(path).stem, info['sha256'])
                doc = root['scenery']
                survey = doc['extensions']['survey']
                self.assertEqual(survey['version'], 1)
                self.assertEqual(survey['anchor'], doc['anchor'])
                self.assertEqual(survey['localFrame'], 'ENU_METRES')
                self.assertEqual(doc['scale'], 1)
                self.assertFalse(any(doc['rotation'].values()))
                self.assertEqual(doc['minimumAppVersion'], '0.21.1')
                self.assertFalse(doc['visibility']['enabled'])
                self.assertEqual(survey['accuracy']['method'], 'unverified')
                assets = {a['id']: a for a in doc['assets']}
                for role, asset in survey['resources'].items():
                    self.assertEqual(assets[asset]['role'], 'collision' if role == 'terrainCollision' else 'visual')
                if name == 'survey_textured_terrain':
                    self.assertTrue(survey['noData'])
                    self.assertGreater(assets[survey['resources']['orthophotoVisual']]['model']['textures'], 0)
                    self.assertTrue(doc['extensions']['lods'])
