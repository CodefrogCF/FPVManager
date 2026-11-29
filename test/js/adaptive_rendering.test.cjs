'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdaptive,adaptiveConfiguration,adaptiveOverrides}=require('../../web/core/scene_performance.js');
function harness(config={}){
    let clock=0;const changes=[];
    const policy=createAdaptive({now:()=>clock,apply:(level,cfg)=>changes.push({level,cfg,clock})});
    policy.configure({adaptiveRendering:true,...config});
    return {policy,changes,advance(ms,duration,options={}){
        const end=clock+duration;
        while(clock+ms<=end){clock+=ms;policy.observe(clock,options);}
    },skip(ms){clock+=ms;}};
}
test('three slow windows degrade one level; five fast windows recover without oscillation',()=>{
    const f=harness();f.advance(40,5900);assert.equal(f.policy.level(),0);
    f.advance(40,400);assert.equal(f.policy.level(),1);assert.equal(f.policy.snapshot().lastAdjustment,'sustained-load');
    f.advance(40,6300);assert.equal(f.policy.level(),2);
    f.advance(8.33,8000);assert.equal(f.policy.level(),2);
    f.advance(8.33,4400);assert.equal(f.policy.level(),1);assert.equal(f.policy.snapshot().lastAdjustment,'recovery');
    f.advance(8.33,10300);assert.equal(f.policy.level(),0);
    assert.deepEqual(f.changes.map(c=>c.level),[0,1,2,1,0]);
    for(let i=1;i<f.changes.length;i++)assert.ok(f.changes[i].clock-f.changes[i-1].clock>=6000);
});
test('short loading spikes and pauses do not degrade; persistent loading still permits adjustment',()=>{
    const f=harness();f.advance(50,4000,{loading:true});assert.equal(f.policy.level(),0);
    f.advance(8.33,8000);assert.equal(f.policy.level(),0);
    f.policy.suspend();f.skip(100000);f.advance(8.33,4000);assert.equal(f.policy.level(),0);
    f.advance(50,16000,{loading:true});assert.ok(f.policy.level()>=1);
    f.policy.configure({adaptiveRendering:false});assert.equal(f.policy.level(),0);
    f.advance(50,30000);assert.equal(f.policy.level(),0);assert.equal(f.policy.snapshot().reason,'disabled');
});
test('stable observed cadence and explicit render caps constrain the target, but slower load cannot erase faster evidence',()=>{
    const f=harness({adaptiveTargetFps:120});for(let i=0;i<32;i++)f.policy.noteCadence(1000/60);
    f.advance(1000/60,10000);assert.equal(f.policy.snapshot().effectiveTargetFps,60);assert.equal(f.policy.level(),0);
    for(let i=0;i<32;i++)f.policy.noteCadence(1000/120);
    f.advance(40,6500);assert.equal(f.policy.snapshot().effectiveTargetFps,120);assert.equal(f.policy.level(),1);
    for(let i=0;i<32;i++)f.policy.noteCadence(1000/60);
    f.advance(1000/60,6500,{frameCap:60});assert.equal(f.policy.snapshot().effectiveTargetFps,60);
    assert.equal(f.policy.snapshot().cadenceHz>100,true);
});
test('frame interruptions trigger degradation even with fast median frame time',()=>{
    const f=harness();for(let i=0;i<20;i++){f.advance(8,160);f.advance(90,270);}
    assert.ok(f.policy.level()>0);assert.ok(f.policy.snapshot().p50Ms<16.7);assert.ok(f.policy.snapshot().p95Ms>30);
});
test('quality limits avoid futile further adjustments and defaults are opt-in',()=>{
    const f=harness();f.advance(45,30000,{maxLevel:2});assert.equal(f.policy.level(),2);
    assert.equal(f.policy.snapshot().reason,'quality-limit');assert.equal(f.policy.snapshot().changes,2);
    assert.equal(adaptiveConfiguration().enabled,false);
    for(const value of [{adaptiveRendering:1},{adaptiveTargetFps:75},{adaptiveMaxStructuresSse:100},{adaptiveMinRenderScale:.1}])assert.throws(()=>adaptiveConfiguration(value));
});
test('collision locks protect native SSE and terrain-dependent resolution; user limits are respected',()=>{
    const cfg=adaptiveConfiguration({adaptiveRendering:true,adaptiveMaxStructuresSse:40,adaptiveMinRenderScale:.45});
    const baseline={baselineSse:24,baselineScale:.5};
    let r=adaptiveOverrides(4,cfg,baseline);
    assert.equal(r.structuresSse,24);assert.equal(r.renderScale,.5);assert.equal(r.depthCollisionLocked,true);assert.equal(r.maxLevel,2);
    r=adaptiveOverrides(4,cfg,{...baseline,depthCollision:false});assert.equal(r.structuresSse,40);assert.equal(r.renderScale,.5);assert.equal(r.maxLevel,3);
    r=adaptiveOverrides(4,cfg,{...baseline,depthCollision:false,terrainCollision:false});assert.equal(r.structuresSse,40);assert.equal(r.renderScale,.45);assert.equal(r.maxLevel,4);
    r=adaptiveOverrides(0,cfg,{...baseline,depthCollision:false,terrainCollision:false});assert.equal(r.structuresSse,24);assert.equal(r.renderScale,.5);assert.equal(r.discoveryPressure,0);assert.equal(r.obstaclePressure,0);
    r=adaptiveOverrides(4,cfg,{baselineSse:52,baselineScale:.4,depthCollision:false,terrainCollision:false});assert.equal(r.structuresSse,52);assert.equal(r.renderScale,.4);assert.equal(r.maxLevel,2);
});
