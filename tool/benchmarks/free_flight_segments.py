"""Summarize active stretches of a manual recording across provider switches."""
import argparse
from collections import Counter
import hashlib
from itertools import groupby
import json
from pathlib import Path
from statistics import median

from tool.quality.check_benchmark_qualification import number, read_export


def identity(s):
    if (s.get('radioRenderer.flightActive') is not True or
            s.get('radioRenderer.flightPaused') is not False or
            s.get('terrainProvider') in (None, 'switching', 'not ready')):
        return None
    return tuple(s.get(k) for k in (
        'terrainProvider', 'applicationBuildNumber', 'renderer.renderer', 'graphicsProfile',
        'physicsHz', 'canvas.bufferWidth', 'canvas.bufferHeight', 'graphicsRaster.resolutionScale',
        'scenery.shownModelTriangles', 'scenery.activeCollisionTriangles'))


def delta(samples, key):
    values = [s.get(key) for s in samples]
    if (len(values) < 2 or not all(map(number, values)) or
            any(a > b for a, b in zip(values, values[1:]))):
        return None
    return values[-1] - values[0]


def segments(data):
    if data.get('benchmark'):
        raise ValueError('Expected free flight, received a benchmark matrix')
    samples = data['samples']
    if not samples or delta(samples, 'elapsedMs') is None:
        raise ValueError('Missing or unordered recording timestamps')
    result = []
    for key, group in groupby(samples, identity):
        if key is None:
            continue
        rows = list(group)
        metrics = {}
        for field in ('renderFps', 'framePacingMs.p95', 'cpuRenderMs.p95', 'gpuRenderMs.p95',
                      'pendingTerrainTiles', 'rf.durationMs', 'radioRenderer.scenery.control.durationMs',
                      'radioRenderer.scenery.video.durationMs', 'terrainRequests.flightBudget.terrainLoadSliceMs',
                      'terrainRequests.flightBudget.tileCacheSize'):
            values = [r[field] for r in rows if number(r.get(field))]
            if values:
                metrics[field] = dict(n=len(values), median=round(median(values), 4),
                                      minimum=round(min(values), 4), maximum=round(max(values), 4))
        counters = {field: delta(rows, field) for field in (
            'mainThreadLongTasks.count', 'mainThreadLongTasks.totalMs', 'terrainRequests.render.count',
            'terrainRequests.render.deferred', 'terrainRequests.render.repeatedAdmissions',
            'terrainRequests.flightBudget.regionalSlices', 'terrainRequests.liveRf.stationReuseHits',
            'radioRenderer.sceneryIncompleteEvaluations', 'flightPhysics.droppedSeconds')}
        result.append(dict(provider=key[0], build=key[1], renderer=key[2], profile=key[3], physicsHz=key[4],
                           buffer=key[5:7], scale=key[7], modelTriangles=key[8], collisionTriangles=key[9],
                           startMs=rows[0]['elapsedMs'], endMs=rows[-1]['elapsedMs'], samples=len(rows),
                           rfSnapshots=dict(Counter(r.get('rf.quality') or 'unknown' for r in rows)),
                           metrics=metrics, counterDeltas=counters))
    if not result:
        raise ValueError('No confirmed active, unpaused radio monitor samples')
    return dict(totalSamples=len(samples), excluded=len(samples)-sum(s['samples'] for s in result),
                scope='Manual flight. Snapshot medians, first-to-last counter differences. Paths may differ.',
                segments=result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('recording', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report = segments(read_export(args.recording))
    report.update(file=args.recording.name, sha256=hashlib.sha256(args.recording.read_bytes()).hexdigest())
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if args.output:
        if args.recording.resolve() == args.output.resolve():
            parser.error('Output must differ from the recording')
        args.output.write_text(text, encoding='utf-8')
    else:
        print(text, end='')


if __name__ == '__main__':
    main()
