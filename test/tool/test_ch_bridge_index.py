import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tool/data'))
import build_ch_bridge_index as B

class BridgeIndexTest(unittest.TestCase):
    def test_classification_segments_and_supports(self):
        coords=[[8.4+i*.00001,46.8] for i in range(600)]
        rows=[('way',1,{'highway':'primary','bridge':'yes','bridge:structure':'arch','ele':'500'},coords),('way',2,{'highway':'primary','bridge':'no'},coords),('node',3,{'bridge:support':'pier','height':'25'},[[8.4,46.8]]),('way',4,{'man_made':'pier'},coords)]
        d=B.make_index(rows,'2026-12-11T00:00:00Z','a'*64)
        self.assertEqual(len(d['entries']),4)
        self.assertEqual(d['entries'][0][4][-1],d['entries'][1][4][0])
        self.assertEqual(d['entries'][1][4][-1],d['entries'][2][4][0])
        self.assertNotIn('ele',d['entries'][0][3]);self.assertEqual(d['entries'][3][3]['height'],'25')
        self.assertEqual(B.verify(d),d)
        with self.assertRaises(RuntimeError):B.verify({**d,'fixture':True})
        with self.assertRaises(RuntimeError):B.verify({**d,'generated':False})
    def test_xml_cli_rejects_fixture_as_release(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);source=p/'sample.osm';out=p/'bridges.json'
            source.write_text('<osm><node id="1" lat="46.8" lon="8.4"/><node id="2" lat="46.8" lon="8.41"><tag k="bridge:support" v="pier"/></node><way id="3"><nd ref="1"/><nd ref="2"/><tag k="highway" v="primary"/><tag k="bridge" v="yes"/></way></osm>')
            cmd=[sys.executable,str(ROOT/'tool/data/build_ch_bridge_index.py')]
            subprocess.run(cmd+['--osm-xml',str(source),'--output',str(out)],check=True,capture_output=True)
            d=json.loads(out.read_text());self.assertTrue(d['fixture']);self.assertEqual(len(d['entries']),2)
            self.assertNotEqual(subprocess.run(cmd+['--verify','--output',str(out)],capture_output=True).returncode,0)
            self.assertEqual(B.verify(d,allow_fixture=True),d)
    def test_empty_and_invalid_reference_rejected(self):
        with self.assertRaises(RuntimeError):B.make_index([], '2026-12-11T00:00:00Z','a'*64)
        d=B.make_index([('way',1,{'bridge':'yes','railway':'rail'},[[8,47],[8.01,47]])],'2026-12-11T00:00:00Z','a'*64)
        with self.assertRaises(RuntimeError):B.verify({**d,'tiles':{'0:0':[99]}})
