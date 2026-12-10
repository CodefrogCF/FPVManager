import json
from pathlib import Path
import sys
import unittest
import numpy as np
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tool/data'))
from vertical_reference import HeightGrid

class VerticalReferenceTest(unittest.TestCase):
    def test_shared_controls_forward_inverse_identity(self):
        data=json.loads((ROOT/'test/fixtures/vertical_reference_controls.json').read_text())
        grid=HeightGrid()
        lon,lat,raw,offset=np.array([[p[k] for k in ('longitude','latitude','ln02','offset')] for p in data['controls']]).T
        canonical=grid.transform(lon,lat,raw,'ln02','wgs84Ellipsoid')
        np.testing.assert_allclose(canonical,raw+offset,atol=data['toleranceM'],rtol=0)
        np.testing.assert_allclose(grid.transform(lon,lat,canonical,'wgs84Ellipsoid','ln02'),raw,atol=1e-9,rtol=0)
        np.testing.assert_array_equal(grid.transform(lon,lat,canonical,'wgs84Ellipsoid','wgs84Ellipsoid'),canonical)

    def test_unknown_missing_and_outside(self):
        grid=HeightGrid()
        for lon,lat,src in [(0,0,'ln02'),(8,47,'egm96'),(8,47,'unverified'),(float('nan'),47,'ln02')]:
            with self.assertRaises(ValueError):
                grid.transform(lon,lat,400,src,'wgs84Ellipsoid')

    def test_json_bom(self):
        sys.path.insert(0,str(ROOT/'tool/scenery/conversion'))
        from json_input import read_json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'recipe.json'
            for encoding in ('utf-8','utf-8-sig'):
                path.write_text('{"attribution":"©swisstopo"}',encoding=encoding)
                self.assertEqual(read_json(path)['attribution'],'©swisstopo')
            with self.assertRaisesRegex(ValueError, 'exceeds limit'):
                read_json(path, limit=1)
