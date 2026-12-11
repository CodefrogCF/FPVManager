import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'tool/data'))
import qualify_swiss_providers as q

class Grid:
    def offsets(self, lon, lat):
        return 48.0

class QualificationTest(unittest.TestCase):
    def example(self):
        c = [dict(longitude=8.18+i*.0001, latitude=47.387, featureProperty='UUID',
                  featureId=str(i), sourceEllipsoidHeightM=450) for i in range(12)]
        def obs(height):
            return [dict(row, reference={'id':'swissBuildings'}, status='observed',
                         properties={'UUID': row['featureId']}, renderedEllipsoidHeightM=height) for row in c]
        return c,obs(402),obs(450)

    def test_paired_independent_controls_are_candidate_only(self):
        report=q.compare('lenzburg','buildings',*self.example(),Grid(),'reviewed-test-edition')
        self.assertTrue(report['candidate'])
        self.assertFalse(report['productionApproved'])
        self.assertEqual(report['identified'],12)

    def test_unidentified_observations_do_not_certify(self):
        c,a,b=self.example()
        for row in a: row['properties']={}
        report=q.compare('lenzburg','buildings',c,a,b,Grid(),'edition')
        self.assertFalse(report['candidate'])
        self.assertEqual(report['shift']['count'],12)
        self.assertEqual(report['identified'],0)

    def test_failure_missing_and_duplicate_are_not_success(self):
        c,a,b=self.example()
        b[0]['status']='no-matching-feature'; b.pop()
        report=q.compare('lenzburg','buildings',c,a,b,Grid(),'edition')
        self.assertFalse(report['candidate'])
        self.assertEqual(report['requested'],12)
        with self.assertRaisesRegex(ValueError,'Repeated'):
            q.compare('lenzburg','buildings',c,a+[a[0]],b,Grid(),'edition')

    def test_provider_mismatch(self):
        c,a,b=self.example();a[0]['reference']['id']='swissVegetation'
        with self.assertRaisesRegex(ValueError,'provider mismatch'):
            q.compare('lenzburg','buildings',c,a,b,Grid(),'edition')
