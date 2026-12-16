import json
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.parse import urlsplit,parse_qs

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tool/data'))
import swiss_precision_reference as p
import qualify_swiss_providers as q

FIXTURE=json.loads((ROOT/'test/fixtures/swiss_height_sweep.json').read_text())

class PrecisionTests(unittest.TestCase):
    def test_real_reframe_replay_matches_original_and_is_not_interpolation(self):
        for row in FIXTURE['rows']:
            ref=row['referenceAt500M']
            result=p.precision(ref['source'],recorded=ref,get=lambda _:self.fail('Network during offline replay'))
            self.assertEqual(result['wgs84'],ref['wgs84'])
            self.assertEqual(result['anchor']['heightM'],ref['wgs84'][2])
            self.assertTrue(result['replayed'])
            with self.assertRaisesRegex(ValueError,'exact source'):
                p.precision([*ref['source'][:2],501],recorded=ref)
            bad=dict(ref,wgs84=[0,0,0])
            with self.assertRaisesRegex(ValueError,'result mismatch'):
                p.precision(ref['source'],recorded=bad)

    def test_exact_offline_bundle_replays_every_point_and_rejects_unknown(self):
        rows = [r['referenceAt500M'] for r in FIXTURE['rows']]
        bundle = p.make_evidence_bundle(rows)
        self.assertEqual(bundle, p.make_evidence_bundle(list(reversed(rows))))
        for row in rows:
            self.assertEqual(p.replay_bundle(row['source'], bundle)['wgs84'], row['wgs84'])
        with self.assertRaisesRegex(ValueError, 'No exact source point'):
            p.replay_bundle([*rows[0]['source'][:2], 501], bundle)
        with self.assertRaisesRegex(ValueError, 'integrity mismatch'):
            p.replay_bundle(rows[0]['source'], dict(bundle, sha256='0'*64))
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            p.make_evidence_bundle([rows[0], rows[0]])

    def test_actual_height_sent_and_failure_never_surface_fallback(self):
        seen=[]
        def get(url):
            params=parse_qs(urlsplit(url).query)
            e,n,h=[float(params[k][0]) for k in ('easting','northing','altitude')]
            seen.append(h)
            return json.dumps(dict(easting=e,northing=n,altitude=h+2) if urlsplit(url).path.endswith('ln02tobessel') else dict(easting=8.567,northing=46.556,altitude=h+50)).encode()
        self.assertEqual(p.precision([2686526,1156701,2400],get=get)['wgs84'][2],2452)
        self.assertEqual(seen,[2400,2402])
        with self.assertRaises(OSError):
            p.precision([2686526,1156701,2400],get=lambda _:(_ for _ in ()).throw(OSError('offline')))
        with self.assertRaises(ValueError):p.precision([float('nan'),1156701,2400],get=get)

    def test_sweep_records_height_effect_without_fitting_correction(self):
        for row in FIXTURE['rows']:
            v=row['residualsCm']; self.assertEqual(len(v),7)
            delta=(v[-1]-v[0])/6
            self.assertLess(delta,-3)
            self.assertTrue(all(abs((b-a)-delta)<.02 for a,b in zip(v,v[1:])))
        self.assertGreater(FIXTURE['rows'][1]['residualsCm'][0],20)
        self.assertLess(abs(FIXTURE['rows'][1]['residualsCm'][3]),1)

    def test_profile_uses_terrain_offsets_and_does_not_certify_subset(self):
        calls=[]
        def get(url):
            params=parse_qs(urlsplit(url).query)
            e,n=[float(params[k][0]) for k in ('easting','northing')]
            if 'services/height' in url:
                calls.append('terrain'); return b'{"height":"2100"}'
            h=float(params['altitude'][0]); calls.append(h)
            return json.dumps(dict(easting=e,northing=n,altitude=h) if 'ln02tobessel' in url else dict(easting=8.567,northing=46.556,altitude=h+52)).encode()
        class Grid:
            def transform(self,lon,lat,h,source,target): return h+52
        class Forward:
            def transform(self,*args):return (2686526,1156701)
        report=q.grid_controls('all',['gotthard'],get=get,grid=Grid(),forward=Forward())
        self.assertTrue(report['complete']); self.assertFalse(report['candidate'])
        self.assertEqual(report['surfaceStatistics']['count'],9)
        self.assertEqual(report['subsurfaceStatistics']['count'],6)
        self.assertEqual(report['expected'],15);self.assertEqual(len(calls),33)
        self.assertEqual(calls[:11],['terrain',1600,1600,2050,2050,2100,2100,2130,2130,2220,2220])
        self.assertEqual(len(report['terrainControls']),3)
        broken=q.grid_controls('surface',['gotthard'],get=lambda _:b'{"height":"nan"}',grid=Grid(),forward=Forward())
        self.assertFalse(broken['complete']);self.assertFalse(broken['candidate']);self.assertEqual(len(broken['failures']),3)

    def test_extended_plans_separate_sources_and_prevent_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(q.discovery_plans(d,True,2026),48)
            path=Path(d)/'bern-discovery.json'
            self.assertIn('2026',json.loads(path.read_text())['datasets'][0]['itemPattern'])
            self.assertEqual(json.loads((Path(d)/'bern-lidar-discovery.json').read_text())['datasets'][0]['key'],'surfaceLidar')
            with self.assertRaisesRegex(ValueError,'already exists'):q.discovery_plans(d,True,2026)

    def test_converter_explicit_anchor_evidence(self):
        try:
            sys.path.insert(0,str(ROOT/'tool/scenery/conversion'))
            from convert import resolve_anchor
        except ImportError as exc:self.skipTest(str(exc))
        ref=FIXTURE['rows'][0]['referenceAt500M']
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'point.json';path.write_text(json.dumps(ref))
            anchor,provenance=resolve_anchor({'precisionAnchorEvidence':'point.json'},d)
            self.assertEqual(anchor,ref['wgs84']); self.assertIn('SHA-256',provenance)
            with self.assertRaisesRegex(ValueError,'differs'):
                resolve_anchor({'precisionAnchorEvidence':'point.json','anchor':[8,47,100]},d)
            self.assertEqual(resolve_anchor({'anchor':[8,47,100]},d),([8,47,100],None))

    def test_lidar_candidate_selection(self):
        try:
            from build_swiss_vertical_controls import select_lidar_chunk,validate_bbox
            import numpy as np
        except ImportError as exc:self.skipTest(str(exc))
        box=[2600000,1200000,2600100,1200100];validate_bbox(box)
        best={}
        select_lidar_chunk([2600010,2600020,2600030,2600080],[1200010,1200020,1200030,1200080],
                           [450,460,900,470],[5,5,2,5],box,[5],2,best)
        self.assertEqual(best[0][2:], [460,5]);self.assertEqual(best[3][2:], [470,5])
        select_lidar_chunk([2600011],[1200011],[465],[5],box,[5],2,best)
        self.assertEqual(best[0][2],465)
