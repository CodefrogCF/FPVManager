/* Bounded CPU-only vertical-reference microbenchmark; not a device FPS test. */
'use strict';
const {performance}=require('node:perf_hooks');
const fs=require('node:fs');
const path=require('node:path');
const V=require('../../web/core/vertical_reference.js');
const C=require('../../web/cesium/index.cjs');
const controls=require('../../test/fixtures/vertical_reference_controls.json').controls;
const bytes=fs.readFileSync(path.join(__dirname,'../../assets/geo/chgeo2004_ln02.bin'));
const grid=V.swissHeightGrid(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
const iterations=Number(process.argv[2]??100000);
if(!Number.isSafeInteger(iterations)||iterations<1000||iterations>1000000)throw Error('Expected 1000–1000000 iterations');
function run(){let sum=0;const start=performance.now();for(let i=0;i<iterations;i++){
    const p=controls[i%controls.length];sum+=V.transform(p.ln02,'ln02',V.canonical,p.longitude,p.latitude,grid);
}return {elapsedMs:performance.now()-start,checksum:sum};}
run();const sampling=run();
const region=(w,s,e,n)=>[w,s,e,n].map(C.Math.toRadians).concat(400,450);
const source={asset:{version:'1.0'},root:{boundingVolume:{region:region(8.168,47.379,8.192,47.396)},geometricError:100,children:[]}};
for(let y=0;y<10;y++)for(let x=0;x<10;x++){
    const w=8.169+x*.002,s=47.380+y*.0015;
    source.root.children.push({boundingVolume:{region:region(w,s,w+.001,s+.001)},geometricError:0,content:{uri:`20250728/${x}/${y}.i3dm`}});
}
const experiment=V.createVegetationExperiment(C,grid);const start=performance.now();const rewritten=experiment.rewrite(source);const rewriteMs=performance.now()-start;
if(experiment.stats.corrected!==100||rewritten===source)throw Error('Synthetic benchmark failed to exercise correction');
const second=performance.now();if(experiment.rewrite(rewritten)!==rewritten)throw Error('Repeated transform');
console.log(JSON.stringify({fixture:'synthetic-local-header-tree-plus-shared-grid-controls',iterations,gridElapsedMs:sampling.elapsedMs,transformsPerSecond:iterations/(sampling.elapsedMs/1000),checksum:sampling.checksum,headerCount:100,headerRewriteMs:rewriteMs,repeatHeaderMs:performance.now()-second,corrected:experiment.stats.corrected,note:'CPU only; no live data loading, rendering, collision or RF qualification.'},null,2));
