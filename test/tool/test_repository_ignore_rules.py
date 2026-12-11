"""Check Git-owned ignores, fixture byte preservation and tracked-file guard."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tool/quality'))
from check_repository_layout import check_tracked_local_artifacts


@unittest.skipUnless(shutil.which('git'), 'Git executable unavailable')
class RepositoryIgnoreTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for name in ('.gitignore', '.gitattributes'):
            shutil.copyfile(ROOT / name, self.root / name)
        self.git('init', '-q')
        self.git('config', 'core.autocrlf', 'true')
        self.git('config', 'core.excludesFile', str(self.root / 'global-ignore'))
        (self.root / 'global-ignore').write_text('global-only.txt\n')

    def git(self, *args, check=True):
        return subprocess.run(['git', '-C', str(self.root), *args],
                              check=check, capture_output=True)

    def test_ignore_local_outputs_not_product_assets(self):
        ignored = ['qualification/grid-surface.json', '.venv-scenery/pyvenv.cfg',
                   '.venv-test/pyvenv.cfg', '.venv/pyvenv.cfg', 'tool/.pytest_cache/data',
                   'web/node_modules/lib.js', 'playwright-report/index.html',
                   'test-results/run.json', 'switzerland.osm.pbf', '.env',
                   'tool/.env.local', 'Thumbs.db', 'Desktop.ini', 'build/app.exe',
                   'scenery-references/download.gdb.zip']
        kept = ['test/fixtures/vertical_reference/swiss/grid-surface.json',
                'test/fixtures/vertical_reference/manifest.json',
                'web/data/tunnels/ch_tunnels_v1.json', 'assets/geo/chgeo2004_ln02.bin',
                'web/assets/scenery/model.glb', 'web/assets/vegetation/tree.glb',
                'web/cesium/Cesium.js', 'web/vendor/geotiff/geotiff.js',
                'drift_schemas/db.json', 'pubspec.lock', 'lib/example.g.dart',
                '.vscode/launch.json', '.env.example', 'tool/.env.template',
                'scenery-references/README.md']
        for path in ignored + kept:
            with self.subTest(path=path):
                result = self.git('check-ignore', '--no-index', '-q', '--', path, check=False)
                self.assertEqual(result.returncode, 0 if path in ignored else 1)

    def test_exact_fixture_bytes_with_windows_autocrlf(self):
        for relative in ('test/fixtures/vertical_reference/swiss/point.json',
                         'test/fixtures/vertical_reference/manifest.json'):
            with self.subTest(path=relative):
                path = self.root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                content = b'{\r\n  "height": 42\r\n}\r\n'
                path.write_bytes(content)
                self.git('add', '--', relative)
                self.assertEqual(self.git('show', ':' + relative).stdout, content)
                path.unlink()
                self.git('checkout-index', '--', relative)
                self.assertEqual(path.read_bytes(), content)

    def test_guard_reports_only_tracked_repository_ignored_paths(self):
        local = self.root / 'qualification/grid.json'
        local.parent.mkdir()
        local.write_text('{}')
        (self.root / 'global-only.txt').write_text('global ignore only')
        self.assertEqual(check_tracked_local_artifacts(self.root), [])
        self.git('add', '-f', '--', 'qualification/grid.json', 'global-only.txt')
        self.assertEqual(check_tracked_local_artifacts(self.root), [
            'Tracked path matches repository ignore rules: qualification/grid.json'])
        self.assertTrue(local.exists())

    def test_archive_without_index(self):
        path = self.root / 'archive'
        path.mkdir()
        self.assertEqual(check_tracked_local_artifacts(path), [])
