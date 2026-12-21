import unittest
from tool.quality import check_benchmark_qualification as gate


def export(site='Wassen', matrix=gate.ACRO):
    cases = gate.COURSES | gate.COLLISIONS if matrix == gate.ACRO else gate.FPS_TARGETS
    runs, samples = [], []
    for case in sorted(cases):
        for rep in range(1, 4):
            runs.append(dict(case=case, repetition=rep, status='completed', firstSample=len(samples),
                sampleCount=1, technicalCompletion=True, scenarioValidation='observed',
                speedPlanReproduced=True, infrastructureVerified=True, layerVisibilityVerified=True,
                incompleteLayerReasons={}, activeFlight=dict(steps=120, speedScenarioVerified=True,
                    targetContactEvidence={'verified': True}, speedTest=dict(rfMaxInvalidSteps=0,
                        rfValidSteps=120, rfInvalidSteps=0)),
                streamingDelta={'structures': {'verified': True, 'tileLoads': 1}},
                rfOutcomesDelta={'valid': 1}))
            sample = dict(benchmarkCase=case, benchmarkRepetition=rep, applicationBuildNumber=173,
                          benchmarkPhase='measured-active-flight', renderFps=65)
            for k in ('terrainRequested', 'terrainActive', 'buildingsRequested', 'vegetationRequested',
                      'structuresRequested', 'nationwideRequested'):
                sample['terrainRequests.qualification.' + k] = True
            for k in ('legacyRendering', 'wideHeaders', 'nativeRfAuthority'):
                sample['terrainRequests.qualification.' + k] = False
            sample['terrainRequests.qualification.cesiumVersion'] = '1.145.0'
            samples.append(sample)
    return dict(benchmark=dict(referenceOrigin={'site': site}, matrix=matrix, applicationBuildNumber=173,
        status='completed', checkpointFailures=0, cleanupErrors=[], repetitions=3, platform='windows',
        physicsHz=120, graphicsProfile='balanced', simulationConfiguration={'adaptiveRendering': False},
        runs=runs), samples=samples)


def summarize(data):
    return gate.summarize(data, 173, 'test.json', 'test-hash')


class BenchmarkQualificationTest(unittest.TestCase):
    def test_reference_pass_never_approves_production(self):
        results = [summarize(export(site, matrix)) for site, matrix in sorted(gate.EXPECTED)]
        self.assertTrue(all(not s['blockers'] for s in results))
        report = gate.report(results, 173)
        self.assertTrue(report['desktopReferencePassed'])
        self.assertFalse(report['productionApproved'])
        self.assertFalse(gate.report(results + [results[0]], 173)['desktopReferencePassed'])

    def test_build180_excludes_bkg_and_missing_provider_evidence(self):
        data = export()
        data['benchmark'].update(applicationBuildNumber=180, benchmarkTerrainMode='swiss-reference')
        for sample in data['samples']:
            sample.update(applicationBuildNumber=180, terrainProvider='swisstopo')
        def reasons():
            return gate.summarize(data, 180, 'test', 'hash')['blockers']
        reason = 'experimental or missing benchmark terrain mode'
        self.assertNotIn(reason, reasons())
        data['benchmark']['benchmarkTerrainMode'] = 'bkg-native-agl'
        self.assertIn(reason, reasons())
        data['benchmark']['benchmarkTerrainMode'] = 'swiss-reference'
        data['samples'][-1]['terrainProvider'] = 'BKG DGM5'
        self.assertIn(reason, reasons())
        data['samples'][-1].pop('terrainProvider')
        self.assertIn(reason, reasons())

    def test_missing_duplicate_and_plan_mismatch_rejected(self):
        data = export()
        runs = data['benchmark']['runs']
        runs[0]['speedPlanReproduced'] = False
        runs[-1]['repetition'] = runs[-2]['repetition']
        result = summarize(data)
        self.assertTrue(any('scenario/plan' in s for s in result['blockers']))
        self.assertTrue(any('duplicate' in s for s in result['blockers']))

    def test_unqualified_infrastructure_and_no_evidence(self):
        data = export()
        data['benchmark']['runs'][0]['incompleteLayerReasons'] = {'structures': 'global-vertical-quarantine'}
        data['samples'][0].pop('terrainRequests.qualification.cesiumVersion')
        data['samples'][0]['renderFps'] = float('nan')
        reasons = summarize(data)['blockers']
        self.assertTrue(any('layer not verified' in s for s in reasons))
        self.assertTrue(any('qualification configuration' in s for s in reasons))
        self.assertTrue(any('invalid measured samples' in s for s in reasons))

    def test_urban_requires_three_and_performance_threshold(self):
        data = export('Bern Altstadt', gate.URBAN)
        data['benchmark']['repetitions'] = 1
        for sample in data['samples']:
            sample['renderFps'] = 20
        reasons = summarize(data)['blockers']
        self.assertIn('reference requires three repetitions', reasons)
        self.assertEqual(sum('FPS below' in r for r in reasons), 4)

    def test_inconsistent_rf_steps_rejected(self):
        data = export()
        speed = data['benchmark']['runs'][0]['activeFlight']['speedTest']
        speed['rfValidSteps'] = 1
        self.assertTrue(any('inconsistent RF step accounting' in s for s in summarize(data)['blockers']))

    def test_build174_requires_actual_raster_evidence(self):
        data = export('Bern Altstadt', gate.URBAN)
        data['benchmark']['applicationBuildNumber'] = 174
        for sample in data['samples']:
            sample['applicationBuildNumber'] = 174
            profile = sample['benchmarkCase'].removeprefix('urban-streaming-')
            sample['graphicsProfile'] = profile
            sample['graphicsRaster.msaaSamples'] = dict(quality=2, balanced=2, performance=1, compatibility=1)[profile]
            sample['graphicsRaster.resolutionScale'] = dict(quality=1, balanced=.85, performance=.75, compatibility=.65)[profile]
        def checks():
            return gate.summarize(data, 174, 'test.json', 'test-hash')['blockers']
        self.assertEqual(checks(), [])
        speed = data['benchmark']['runs'][0]['activeFlight']['speedTest']
        speed.update(rfValidSteps=100, rfInvalidSteps=20, rfMaxInvalidSteps=10)
        self.assertTrue(any('RF valid steps below 95%' in s for s in checks()))
        data['samples'][0].pop('graphicsRaster.msaaSamples')
        self.assertIn('effective raster settings missing/different', checks())

    def test_build177_rejects_mixed_windows_environments(self):
        results = [summarize(export(site, matrix)) for site, matrix in sorted(gate.EXPECTED)]
        for source in results:
            source['referenceEnvironment'] = dict(renderer='RTX', cssWidth=2560, cssHeight=1377)
        self.assertTrue(gate.report(results, 177)['desktopReferencePassed'])
        results[-1]['referenceEnvironment']['cssWidth'] = 1264
        self.assertFalse(gate.report(results, 177)['desktopReferencePassed'])
        results[-1]['referenceEnvironment'].update(cssWidth=2560, renderer='Intel')
        self.assertFalse(gate.report(results, 177)['desktopReferencePassed'])

    def test_build177_detects_midflight_resize(self):
        data = export()
        data['benchmark'].update(simulationConfigurationSha256='fixed', mapSettings={'buildingAppearance': 'detail'})
        for sample in data['samples']:
            sample.update({'renderer.renderer': 'RTX', 'canvas.cssWidth': 2560, 'canvas.cssHeight': 1377,
                           'canvas.devicePixelRatio': 1})
        self.assertIsNotNone(gate.summarize(data, 177, 'test', 'hash')['referenceEnvironment'])
        data['samples'][-1]['canvas.cssHeight'] = 681
        self.assertIsNone(gate.summarize(data, 177, 'test', 'hash')['referenceEnvironment'])
