'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../../web/core/scene_performance.js');
class Event{
    constructor(){this.listeners=new Set();}
    addEventListener(listener){this.listeners.add(listener);return ()=>this.listeners.delete(listener);}
    fire(){for(const listener of this.listeners)listener();}
}
function fixture(capacity=16){
    const preRender=new Event(),postRender=new Event(),scene={preRender,postRender};
    let time=0;let resourceQueries=0;
    const profiler=create({scene},{capacity,now:()=>time,resources:()=>{
        resourceQueries++;
        return {resident:2,visible:1,pending:0,estimatedTilesetBytes:2048};
    }});
    function frame(interval=16,duration=4){
        time+=interval;preRender.fire();time+=duration;postRender.fire();
    }
    return {profiler,frame,scene,preRender,postRender,setTime:value=>time=value,resourceQueries:()=>resourceQueries};
}
test('scene timing is disabled by default and never polls resources per frame',()=>{
    const f=fixture();f.frame();
    assert.equal(f.preRender.listeners.size,0);
    assert.equal(f.postRender.listeners.size,0);
    assert.equal(f.profiler.snapshot().frames,0);
    f.profiler.start();f.frame();f.frame();
    assert.equal(f.profiler.snapshot().frames,2);
    assert.equal(f.resourceQueries(),2,'resources are read only on snapshot');
    assert.equal(f.profiler.snapshot().tilesets.estimatedBytes,2048);
    f.profiler.dispose();assert.equal(f.preRender.listeners.size,0);
    assert.equal(f.postRender.listeners.size,0);
    f.frame();assert.equal(f.profiler.snapshot().frames,0);
    assert.throws(()=>f.profiler.start(),/disposed/);
});
test('bounded samples report CPU callbacks and pacing without counting idle gaps as dropped frames',()=>{
    const f=fixture();f.profiler.start();
    for(let i=0;i<32;i++)f.frame(16,4);
    let s=f.profiler.snapshot();
    assert.equal(s.frames,32);
    assert.equal(s.renderSamples,16);
    assert.equal(s.intervalSamples,16);
    assert.equal(s.cpuRenderMs.p50,4);
    assert.equal(s.over33Ms,0);
    f.frame(1000,5);s=f.profiler.snapshot();
    assert.equal(s.frames,33);
    assert.equal(s.over33Ms,0,'idle gap excluded from continuous pacing');
    f.frame(50,6);s=f.profiler.snapshot();
    assert.equal(s.over33Ms,1);
    assert.ok(s.framePacingMs.p95>=20);
    assert.match(s.caveat,/not GPU time/);
    f.profiler.stop();f.frame();assert.equal(f.profiler.snapshot().frames,34);
    f.profiler.start();assert.equal(f.profiler.snapshot().frames,0);
    f.profiler.dispose();
});
test('stopping and restarting never accumulates Cesium listeners; invalid capacity is rejected',()=>{
    for(const cap of [0,15,601,NaN,2.5])assert.throws(()=>fixture(cap));
    const f=fixture();
    for(let i=0;i<10;i++){
        f.profiler.start();f.profiler.start();
        assert.equal(f.preRender.listeners.size,1);assert.equal(f.postRender.listeners.size,1);
        f.profiler.stop();f.profiler.stop();
        assert.equal(f.preRender.listeners.size,0);assert.equal(f.postRender.listeners.size,0);
    }
    f.profiler.dispose();
});

test('continuous flight reports long stutters while background time is excluded',()=>{
    const preRender=new Event(),postRender=new Event();
    let time=0,foreground=true,continuous=true;
    const profiler=create({scene:{preRender,postRender}}, {now:()=>time,
        isContinuous:()=>continuous,isForeground:()=>foreground});
    const frame=(gap,duration)=>{time+=gap;preRender.fire();time+=duration;postRender.fire();};
    profiler.start();frame(16,4);frame(500,320);
    let status=profiler.snapshot();
    assert.equal(status.framePacingMs.max,504,'500 ms in-flight hitch is not hidden as idle time');
    assert.equal(status.cpuRenderMs.max,320,'a slow actual render is always measured');
    assert.equal(status.over100Ms,1);
    foreground=false;frame(1000,4);foreground=true;frame(1000,4);
    assert.equal(profiler.snapshot().over100Ms,1,'background/resume does not look like a flight hitch');
    continuous=false;frame(2000,4);
    assert.equal(profiler.snapshot().over100Ms,1,'idle map time is still excluded');
    profiler.dispose();
});

test('opt-in integration timing is bounded, stops recording, and resets across sessions',()=>{
    const f=fixture();let calls=0;const integrate=dt=>{assert.equal(dt,1/120);calls++;f.setTime(calls*2);return 42;};
    assert.equal(f.profiler.measurePhysicsStep(integrate,1/120),42);
    assert.equal(f.profiler.snapshot().physicsStep.count,0);
    f.profiler.start();for(let i=0;i<40;i++)f.profiler.measurePhysicsStep(integrate,1/120);
    let s=f.profiler.snapshot().physicsStep;assert.equal(s.count,40);assert.equal(s.samples,16);assert.equal(s.totalMs,80);assert.equal(s.p95Ms,2);
    f.profiler.stop();f.profiler.measurePhysicsStep(integrate,1/120);assert.equal(f.profiler.snapshot().physicsStep.count,40);
    f.profiler.start();assert.equal(f.profiler.snapshot().physicsStep.count,0);f.profiler.dispose();
});


test('FPS uses actual frame intervals and reports idle age rather than inventing a rate',()=>{
    const f=fixture();f.profiler.start();
    assert.equal(f.profiler.snapshot().renderFps,null);
    f.frame(16,4);f.frame(16,4);f.frame(16,4);
    assert.equal(f.profiler.snapshot().renderFps,50);
    f.setTime(3000);
    assert.ok(f.profiler.snapshot().frameAgeMs>1500);
    f.profiler.stop();
    assert.equal(f.preRender.listeners.size,0);assert.equal(f.postRender.listeners.size,0);
});


test('extended diagnostics separate observed update, render and animation cadence, then release observers',()=>{
    let time=0,id=0,foreground=true;
    const callbacks=new Map(),preUpdate=new Event(),postUpdate=new Event(),preRender=new Event(),postRender=new Event();
    const gl={getExtension:n=>n==='WEBGL_debug_renderer_info'?{UNMASKED_VENDOR_WEBGL:1,UNMASKED_RENDERER_WEBGL:2}:null,
        getParameter:n=>({1:'Test GPU vendor',2:'Test GPU renderer',3:'WebGL 2.0'})[n],VERSION:3,drawingBufferWidth:1920,drawingBufferHeight:1080};
    const scene={preUpdate,postUpdate,preRender,postRender,canvas:{width:1920,height:1080,clientWidth:960,clientHeight:540}};
    const viewer={scene,resolutionScale:1};
    const observedGaps=[];
    const p=create(viewer,{capacity:16,now:()=>time,gpuContext:()=>gl,isForeground:()=>foreground,onAnimationGap:gap=>observedGaps.push(gap),
        requestFrame:cb=>{callbacks.set(++id,cb);return id;},cancelFrame:key=>callbacks.delete(key),
        resources:()=>({terrainProvider:'BKG DGM5'})});
    const frame=stamp=>{const [key,cb]=callbacks.entries().next().value;callbacks.delete(key);cb(stamp);};
    p.start();p.recordTerrainProgress(3);time=5;p.recordTerrainProgress(7);
    preUpdate.fire();time+=6;postUpdate.fire();time+=2;preRender.fire();time+=4;postRender.fire();
    time=30;p.recordTerrainProgress(0);
    for(let i=0;i<20;i++)frame(i*16.6667);
    const s=p.snapshot();
    assert.equal(s.cpuUpdateMs.p95,6);assert.equal(s.cpuBetweenUpdateAndRenderMs.p95,2);assert.equal(s.cpuRenderMs.p95,4);assert.equal(s.cpuSceneMs.p95,12);
    assert.equal(s.canvas.bufferWidth,1920);assert.equal(s.canvas.cssWidth,960);assert.equal(s.renderer.renderer,'Test GPU renderer');assert.equal(s.renderer.unmasked,true);
    assert.ok(Math.abs(s.animationCadence.medianHz-60)<.1);assert.equal(s.animationCadence.samples,16);assert.equal(observedGaps.length,19);assert.ok(observedGaps.every(g=>Math.abs(g-16.6667)<.001));
    assert.equal(s.terrainProvider,'BKG DGM5');assert.deepEqual(s.terrainStreaming,{pending:0,peak:7,activeMs:null,lastBatchMs:30,batches:1});
    foreground=false;frame(10000);foreground=true;frame(11000);assert.equal(observedGaps.length,19);assert.ok(Math.abs(p.snapshot().animationCadence.medianHz-60)<.1);
    p.stop();assert.equal(callbacks.size,0);assert.equal(preUpdate.listeners.size,0);assert.equal(postUpdate.listeners.size,0);
    p.start();assert.equal(p.snapshot().cpuSceneMs.samples,0);assert.equal(p.snapshot().terrainStreaming.batches,0);p.dispose();assert.equal(callbacks.size,0);
});

test('long-task metrics are opt-in, session bounded and distinguish unsupported engines',()=>{
    const scene={preRender:new Event(),postRender:new Event(),frameState:{commandList:[1,2,3]}};
    let observer;
    class Observer{
        static supportedEntryTypes=['longtask'];
        constructor(cb){this.cb=cb;observer=this;this.records=[];}
        observe(options){assert.deepEqual(options,{type:'longtask',buffered:false});}
        takeRecords(){return this.records.splice(0);}
        disconnect(){this.disconnected=true;}
    }
    const profiler=create({scene},{now:()=>100,Observer});
    assert.equal(profiler.snapshot().mainThreadLongTasks.supported,false);
    profiler.start();observer.records.push({startTime:90,duration:80},{startTime:110,duration:55},{startTime:180,duration:75});
    assert.deepEqual(profiler.snapshot().mainThreadLongTasks,{supported:true,count:2,totalMs:130,maxMs:75,recent:{0:{sequence:1,atMs:10,durationMs:55},1:{sequence:2,atMs:80,durationMs:75}}});
    assert.equal(profiler.snapshot().sceneCommands.count,3);
    for(let i=0;i<20;i++)observer.records.push({startTime:300+i*100,duration:50});
    const bounded=profiler.snapshot().mainThreadLongTasks;assert.equal(bounded.count,22);assert.equal(Object.keys(bounded.recent).length,16);assert.equal(Math.min(...Object.values(bounded.recent).map(x=>x.sequence)),7);
    profiler.stop();assert.equal(observer.disconnected,true);
    profiler.start();const reset=profiler.snapshot().mainThreadLongTasks;assert.equal(reset.count,0);assert.deepEqual(reset.recent,{});profiler.dispose();
});


test('benchmark can omit GPU queries while retaining CPU frame timing; next normal session restores GPU timing',()=>{
    const preRender=new Event(),postRender=new Event();let time=0,queries=0;
    const gl={getExtension(name){if(name==='EXT_disjoint_timer_query_webgl2')queries++;return null;}};
    const p=create({scene:{preRender,postRender}},{now:()=>time,gpuContext:()=>gl});
    assert.throws(()=>p.start({gpuTiming:'false'}),/Invalid GPU timing/);assert.equal(p.running,false);
    p.start({gpuTiming:false});for(let i=0;i<3;i++){time+=16;preRender.fire();time+=4;postRender.fire();}
    const snapshot=p.snapshot();assert.equal(queries,0);assert.equal(snapshot.gpuRenderMs.enabled,false);assert.equal(snapshot.gpuRenderMs.samples,0);
    assert.equal(snapshot.cpuRenderMs.p50,4);assert.equal(snapshot.renderFps,50);
    p.stop();p.start();assert.equal(queries,1);assert.equal(p.snapshot().gpuRenderMs.enabled,true);p.dispose();
});

test('scene profiler forwards scoped infrastructure snapshots without collecting them per frame',()=>{
    const preRender=new Event(),postRender=new Event();let reads=0;
    const p=create({scene:{preRender,postRender}},{resources:()=>{reads++;return {infrastructure:{obstacleModels:{ready:2,gpuMs:null}},radioRenderer:{monitorEnabled:true,sceneryContinuation:{started:2}}};}});
    try{p.start();preRender.fire();postRender.fire();assert.equal(reads,0);
        const snapshot=p.snapshot();assert.deepEqual(snapshot.infrastructure,{obstacleModels:{ready:2,gpuMs:null}});
        assert.deepEqual(snapshot.radioRenderer,{monitorEnabled:true,sceneryContinuation:{started:2}});assert.equal(reads,1);
    }finally{p.dispose();}
});

test('coarse physics profiling keeps step timing but skips phase timers',()=>{
    const f=fixture();f.profiler.start({physicsPhases:false});
    assert.equal(f.profiler.detailedPhysics,false);
    f.profiler.measurePhysicsStep(()=>f.profiler.measurePhysicsPhase('terrain',()=>f.setTime(3)),1/120);
    let s=f.profiler.snapshot();assert.equal(s.physicsStep.count,1);assert.equal(s.physicsStep.totalMs,3);assert.deepEqual(s.physicsPhases,{});
    f.profiler.stop();f.profiler.start();assert.equal(f.profiler.detailedPhysics,true);
    f.profiler.measurePhysicsPhase('terrain',()=>f.setTime(6));assert.equal(f.profiler.snapshot().physicsPhases.terrain.count,1);f.profiler.dispose();
});

test('diagnostic collection measures its own resource and command work and resets between recordings',()=>{
    const preRender=new Event(),postRender=new Event();let time=0;
    const scene={preRender,postRender,frameState:{commandList:Array.from({length:8200},()=>({pass:1}))}};
    const profiler=create({scene},{now:()=>time,resources:()=>{time+=2;return {};}});
    profiler.start();const a=profiler.snapshot(),b=profiler.snapshot();
    assert.equal(a.sceneCommands.observedPasses['1'],8192);assert.equal(a.sceneCommands.passScanTruncated,true);
    assert.equal(a.diagnosticCollection.count,1);assert.equal(a.diagnosticCollection.resourceMs,2);
    assert.equal(b.diagnosticCollection.count,2);assert.equal(b.diagnosticCollection.totalMs,4);
    profiler.stop();profiler.start();assert.equal(profiler.snapshot().diagnosticCollection.count,1);profiler.dispose();
});

test('actual draw submissions are sampled without changing commands and restore the context method',()=>{
    const f=fixture(),calls=[];const original=function(...args){calls.push(args);return 123;};
    f.scene.context=Object.create({draw:original});f.profiler.start();
    const program={},vao={},command={pass:6,shaderProgram:program,vertexArray:vao};
    f.preRender.fire();assert.notEqual(f.scene.context.draw,original);
    assert.equal(f.scene.context.draw(command),123);f.scene.context.draw(command);f.scene.context.draw({...command,pass:2,shaderProgram:{}});
    f.postRender.fire();assert.equal(f.scene.context.draw,original);assert.equal(Object.hasOwn(f.scene.context,'draw'),false);
    const s=f.profiler.snapshot().sceneCommands.executedSample;
    assert.equal(s.sampledFrames,1);assert.deepEqual(s.latest,{frame:0,atMs:0,draws:3,programSwitches:2,vertexArraySwitches:1,passes:{2:1,6:2}});assert.equal(s.ageFrames,0);assert.equal(s.ageMs,0);assert.equal(calls.length,3);
    f.preRender.fire();assert.equal(f.scene.context.draw,original,'ordinary frames use the unwrapped context');f.postRender.fire();
    f.profiler.stop();f.profiler.start();f.preRender.fire();assert.notEqual(f.scene.context.draw,original);f.profiler.stop();assert.equal(f.scene.context.draw,original);
});

test('performance export separates MSAA selection and requested count from scene configuration',()=>{
    const scene={msaaSamples:2};
    const profiler=create({scene,resolutionScale:.85},{resources:()=>({flightMsaa:{msaaMode:'x4',requestedMsaaSamples:4}})});
    assert.deepEqual(profiler.snapshot().graphicsRaster,{resolutionScale:.85,msaaMode:'x4',requestedMsaaSamples:4,msaaSamples:2});
});

test('continuous hitch evidence timestamps individual intervals and never duplicates rolling maxima',()=>{
    const scene={preRender:new Event(),postRender:new Event(),context:{draw(){}}};
    let t=0,active=true,step=0,queries=0;
    const profiler=create({scene},{now:()=>t,isContinuous:()=>active,
        hitchContext:({start,end})=>{queries++;return {step,apertureRevision:2,gpuProbes:{ms:end-start>500?100:0,calls:end-start>500?1:0}};}});
    function frame(at,cpu=4){step++;t=at;scene.preRender.fire();t+=cpu;scene.postRender.fire();}
    profiler.start();frame(0,875);frame(900);
    for(let i=1;i<=6;i++)frame(900+i*20);
    const first=profiler.snapshot().frameHitches;
    assert.equal(first.count,1);assert.equal(queries,1);assert.equal(first.peak.gapMs,900);
    assert.equal(first.peak.renderMs,875);assert.equal(first.peak.atMs,0);
    assert.equal(first.peak.endStep,2);assert.deepEqual(first.peak.gpuProbes,{ms:100,calls:1});assert.equal(first.peak.drawSampled,true);
    frame(1100);const second=profiler.snapshot().frameHitches;
    assert.equal(second.recent[1].sincePreviousMs,1020);
    assert.equal(second.recent[1].drawSampled,false);
    assert.equal(profiler.snapshot().frameHitches.count,2);
    active=false;frame(5000);active=true;frame(7000);
    assert.equal(profiler.snapshot().frameHitches.count,2);
    for(let i=1;i<=12;i++){const start=7000+i*500;frame(start);for(let j=1;j<=5;j++)frame(start+j*20);}
    assert.equal(Object.keys(profiler.snapshot().frameHitches.recent).length,8);
    assert.equal(first.recent[0].sequence,1);
    profiler.stop();profiler.start();assert.equal(profiler.snapshot().frameHitches.count,0);
    profiler.dispose();
});

test('absolute stall totals survive ring rollover and separate first turn, return and paused intervals',()=>{
    const scene={preRender:new Event(),postRender:new Event(),context:{draw(){}}};
    let t=0,active=true,stage='speed-curve';
    const p=create({scene},{capacity:16,now:()=>t,isContinuous:()=>active,flightStage:()=>stage,
        hitchContext:()=>({gpuProbes:{ms:160,calls:1},horizontalSpeed:49,pendingTerrain:5})});
    function frame(at){t=at;scene.preRender.fire();t+=5;scene.postRender.fire();}
    p.start();frame(0);frame(250);const before=p.snapshot().frameStalls;
    stage='speed-reverse';frame(500);
    for(let i=1;i<=21;i++)frame(500+i*250);
    active=false;frame(7500);active=true;frame(9000);
    const stats=p.snapshot().frameStalls;
    assert.equal(stats.total.over200Ms,23);assert.equal(stats.firstTurn.over100Ms,2);
    assert.equal(stats.reverse.over100Ms,21);assert.equal(stats.total.excessOver100Ms,23*150);
    assert.equal(stats.total.probeDominant,23);assert.equal(stats.total.pendingTerrain,23);
    assert.equal(stats.total.fastLongGaps,23);assert.equal(stats.total.afterSnapshot,1);
    assert.equal(before.total.over200Ms,1);p.stop();p.start();assert.equal(p.snapshot().frameStalls.total.intervals,0);
    p.dispose();
});

test('long gap partitions previous render, next scene preparation and other wall time without inventing missing intervals',()=>{
    const scene={preRender:new Event(),postRender:new Event(),preUpdate:new Event(),postUpdate:new Event(),context:{draw(){}}};
    let t=0;
    const p=create({scene},{now:()=>t,isContinuous:()=>true});
    p.start();scene.preUpdate.fire();scene.postUpdate.fire();scene.preRender.fire();t=20;scene.postRender.fire();
    t=40;scene.preUpdate.fire();t=190;scene.postUpdate.fire();t=220;scene.preRender.fire();t=230;scene.postRender.fire();
    const h=p.snapshot().frameHitches.peak;
    assert.equal(h.renderMs,20);assert.equal(h.preparationMs,180);assert.equal(h.updateMs,150);assert.equal(h.outsideSceneMs,20);
    assert.equal(p.snapshot().frameStalls.total.scenePreparationDominant,1);
    t=450;scene.preRender.fire();t=460;scene.postRender.fire();
    assert.equal(p.snapshot().frameHitches.recent[1].preparationMs,null);
    assert.equal(p.snapshot().frameStalls.total.unknownScenePartition,1);
    p.dispose();
});

test('post-reversal small hitches and cadence remain visible independently of turn and long stalls',()=>{
    const scene={preRender:new Event(),postRender:new Event(),context:{draw(){}}};
    let t=0,stage='speed-reverse',active=true;
    const p=create({scene},{now:()=>t,isContinuous:()=>active,flightStage:()=>stage});
    const frame=at=>{t=at;scene.preRender.fire();t+=2;scene.postRender.fire();};
    p.start();frame(0);for(let i=10;i<=100;i+=10)frame(i);
    frame(160);
    stage='speed-west';frame(170);
    // 25-ms hitches are below the old 33.34-ms event threshold.
    for(let i=180;i<=5000;i+=10){
        if([1000,2000,4000].includes(i)){frame(i+15);i+=20;}
        else frame(i);
    }
    const stats=p.snapshot().frameStalls;
    assert.equal(stats.reverse.over50Ms,1);
    assert.equal(stats.afterReverse.over20Ms,3);
    assert.equal(stats.afterReverse.over33Ms,0);
    assert.equal(stats.afterReverse.microHitches,3);
    assert.equal(stats.afterReverse.microCadenceNear1s,1);
    assert.equal(stats.afterReverse.microCadenceNear2s,1);
    assert.equal(stats.afterReverse.over100Ms,0);
    active=false;frame(7000);active=true;frame(9000);frame(9025);
    assert.equal(p.snapshot().frameStalls.afterReverse.microCadenceNear2s,1);
    p.stop();p.start();assert.equal(p.snapshot().frameStalls.afterReverse.over20Ms,0);
    p.dispose();
});

test('renderer visibility is sticky within a pass and resets only on a fresh measurement',()=>{
    const scene={preRender:new Event(),postRender:new Event()},target=new EventTarget();
    let visible=true,time=0;
    const profiler=create({scene},{isForeground:()=>visible,visibilityTarget:target,now:()=>time,Observer:null});
    const frame=()=>{time+=16;scene.preRender.fire();time+=4;scene.postRender.fire();};
    try{
        profiler.start();frame();frame();
        assert.deepEqual(profiler.snapshot().rendererVisibility,{visible:true,hiddenTransitions:0});
        visible=false;target.dispatchEvent(new globalThis.Event('visibilitychange'));
        time+=2000;visible=true;target.dispatchEvent(new globalThis.Event('visibilitychange'));
        frame();assert.deepEqual(profiler.snapshot().rendererVisibility,{visible:true,hiddenTransitions:1});
        assert.equal(profiler.snapshot().frameStalls.total.over100Ms,0,'hidden time is not presented as render stall');
        profiler.stop();assert.deepEqual(profiler.visibilityStatus(),{visible:true,hiddenTransitions:1});
        visible=false;target.dispatchEvent(new globalThis.Event('visibilitychange'));
        assert.deepEqual(profiler.visibilityStatus(),{visible:false,hiddenTransitions:1});
        profiler.start();assert.deepEqual(profiler.snapshot().rendererVisibility,{visible:false,hiddenTransitions:1});
        visible=true;target.dispatchEvent(new globalThis.Event('visibilitychange'));profiler.stop();
        profiler.start();assert.deepEqual(profiler.snapshot().rendererVisibility,{visible:true,hiddenTransitions:0});
    }finally{profiler.dispose();}
});

test('native render work correlates previous frame count changes with phase-specific long gaps',()=>{
    let time=0,stage='speed-curve',commands=10,continuous=true;
    const scene={preRender:new Event(),postRender:new Event()};
    const p=create({scene},{now:()=>time,isContinuous:()=>continuous,
        flightStage:()=>stage,nativeRenderCounters:()=>({buildings:{tiles:2,commands,triangles:null}})});
    const frame=(at)=>{time=at;scene.preRender.fire();time+=4;scene.postRender.fire();};
    try{
        p.start();
        frame(0);commands=20;frame(16);stage='speed-reverse';frame(150);stage='speed-west';commands=25;frame(166);frame(300);
        let work=p.snapshot().nativeRenderWork;
        assert.equal(work.total.frames,5);
        assert.equal(work.total.changedFrames,2);
        assert.equal(work.total.layers.buildings.commands.peak,25);
        assert.equal(work.total.layers.buildings.commands.positiveDelta,15);
        assert.equal(work.total.layers.buildings.triangles.samples,0);
        assert.equal(work.firstTurn.longGapsAfterChange,1);
        assert.equal(work.afterReverse.longGapsAfterChange,1);
        continuous=false;frame(500);commands=100;continuous=true;frame(600);
        work=p.snapshot().nativeRenderWork;
        assert.equal(work.total.changedFrames,2,'no comparison across pause');
        p.stop();p.start();assert.equal(p.snapshot().nativeRenderWork.total.frames,0);
    }finally{p.dispose();}
});

test('native frame counters rotate two buffers and restart phase aggregation on reset',()=>{
    let time=0,count=0;
    const buffers=new Set(),scene={preRender:new Event(),postRender:new Event()};
    const p=create({scene},{now:()=>time,isContinuous:()=>true,flightStage:()=>'speed-reverse',
        nativeRenderCounters:out=>{buffers.add(out);out.buildings??={};out.buildings.tiles=++count;return out;}});
    const frame=()=>{time+=20;scene.preRender.fire();time+=3;scene.postRender.fire();};
    try{
        p.start();for(let i=0;i<20;i++)frame();
        assert.equal(buffers.size,2);
        assert.equal(p.snapshot().nativeRenderWork.reverse.changedFrames,19);
        p.stop();p.start();frame();frame();
        assert.equal(p.snapshot().nativeRenderWork.reverse.changedFrames,1);
    }finally{p.dispose();}
});
