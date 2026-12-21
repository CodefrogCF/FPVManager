#!/usr/bin/env python3
"""Fail-closed desktop reference benchmark gate; not nationwide release approval."""
import argparse
from collections import Counter, defaultdict
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import median

ACRO = 'acro-speed-native-v10'
URBAN = 'urban-streaming-profiles-v7'
COURSES = {'acro-speed-course', 'acro-speed-terrain-course'}
COLLISIONS = {'acro-' + case for case in (
    'native-slow-contact', 'native-fast-contact', 'native-structure-slow-contact',
    'native-structure-fast-contact', 'native-roof-contact', 'native-deck-contact',
    'bridge-pier-contact')}
FPS_TARGETS = {'urban-streaming-' + profile: fps for profile, fps in (
    ('quality', 40), ('balanced', 50), ('performance', 60), ('compatibility', 60))}
EXPECTED = {('Wassen', ACRO), ('Bern Altstadt', ACRO), ('Bern Altstadt', URBAN)}


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def read_export(path):
    if path.stat().st_size > 128 * 1024**2:
        raise ValueError('export exceeds size limit')
    opener = gzip.open if path.suffix == '.gz' else open
    with opener(path, 'rb') as stream:
        content = stream.read(128 * 1024**2 + 1)
    if len(content) > 128 * 1024**2:
        raise ValueError('decoded export exceeds size limit')
    return json.loads(content, parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)))


def summarize(data, build, name, sha256):
    b = data['benchmark']
    site, matrix = b['referenceOrigin']['site'], b['matrix']
    acro = matrix == ACRO
    cases = COURSES | COLLISIONS if acro else set(FPS_TARGETS)
    problems = []
    def require(condition, reason):
        if not condition:
            problems.append(reason)
    require((site, matrix) in EXPECTED, 'unexpected reference site/matrix')
    require(b.get('applicationBuildNumber') == build, 'wrong build')
    if build >= 180:
        require(b.get('benchmarkTerrainMode') == 'swiss-reference' and
                bool(data['samples']) and all(s.get('terrainProvider') == 'swisstopo' for s in data['samples']),
                'experimental or missing benchmark terrain mode')
    require(b.get('status') == 'completed' and b.get('checkpointFailures') == 0
            and b.get('cleanupErrors') == [], 'export incomplete or cleanup/checkpoint failure')
    require(b.get('repetitions') == 3, 'reference requires three repetitions')
    require(b.get('platform') == 'windows' and b.get('physicsHz') == 120
            and b.get('graphicsProfile') == 'balanced'
            and b.get('simulationConfiguration', {}).get('adaptiveRendering') is False,
            'reference configuration differs')
    expected = Counter((c, r) for c in cases for r in range(1, 4))
    require(Counter((r['case'], r['repetition']) for r in b['runs']) == expected,
            'missing, duplicate or unexpected scenario repetitions')
    samples = data['samples']
    by_case = defaultdict(list)
    covered = set()
    rows = []
    rf = Counter()
    total_steps = total_loads = 0
    for run in b['runs']:
        case, rep = run['case'], run['repetition']
        label = f'{case}/{rep}'
        f = run['activeFlight']
        speed = f.get('speedTest') or {}
        evidence = f.get('targetContactEvidence') or {}
        steps = f.get('steps')
        count, start = run['sampleCount'], run['firstSample']
        valid_range = (type(start) is int and type(count) is int and
                       start >= 0 and count > 0 and start + count <= len(samples))
        indexes = set(range(start, start + count)) if valid_range else set()
        selected = samples[start:start + count] if valid_range else []
        require(valid_range and not covered.intersection(indexes) and all(
            s.get('benchmarkCase') == case and s.get('benchmarkRepetition') == rep
            and s.get('applicationBuildNumber') == build
            and s.get('benchmarkPhase') == 'measured-active-flight'
            and number(s.get('renderFps')) and s['renderFps'] > 0 for s in selected),
            label + ': invalid measured samples')
        covered.update(indexes)
        by_case[case].extend(s['renderFps'] for s in selected if number(s.get('renderFps')))
        require(run.get('technicalCompletion') is True and run.get('scenarioValidation') == 'observed'
                and run.get('speedPlanReproduced') is True and f.get('speedScenarioVerified') is True,
                label + ': scenario/plan not verified')
        require(run.get('status') == 'completed' and run.get('infrastructureVerified') is True
                and run.get('layerVisibilityVerified') is True and not run.get('incompleteLayerReasons'),
                label + ': infrastructure/layer not verified')
        if case in COLLISIONS:
            require(evidence.get('verified') is True, label + ': contact not verified')
        gap = speed.get('rfMaxInvalidSteps')
        valid_steps, invalid_steps = speed.get('rfValidSteps'), speed.get('rfInvalidSteps')
        rf_accounted = (type(steps) is int and steps > 0 and
                        type(valid_steps) is int and type(invalid_steps) is int and
                        valid_steps >= 0 and invalid_steps >= 0 and
                        valid_steps + invalid_steps == steps and
                        type(gap) is int and 0 <= gap <= invalid_steps)
        require(rf_accounted, label + ': inconsistent RF step accounting')
        gap_seconds = gap / 120 if rf_accounted else None
        if case in COURSES or case in FPS_TARGETS:
            require(gap_seconds is not None and gap_seconds < 1 and
                    number(speed.get('rfValidSteps')) and speed['rfValidSteps'] > 0,
                    label + ': RF gap >= 1 s or missing evidence')
            if build >= 174:
                require(rf_accounted and valid_steps / steps >= .95,
                        label + ': RF valid steps below 95% or missing evidence')
        stream = run.get('streamingDelta', {}).get('structures', {})
        loads = stream.get('tileLoads')
        stream_ok = stream.get('verified') is True and number(loads) and loads >= 0 and number(steps) and steps > 0
        require(stream_ok, label + ': missing streaming evidence')
        if stream_ok:
            total_loads += loads
            total_steps += steps
        outcomes = run.get('rfOutcomesDelta', {})
        require(isinstance(outcomes, dict) and number(outcomes.get('valid')) and outcomes['valid'] > 0,
                label + ': missing RF request evidence')
        rf.update({k: v for k, v in outcomes.items() if number(v) and v >= 0})
        rows.append(dict(case=case, repetition=rep, status=run['status'],
                         technicalCompletion=run.get('technicalCompletion'),
                         scenarioValidation=run.get('scenarioValidation'),
                         speedPlanReproduced=run.get('speedPlanReproduced'),
                         sampleCount=count, steps=steps, medianFps=run.get('medianFps'),
                         medianFrameP95Ms=run.get('medianFrameP95Ms'),
                         terminalReason=f.get('terminalReason'), targetContactEvidence=evidence,
                         impactSpeedMs=speed.get('impactSpeedMs'),
                         rfValidSteps=speed.get('rfValidSteps'), rfInvalidSteps=speed.get('rfInvalidSteps'),
                         rfMaxGapSeconds=gap_seconds, rfOutcomesDelta=outcomes,
                         streamingDelta=run.get('streamingDelta'),
                         incompleteLayerReasons=run.get('incompleteLayerReasons')))
    require(len(covered) == len(samples) and bool(samples), 'unassigned or missing samples')
    rates = total_loads / (total_steps / 120) if total_steps else None
    require(rates is not None and rates < 8, 'structure loads/s >= 8 or missing')
    medians = {c: median(values) for c, values in by_case.items() if values}
    if not acro:
        for case, target in FPS_TARGETS.items():
            require(case in medians and medians[case] >= target, f'{case}: FPS below {target} or missing')
    # Build 174 changes desktop quality's AA, not the flight protocol.
    # Require actual raster settings rather than trusting profile labels.
    if build >= 174:
        msaa = {'quality': 2, 'balanced': 2, 'performance': 1, 'compatibility': 1}
        scale = {'quality': 1, 'balanced': .85, 'performance': .75, 'compatibility': .65}
        def raster_ok(sample):
            profile = (sample.get('benchmarkCase', '').removeprefix('urban-streaming-')
                       if not acro else 'balanced')
            actual = sample.get('graphicsRaster.resolutionScale')
            return (profile in msaa and sample.get('graphicsProfile') == profile and
                    sample.get('graphicsRaster.msaaSamples') == msaa[profile] and
                    number(actual) and math.isclose(actual, scale[profile], abs_tol=1e-6))
        require(all(raster_ok(s) for s in samples), 'effective raster settings missing/different')
    # The same GPU can produce very different FPS at different viewport
    # sizes. Match the baseline, not the profile-specific drawing buffer.
    reference = None
    if build >= 177:
        def environment(sample):
            return (sample.get('renderer.renderer'), sample.get('canvas.cssWidth'),
                    sample.get('canvas.cssHeight'), sample.get('canvas.devicePixelRatio'))
        if samples:
            gpu, width, height, ratio = environment(samples[0])
            appearance = b.get('mapSettings', {}).get('buildingAppearance')
            configuration = b.get('simulationConfigurationSha256')
            if (isinstance(gpu, str) and gpu.strip() and isinstance(appearance, str) and appearance
                    and isinstance(configuration, str) and configuration
                    and all(number(v) and v > 0 for v in (width, height, ratio))
                    and all(environment(s) == (gpu, width, height, ratio) for s in samples)):
                reference = dict(renderer=gpu, cssWidth=width, cssHeight=height,
                                 devicePixelRatio=ratio, buildingAppearance=appearance,
                                 simulationConfigurationSha256=configuration)
        require(reference is not None, 'incomplete or changing reference environment')
    rf_by_case = {}
    for case in sorted(cases):
        selected = [r for r in rows if r['case'] == case]
        if selected and all(r['rfMaxGapSeconds'] is not None for r in selected):
            steps = sum(r['steps'] for r in selected)
            valid = sum(r['rfValidSteps'] for r in selected)
            rf_by_case[case] = dict(validSteps=valid, totalSteps=steps,
                                   validPercent=100*valid/steps,
                                   maxGapSeconds=max(r['rfMaxGapSeconds'] for r in selected))
    qualification = ('terrainRequests.qualification.terrainRequested',
                     'terrainRequests.qualification.terrainActive',
                     'terrainRequests.qualification.buildingsRequested',
                     'terrainRequests.qualification.vegetationRequested',
                     'terrainRequests.qualification.structuresRequested',
                     'terrainRequests.qualification.nationwideRequested')
    require(bool(samples) and all(all(s.get(k) is True for k in qualification)
            and s.get('terrainRequests.qualification.legacyRendering') is False
            and s.get('terrainRequests.qualification.wideHeaders') is False
            and s.get('terrainRequests.qualification.nativeRfAuthority') is False
            and s.get('terrainRequests.qualification.cesiumVersion') == '1.145.0'
            for s in samples), 'effective Swiss qualification configuration missing/different')
    return dict(file=name, sha256=sha256, referenceEnvironment=reference, origin=b['referenceOrigin'], matrix=matrix,
                repetitions=b['repetitions'], samples=len(samples), runs=rows,
                statusCounts=dict(Counter(r['status'] for r in rows)),
                medianFpsByCase=medians, structuresLoadsPerSimSecond=rates,
                rfOutcomes=dict(rf), rfByCase=rf_by_case, blockers=problems)


def report(sources, build):
    identity = Counter((s['origin']['site'], s['matrix']) for s in sources)
    complete = identity == Counter(EXPECTED)
    blockers = ([f"{s['file']}: {len(s['blockers'])} failed checks" for s in sources if s['blockers']]
                if complete else ['expected exactly one export per reference matrix/site'])
    if complete and build >= 177:
        baseline = sources[0].get('referenceEnvironment')
        if not baseline or any(s.get('referenceEnvironment') != baseline for s in sources):
            blockers.append('inconsistent GPU, viewport, building appearance or simulation configuration')
    passed = not blockers
    return dict(build=build, scope='Windows reference desktop only; not nationwide production approval',
                desktopReferencePassed=passed, productionApproved=False,
                blockers=blockers,
                remainingProductionEvidence=['nationwide vertical reference and quarantine qualification',
                    'real browser/GPU, Flutter and supported platform/mobile regression',
                    'native RF remains shadow-only; independent geographic authority validation'],
                sources=sources)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build', type=int, required=True)
    parser.add_argument('--output', type=Path)
    parser.add_argument('exports', type=Path, nargs='+')
    args = parser.parse_args()
    try:
        sources = [summarize(read_export(p), args.build, p.name,
                    hashlib.sha256(p.read_bytes()).hexdigest()) for p in args.exports]
        result = report(sources, args.build)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError) as error:
        result = dict(build=args.build, desktopReferencePassed=False, productionApproved=False,
                      blockers=[f'invalid export: {error}'])
    if args.output:
        args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in result.items() if k != 'sources'}, indent=2))
    for source in result.get('sources', []):
        print(source['file'], len(source['runs']), 'runs;', len(source['blockers']), 'blockers')
    return 0 if result['desktopReferencePassed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
