import unittest
from tool.benchmarks.free_flight_segments import segments


class FlightSegmentsTest(unittest.TestCase):
    def test_splits_pauses_switches_and_quality_changes(self):
        rows = [{'elapsedMs': i * 1000, 'radioRenderer.flightActive': True,
                 'radioRenderer.flightPaused': i == 2, 'terrainProvider': provider,
                 'renderFps': i+1, 'mainThreadLongTasks.count': i,
                 'graphicsProfile': 'quality' if i == 6 else 'balanced'}
                for i, provider in enumerate(['a', 'a', 'a', 'a', 'switching', 'b', 'b'])]
        result = segments({'samples': rows})
        self.assertEqual(result['excluded'], 2)
        self.assertEqual([s['samples'] for s in result['segments']], [2, 1, 1, 1])
        first = result['segments'][0]
        self.assertEqual(first['metrics']['renderFps']['median'], 1.5)
        self.assertEqual(first['counterDeltas']['mainThreadLongTasks.count'], 1)
        self.assertIsNone(first['counterDeltas']['terrainRequests.render.count'])

    def test_counter_reset_and_missing_rf_do_not_report_success(self):
        rows = [{'elapsedMs': i, 'radioRenderer.flightActive': True,
                 'radioRenderer.flightPaused': False, 'terrainProvider': 'a',
                 'mainThreadLongTasks.count': 5-i} for i in range(2)]
        first = segments({'samples': rows})['segments'][0]
        self.assertIsNone(first['counterDeltas']['mainThreadLongTasks.count'])
        self.assertEqual(first['rfSnapshots'], {'unknown': 2})
        with self.assertRaises(ValueError):
            segments({'samples': rows[::-1]})
        with self.assertRaises(ValueError):
            segments({'samples': rows, 'benchmark': {'runs': [1]}})
