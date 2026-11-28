import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tool/maintenance'))
from register_obstacle_batch_assets import ASSETS, ANCHOR, plan, apply


class ObstacleBatchAssetTests(unittest.TestCase):
    def test_asset_registration_preserves_local_version_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pubspec = root / 'pubspec.yaml'
            pubspec.write_text(f'name: fpvmanager\nversion: 0.20.2+789\nflutter:\n  assets:\n    - {ANCHOR}\n', encoding='utf-8')
            for asset in ASSETS:
                path = root / asset
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('// local asset', encoding='utf-8')
            changes = plan(root)
            apply(root, changes)
            result = pubspec.read_text(encoding='utf-8')
            self.assertIn('version: 0.20.2+789', result)
            self.assertTrue(all(result.count(asset) == 1 for asset in ASSETS))
            self.assertEqual(plan(root), {})

    def test_generated_assets_match_glb_sources(self):
        path = ROOT / 'tool/data/generate_obstacle_batch_meshes.py'
        spec = importlib.util.spec_from_file_location('batch_mesh_generation', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.assertEqual(module.TARGET.read_text(encoding='utf-8'), module.generate())
