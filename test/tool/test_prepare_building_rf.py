import importlib.util
import unittest
from pathlib import Path

try:
    import pyproj
except ImportError:
    pyproj = None


@unittest.skipIf(pyproj is None, 'Optional scenery conversion dependency pyproj unavailable')
class PrepareBuildingRfTest(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parents[2] / 'tool/data/prepare_building_rf.py'
        spec = importlib.util.spec_from_file_location('prepare_building_rf', path)
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)
        self.anchor = [8.2, 47.4, 450]
        self.source = dict(dataset='Synthetic', edition='1', attribution='FPVManager', license='CC0', horizontalReference='WGS84', verticalReference='WGS84 ellipsoid')
        self.feature = dict(type='Feature', properties=dict(id='a', baseEllipsoidM=450, roofEllipsoidM=470), geometry=dict(type='Polygon', coordinates=[[[8.2,47.4],[8.2001,47.4],[8.2001,47.4001],[8.2,47.4001],[8.2,47.4]]]))

    def prepare(self, features, **kwargs):
        return self.mod.prepare(dict(type='FeatureCollection', features=features), self.anchor, [-100,-100,100,100], self.source, **kwargs)

    def test_qualified_footprint_preserves_metric_height_and_unknown_material(self):
        result = self.prepare([self.feature])
        self.assertFalse(result['coverageComplete'])
        b = result['buildings'][0]
        self.assertAlmostEqual(b['roofM']-b['baseM'],20, places=4)
        self.assertEqual(b['material'],'unknown')
        self.assertTrue(self.prepare([self.feature],complete=True)['coverageComplete'])

    def test_missing_heights_and_duplicate_ids_rejected(self):
        with self.assertRaises(ValueError):
            self.prepare([self.feature,self.feature])
        self.feature['properties'].pop('roofEllipsoidM')
        with self.assertRaises(ValueError):
            self.prepare([self.feature])

    def test_no_data_and_concave_geometry_rejected(self):
        with self.assertRaises(ValueError):
            self.prepare([self.feature],no_data=[[90,90,110,110]])
        self.feature['geometry']['coordinates'][0].insert(2,[8.20005,47.40005])
        with self.assertRaises(ValueError):
            self.prepare([self.feature])
