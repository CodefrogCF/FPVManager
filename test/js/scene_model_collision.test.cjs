'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {FPVSceneModelCollision}=require('../../web/features/scene/scene_environment.js');
function fixture({top=130,ground=100,models=true,supported=true,cost=0,postRender=true,residencySignature=()=>null,nativeShadow=null,terrainProgress,exclusionRevision,depthScopeEnabled,nativeDepthScope,highClearanceDepthScope}={}){
    let calls=0,time=1000,job=0,lastPoint=null;
    const timers=new Map(),listeners=new Set();
    const C={Cartographic:{fromDegrees:(longitude,latitude)=>({longitude,latitude})},SceneMode:{SCENE3D:3}};
    const viewer={scene:{mode:3,sampleHeightSupported:supported,
        sampleHeight:point=>{calls++;time+=cost;lastPoint=point;return top;},globe:{getHeight:()=>ground}}};
    if(postRender)viewer.scene.postRender={addEventListener:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}};
    const probe=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>models,now:()=>time,residencySignature,nativeShadow,terrainProgress,exclusionRevision,depthScopeEnabled,nativeDepthScope,highClearanceDepthScope,
        setTimer:fn=>{timers.set(++job,fn);return job;},clearTimer:id=>timers.delete(id)});
    const a={latitude:46.8,longitude:8.2,height:130},b={...a,longitude:8.200001};
    const render=()=>{for(const listener of listeners)listener();};
    const flush=()=>{render();for(const [id,fn] of [...timers]){timers.delete(id);fn();}};
    return {probe,a,b,viewer,render,flush,timers,listeners,attempts:()=>calls,
        lastPoint:()=>lastPoint,advance:ms=>{time+=ms}};
}

test('rendered model collision only consumes cached depth and coalesces sweeps after the visible frame',()=>{
    const f=fixture();assert.equal(f.probe.collision(f.a,f.b),false);f.flush();assert.equal(f.attempts(),0);
    assert.throws(()=>f.probe.setEnabled('true'),/Invalid/);f.probe.setEnabled(true);
    for(let i=0;i<1000;i++)assert.equal(f.probe.collision(f.a,f.b),false);
    assert.equal(f.attempts(),0,'no GPU readback inside the simulation');
    assert.equal(f.timers.size,0,'waits until the visible frame finishes');
    f.render();assert.equal(f.attempts(),0);assert.equal(f.timers.size,1);
    f.flush();assert.equal(f.attempts(),1);assert.equal(f.probe.collision(f.a,f.b),'model');
    assert.equal(f.probe.collision(f.a,{...f.b,height:130.1}),false,
        'one uncertain contact per probe cannot repeatedly brake every escape step');
    assert.equal(f.probe.collision({...f.a,height:145},{...f.b,height:145}),false);
    assert.equal(f.probe.collision(f.a,{...f.b,longitude:8.22}),false,'large jumps cannot borrow a cached roof');
    f.probe.dispose();assert.equal(f.listeners.size,0);assert.equal(f.probe.collision(f.a,f.b),false);
});

test('unsupported depth, unloaded layers, terrain-only positions and 2D mode fail open',()=>{
    for(const options of [{supported:false},{models:false},{top:100}]){
        const f=fixture(options);f.probe.setEnabled(true);f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.probe.collision(f.a,f.b),false);f.probe.dispose();
    }
    const f=fixture();f.probe.setEnabled(true);f.viewer.scene.mode=2;
    assert.equal(f.probe.collision(f.a,f.b),false);f.flush();assert.equal(f.attempts(),0);
    f.viewer.scene.mode=3;f.viewer.scene.sampleHeight=()=>{throw Error('depth unavailable');};
    f.probe.collision(f.a,f.b);assert.doesNotThrow(f.flush);assert.equal(f.probe.collision(f.a,f.b),false);
    f.probe.dispose();
});

test('cached deck top stays collidable and the space beneath a bridge stays clear',()=>{
    const f=fixture({top:140,ground:100});f.probe.setEnabled(true);
    let rays=0;f.viewer.scene.pickFromRay=()=>{rays++;throw Error('must not raycast during flight');};
    const from={...f.a,height:113},to={...f.b,height:113};
    f.probe.collision(from,to);f.flush();
    for(let i=0;i<1000;i++)assert.equal(f.probe.collision(from,to),false);
    assert.equal(f.probe.collision({...from,height:139.5},{...to,height:139.5}),'model');
    assert.equal(rays,0);assert.equal(f.attempts(),1);
    f.advance(351);f.probe.collision(from,to);assert.equal(f.attempts(),1);f.flush();assert.equal(f.attempts(),2);
    assert.equal(f.probe.status().approximate,true);f.probe.dispose();
});

test('slow GPU probe preserves adaptive cooldown and cannot supply stale or distant roof heights',()=>{
    const f=fixture({top:140,cost:75});f.probe.setEnabled(true);
    const a={...f.a,height:139.5},below={...a,height:113};
    f.probe.collision(below,below);f.flush();assert.equal(f.probe.collision(below,below),false);
    f.advance(400);f.probe.collision(below,below);f.flush();assert.equal(f.attempts(),1,'75 ms query imposes 900 ms cooldown');
    assert.equal(f.probe.collision(a,{...a,longitude:a.longitude+.00003}),false,'cannot spread a roof two metres sideways');
    f.advance(200);assert.equal(f.probe.collision(a,a),false,'cached result expires after 500 ms');
    f.flush();assert.equal(f.attempts(),1);
    f.advance(400);assert.equal(f.probe.collision(a,a),false);f.flush();assert.equal(f.attempts(),2);
    assert.equal(f.probe.collision(a,a),'model');assert.equal(f.probe.status().lastSampleMs,75);f.probe.dispose();
});

test('latest pending position wins; disabling or disposing cancels deferred probes',()=>{
    const f=fixture();f.probe.setEnabled(true);f.probe.collision(f.a,f.b);f.render();
    const latest={...f.b,longitude:8.20002};f.probe.collision(latest,latest);f.flush();
    assert.deepEqual(f.lastPoint(),{latitude:latest.latitude,longitude:latest.longitude});
    assert.equal(f.probe.collision(f.a,f.a),false);assert.equal(f.probe.collision(latest,latest),'model');
    f.advance(400);f.probe.collision(latest,latest);f.render();f.probe.setEnabled(false);f.flush();
    assert.equal(f.attempts(),1);assert.equal(f.probe.collision(latest,latest),false);
    f.probe.setEnabled(true);f.probe.collision(latest,latest);f.render();f.probe.dispose();f.flush();assert.equal(f.attempts(),1);
});

test('minimal scenes also defer depth queries instead of falling back to synchronous sampling',()=>{
    const f=fixture({postRender:false});f.probe.setEnabled(true);
    f.probe.collision(f.a,f.b);assert.equal(f.attempts(),0);assert.equal(f.timers.size,1);
    f.flush();assert.equal(f.attempts(),1);assert.equal(f.probe.collision(f.a,f.b),'model');f.probe.dispose();
});


test('line-of-sight and Fresnel entities are excluded from model collision height probes',()=>{
    const f=fixture({top:145});
    const line={id:'signal-ray-0'},fresnel={id:'signal-envelope-0'},station={id:'live-radio-ground-station'};
    const physical={id:'real-model'};
    const dataSources=[
        {fpvVisualOnly:true,entities:{values:[line,fresnel]}},
        {fpvVisualOnly:true,entities:{values:[station]}},
        {fpvVisualOnly:false,entities:{values:[physical]}}
    ];
    // Cesium's DataSourceCollection API has length/get(index), no .values.
    f.viewer.dataSources={length:dataSources.length,get:index=>dataSources[index]};
    let sampled=false;
    f.viewer.scene.sampleHeight=(_point,excluded,width)=>{
        sampled=true;
        assert.equal(width,.5);
        assert.deepEqual(excluded,[line,fresnel,station]);
        assert.ok(!excluded.includes(physical));
        // Without exclusion the visual-only 145 m beam would look collidable.
        return excluded.includes(line) ? 100 : 145;
    };
    f.probe.setEnabled(true);
    const path={...f.a,height:145};
    f.probe.collision(path,path);f.flush();
    assert.equal(sampled,true);
    assert.equal(f.probe.collision(path,path),false,'radio line must not brake the drone');
    // 100 km/h is about 0.46 m per 60-Hz physics step. The radio beam
    // must not turn any of these otherwise clear sweeps into a hard stop.
    for(let i=0;i<60;i++){
        const a={...path,longitude:path.longitude+i*.46/75000};
        const b={...a,longitude:a.longitude+.46/75000};
        assert.equal(f.probe.collision(a,b),false);
    }
    f.probe.dispose();
});

test('collision profiler counts actual scheduled depth reads and resets without changing cache',()=>{
    const f=fixture({cost:75});f.probe.setEnabled(true);
    try{
        assert.equal(f.probe.diagnostics(),null);f.probe.setDiagnosticsEnabled(true);
        for(let i=0;i<10;i++)f.probe.collision(f.a,f.b);
        assert.equal(f.probe.diagnostics().pickAttempts,0);f.flush();
        const d=f.probe.diagnostics();assert.equal(d.queries,10);assert.equal(d.pickAttempts,1);assert.equal(d.pickMs,75);
        f.probe.setDiagnosticsEnabled(false);assert.equal(f.probe.diagnostics(),null);
        f.probe.setDiagnosticsEnabled(true);assert.equal(f.probe.diagnostics().pickAttempts,0);assert.equal(f.probe.diagnostics().cached,true);
    }finally{f.probe.dispose();}
});

 test('exact stationary reuse stays within original freshness and invalidates on changed content',()=>{
    let signature='tile-a';const f=fixture({top:140,residencySignature:()=>signature});f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
    const below={...f.a,height:113};f.probe.collision(below,below);f.flush();assert.equal(f.attempts(),1);
    f.advance(351);f.probe.collision(below,below);f.flush();assert.equal(f.attempts(),1);
    assert.equal(f.probe.diagnostics().coherentProbeReuses,1);
    f.advance(150);signature='tile-b';f.probe.collision(below,below);f.flush();assert.equal(f.attempts(),2);
    assert.equal(f.probe.diagnostics().residencyInvalidations,1);f.probe.dispose();
});

test('scoped collision residency ignores distant replacements but not relevant changes or unknown bounds',()=>{
    const C=require('../../web/cesium/index.cjs');
    const {collisionTileScope}=require('../../web/features/scene/scene_environment.js');
    const point={longitude:8.2,latitude:46.8};
    const close={contentReady:true,content:{},boundingSphere:{center:C.Cartesian3.fromDegrees(8.2,46.8,2500),radius:2}};
    const far={contentReady:true,content:{},boundingSphere:{center:C.Cartesian3.fromDegrees(8.3,46.8,2500),radius:2}};
    const ids=new WeakMap();let n=0;const id=v=>{if(!ids.has(v))ids.set(v,++n);return ids.get(v);};
    const signature=()=>collisionTileScope(C,[close,far],point,id);
    const first=signature();assert.equal(first.scoped,true);assert.equal(first.ids.length,1);
    far.content={};assert.deepEqual(signature(),first);
    close.content={};assert.notDeepEqual(signature(),first);
    far.contentReady=false;assert.ok(signature());
    close.contentReady=false;assert.equal(signature(),null);
    close.contentReady=true;delete far.boundingSphere;assert.equal(signature(),null,'unknown bounds use conservative full selection');
});

test('an unknown residency invalidates a previously sampled contact rather than reusing it across a missing tile',()=>{
    let signature='loaded-bridge';const f=fixture({top:130,residencySignature:()=>signature});f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
    const below={...f.a,height:120};f.probe.collision(below,below);f.flush();assert.equal(f.attempts(),1);
    signature=null;assert.equal(f.probe.collision(f.a,f.a),false);assert.equal(f.probe.diagnostics().residencyInvalidations,1);f.probe.dispose();
});

test('nearby contact cannot borrow a depth sample across a quarantined or changed target tile',()=>{
    let boundary=8.200003;const f=fixture({top:130,residencySignature:p=>p.longitude<boundary?'tile-a':null});
    try{f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
        f.probe.collision(f.a,f.b);f.flush();assert.equal(f.probe.status().probe.residency,'selected-content-identity');
        const target={...f.b,longitude:8.200005};assert.equal(f.probe.collision(f.a,target),false);
        assert.equal(f.probe.diagnostics().targetResidencyInvalidations,1);assert.equal(f.probe.status().probe,null);
        f.flush();assert.equal(f.probe.status().probe.residency,'unknown');
        assert.equal(f.probe.status().completeGeometryCoverage,false);
        assert.equal(f.probe.collision(f.a,target),'model','fresh positive rendered depth at its own position remains usable');
    }finally{f.probe.dispose();}
});

test('unknown residency cannot transfer a fresh positive depth sample sideways or survive selection changes',()=>{
    let signature=null;const f=fixture({residencySignature:()=>signature});
    try{f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.probe.collision(f.a,f.a),false);assert.equal(f.probe.diagnostics().unknownSpatialReuseRejected,1);
        f.flush();assert.equal(f.probe.status().probe.residency,'unknown');signature='tile-a';
        assert.equal(f.probe.collision(f.a,f.a),false);assert.equal(f.probe.status().probe,null);
        f.flush();assert.equal(f.probe.status().probe.residency,'selected-content-identity');assert.equal(f.probe.collision(f.a,f.a),'model');
    }finally{f.probe.dispose();}
});


test('native CPU shadow is rate limited, diagnostic only and never changes the rendered collision decision',()=>{
    let calls=0,mode='sampled';const f=fixture({nativeShadow:()=>{calls++;if(mode==='error')throw Error('shadow failure');return {state:mode,nodes:3,triangles:2,hit:true,completeCoverage:false};}});
    try{
        f.probe.setEnabled(true);assert.equal(f.probe.collision(f.a,f.b),false);assert.equal(calls,0);
        f.probe.setDiagnosticsEnabled(true);
        assert.equal(f.probe.collision(f.a,f.b),false);assert.equal(calls,1);
        for(let i=0;i<100;i++)assert.equal(f.probe.collision(f.a,f.b),false);assert.equal(calls,1);
        f.flush();assert.equal(f.probe.collision(f.a,f.b),'model');assert.equal(calls,2,'positive depth contact also gets compared');
        let d=f.probe.diagnostics().nativeCpuShadow;assert.equal(d.cpuHits,2);assert.equal(d.bothContacts,1);assert.equal(d.cpuHitWithoutGpuContact,1);assert.equal(d.completeCoverage,false);
        mode='partial';f.advance(100);assert.equal(f.probe.collision(f.a,f.b),false);d=f.probe.diagnostics().nativeCpuShadow;assert.equal(d.partial,1);assert.equal(d.cpuHitWithoutGpuContact,1,'incomplete local scope is not a comparison');
        mode='error';f.advance(100);assert.equal(f.probe.collision(f.a,f.b),false);assert.equal(f.probe.diagnostics().nativeCpuShadow.errors,1);
        f.probe.setDiagnosticsEnabled(false);f.advance(200);const n=calls;f.probe.collision(f.a,f.b);assert.equal(calls,n);
    }finally{f.probe.dispose();}
});

function directionalFixture({probePolicy,mobileProbePacing,depthScopeEnabled,nativeBuildingSweep,hitDistance=2,rayCost=0,rayPlaneZ=null,sourceName='buildings',nativeShadow=null,nativeRayMayHit=()=>true}={}){
    const C=require('../../web/cesium/index.cjs');let time=1000,job=0,rays=0,depths=0,revision=0,selected=true,source=true,otherRevision=0;
    const timers=new Map(),listeners=new Set(),feature={content:{tile:{computedTransform:Array.from({length:16},(_,i)=>i%5===0?1:0)}}},excluded={};
    const a={longitude:8.2,latitude:46.8,height:130},origin=C.Cartesian3.fromDegrees(a.longitude,a.latitude,a.height),enu=C.Transforms.eastNorthUpToFixedFrame(origin);
    function pos(x,y=0,z=0){const c=C.Cartographic.fromCartesian(C.Matrix4.multiplyByPoint(enu,new C.Cartesian3(x,y,z),new C.Cartesian3()));return {longitude:C.Math.toDegrees(c.longitude),latitude:C.Math.toDegrees(c.latitude),height:c.height};}
    const viewer={scene:{mode:C.SceneMode.SCENE3D,sampleHeightSupported:true,globe:{getHeight:()=>100},sampleHeight:()=>{depths++;return 100;},
        pickFromRay(ray,exclusions,width){rays++;time+=rayCost;assert.ok(exclusions.includes(excluded));assert.equal(width,.1);
            let distance=hitDistance;
            if(rayPlaneZ!==null){
                const inv=C.Matrix4.inverseTransformation(enu,new C.Matrix4());
                const local=C.Matrix4.multiplyByPoint(inv,ray.origin,new C.Cartesian3());
                const dir=C.Matrix4.multiplyByPointAsVector(inv,ray.direction,new C.Cartesian3());
                distance=(rayPlaneZ-local.z)/dir.z;
                if(!Number.isFinite(distance)||distance<0)return undefined;
            }
            return {object:feature,position:C.Ray.getPoint(ray,distance)};},
        postRender:{addEventListener:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}}}};
    const probe=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>true,now:()=>time,exclusionRevision:()=>otherRevision,residencySignature:()=>String(otherRevision),
        probePolicy,mobileProbePacing,depthScopeEnabled,nativeBuildingSweep,nativeShadow,nativeRayMayHit,nativeRaySource:(f,requireSelected)=>f===feature&&source&&(!requireSelected||selected)?sourceName:false,nativeRayRevision:()=>revision,nativeRayExclusions:()=>[excluded],
        setTimer:fn=>{timers.set(++job,fn);return job;},clearTimer:id=>timers.delete(id)});
    probe.setEnabled(true);probe.setDiagnosticsEnabled(true);
    return {probe,pos,viewer,flush(){for(const f of listeners)f();for(const [id,f] of [...timers]){timers.delete(id);f();}},rays:()=>rays,depths:()=>depths,
        advance:v=>{time+=v;},unload:()=>{source=false;},deselect:()=>{selected=false;},replace:()=>{revision++;},unrelatedChange:()=>{otherRevision++;},transform:()=>{feature.content.tile.computedTransform[12]+=1;}};
}

test('directional native ray is deferred and positive contact is independent of unrelated depth residency',()=>{
    const f=directionalFixture();try{
        for(let i=0;i<100;i++)assert.equal(f.probe.collision(f.pos(0),f.pos(.1)),false);
        assert.equal(f.rays(),0);f.flush();assert.equal(f.rays(),1);assert.equal(f.depths(),0,'accepted directional hit needs no extra top read');
        assert.equal(f.probe.collision(f.pos(1),f.pos(1.2)),false,'hit is not a wall extending to unrelated positions');
        assert.equal(f.probe.collision(f.pos(1.9,1),f.pos(2.1,1)),false,'parallel flight beside hit is clear');
        assert.equal(f.probe.collision(f.pos(2.4),f.pos(2.1)),false,'reverse direction cannot borrow previous ray');
        f.unrelatedChange();assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),'model');
        assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),'model','confirmed contact blocks subsequent inward steps');
        assert.equal(f.probe.diagnostics().rayContacts,2);assert.equal(f.probe.diagnostics().rayHits,1);assert.equal(f.probe.diagnostics().rayBuildingContacts,2);
        assert.equal(f.probe.diagnostics().rayLatches,1);assert.equal(f.probe.diagnostics().rayHeldContacts,1);
    }finally{f.probe.dispose();}
});

test('directional cache invalidates on age, replaced geometry, unloaded content or selection changes',()=>{
    for(const invalidate of [f=>f.advance(501),f=>f.replace(),f=>f.unload(),f=>f.deselect(),f=>f.transform(),f=>f.probe.setEnabled(false)]){
        const f=directionalFixture();try{f.probe.collision(f.pos(0),f.pos(.1));f.flush();invalidate(f);
            assert.equal(f.probe.collision(f.pos(1.7),f.pos(2)),false);
        }finally{f.probe.dispose();}
    }
});

test('far directional result is not collidable; slow reads do not trigger immediate extra GPU work',()=>{
    for(const rayCost of [0,20]){
        const f=directionalFixture({hitDistance:30,rayCost});try{
            f.probe.collision(f.pos(0),f.pos(.1));f.flush();assert.equal(f.rays(),1);assert.equal(f.depths(),rayCost?0:1);
            assert.equal(f.probe.diagnostics().rayMisses,1);assert.equal(f.probe.collision(f.pos(29.8),f.pos(30)),false);
        }finally{f.probe.dispose();}
    }
});


for(const {sourceName,sign,label} of [
    {sourceName:'buildings',sign:-1,label:'roof from above'},
    {sourceName:'structures',sign:-1,label:'deck from above'},
    {sourceName:'structures',sign:1,label:'deck from below'}]){
    test(`confirmed ${label} contact persists under sustained thrust without additional GPU reads`,()=>{
        let shadowCalls=0;
        const f=directionalFixture({sourceName,rayPlaneZ:sign*2,nativeShadow:()=>{shadowCalls++;return {state:'unavailable',nodes:0,triangles:0};}});
        try{
            f.probe.collision(f.pos(0),f.pos(0,0,sign*.1));f.flush();
            // A new physics substep from the safe pose would enter the sphere.
            const from=f.pos(0,0,sign*1.699),to=f.pos(0,0,sign*1.701);
            assert.equal(f.probe.collision(from,to),'model');
            f.deselect(); // same ready content, camera selection changes
            for(let i=0;i<1200;i++){
                f.advance(1000/120);
                if(i===600)f.probe.setEnabled(true); // unrelated scene preference republish
                assert.equal(f.probe.collision(from,to),'model',`substep ${i}`);f.flush();
            }
            const d=f.probe.diagnostics();assert.equal(d.rayLatches,1);assert.equal(d.rayHeldContacts,1200);
            assert.equal(f.rays(),1);assert.equal(f.depths(),0);assert.ok(shadowCalls<=105,`shadow calls ${shadowCalls}`);
            assert.equal(f.probe.collision(from,f.pos(0,0,sign*1.5)),false,'reverse escape');
            assert.equal(f.probe.collision(from,f.pos(.1,0,sign*1.699)),false,'tangential escape');
            assert.equal(f.probe.collision(f.pos(1,0,sign*1.7),f.pos(1,0,sign*2.1)),false,'clear outside the point neighbourhood');
            assert.equal(f.probe.diagnostics().rayHeld,false);
        }finally{f.probe.dispose();}
    });
}

test('held contact releases on source unload, transform, replacement, disable or flight reset',()=>{
    for(const invalidate of [f=>f.unload(),f=>f.replace(),f=>f.transform(),f=>f.probe.setEnabled(false),f=>f.probe.resetContacts()]){
        const f=directionalFixture();try{
            f.probe.collision(f.pos(0),f.pos(.1));f.flush();
            assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),'model');f.advance(600);invalidate(f);
            assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),false);
            assert.equal(f.probe.diagnostics().rayHeld,false);
        }finally{f.probe.dispose();}
    }
});

test('positive directional contact is not erased by a later speculative miss during escape',()=>{
    const f=directionalFixture({rayPlaneZ:-2});try{
        f.probe.collision(f.pos(0),f.pos(0,0,-.1));f.flush();
        const from=f.pos(0,0,-1.7),into=f.pos(0,0,-1.71);
        assert.equal(f.probe.collision(from,into),'model');
        f.advance(600);assert.equal(f.probe.collision(from,f.pos(0,0,-1.6)),false);f.flush();
        assert.equal(f.probe.diagnostics().rayMisses,1);
        assert.equal(f.probe.collision(from,into),'model');
    }finally{f.probe.dispose();}
});

test('advanced fixed-step simulator cannot force through a previously confirmed roof or deck',async()=>{
    const {createSimulator}=require('../../web/features/flight/free_flight.js');
    for(const sign of [-1,1])for(const hz of [60,120,240]){
        const f=directionalFixture({sourceName:'structures',rayPlaneZ:sign*.31});
        const origin=f.pos(0),safe=f.pos(0,0,sign*.02);
        // Preconfirm a physical point as if the preceding deferred pick
        // completed while approaching it. Then run the real physics loop.
        f.probe.collision(origin,f.pos(0,0,sign*.1));f.flush();
        assert.equal(f.probe.collision(origin,safe),'model');
        const sim=createSimulator({sampleHeight:async()=>100,renderedHeight:()=>100,
            captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{},
            modeledCollision:(a,b)=>f.probe.collision(a,b),beginPhysicsFrame:()=>f.probe.beginPhysicsFrame(),endPhysicsFrame:()=>f.probe.endPhysicsFrame()});
        try{
            await sim.start({...origin,agl:30,physicsModel:'advanced',physicsStepHz:hz,flightMode:'gps'},new AbortController().signal);
            sim.vertical(sign);
            for(let i=0;i<360;i++){f.advance(1000/60);sim.tick(1/60);f.flush();}
            assert.ok(sign*(sim.status().height-130)<=.025,`penetration ${sign} ${hz}: ${sim.status().height}`);
            assert.ok(f.probe.diagnostics().rayHeldContacts>50);
            sim.vertical(-sign);
            for(let i=0;i<60;i++){f.advance(1000/60);sim.tick(1/60);f.flush();}
            assert.ok(sign*(sim.status().height-130)<-.2,`escape ${sign} ${hz}: ${sim.status().height}`);
        }finally{sim.stop();f.probe.dispose();}
    }
});


test('deferred roof and deck hits acquired during a real fixed-step approach remain solid under held input',async()=>{
    const {createSimulator}=require('../../web/features/flight/free_flight.js');
    for(const sign of [-1,1]){
        const f=directionalFixture({sourceName:'structures',rayPlaneZ:sign*2});
        const origin=f.pos(0);
        const sim=createSimulator({sampleHeight:async()=>100,renderedHeight:()=>100,
            captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{},
            modeledCollision:(a,b)=>f.probe.collision(a,b),beginPhysicsFrame:()=>f.probe.beginPhysicsFrame(),endPhysicsFrame:()=>f.probe.endPhysicsFrame()});
        try{
            await sim.start({...origin,agl:30,physicsModel:'advanced',physicsStepHz:120,flightMode:'gps'},new AbortController().signal);
            sim.vertical(sign);
            for(let i=0;i<600;i++){f.advance(1000/60);sim.tick(1/60);f.flush();}
            assert.ok(sign*(sim.status().height-130)<=1.701,`penetration ${sign}: ${sim.status().height}`);
            assert.ok(f.probe.diagnostics().rayHeldContacts>50);
        }finally{sim.stop();f.probe.dispose();}
    }
});

test('native CPU building contact is authoritative without depth support, diagnostic mode, or additional GPU probes',()=>{
    const C=require('../../web/cesium/index.cjs');let allowed=true,result={state:'partial',hit:true,nodes:3,triangles:2,durationMs:.1,contact:{key:'fixture-wall',triangle:4,signature:'vertices',world:{x:1,y:2,z:3}}};
    const viewer={scene:{mode:C.SceneMode.SCENE3D,sampleHeightSupported:false,globe:{},sampleHeight(){throw Error('GPU unavailable');}}};
    const p=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>true,nativeBuildingAllowed:()=>allowed,nativeBuildingSweep:()=>result});
    const a={longitude:8.2,latitude:46.8,height:130},b={...a,height:129.9};
    try{p.setEnabled(true);for(let n=0;n<100;n++)assert.equal(p.collision(a,b),'building');
        p.setDiagnosticsEnabled(true);assert.equal(p.collision(a,b),'building');assert.deepEqual(p.lastContactEvidence(),{source:'native-cpu',kind:'building',...result.contact});assert.equal(p.diagnostics().buildingCpuHits,1);assert.equal(p.diagnostics().buildingCpuTriangles,2);assert.equal(p.diagnostics().rayContacts,0);
        result={state:'partial',hit:null,nodes:0,triangles:0};assert.equal(p.collision(a,b),false);assert.equal(p.lastContactEvidence(),null);assert.equal(p.diagnostics().buildingCpuPartial,2);
        result={state:'budget',hit:true,nodes:1024,triangles:256};assert.equal(p.collision(a,b),'building','confirmed partial positive still blocks');
        allowed=false;p.beginPhysicsFrame();assert.equal(p.collision(a,b),false);p.endPhysicsFrame();
        allowed=true;p.setEnabled(false);assert.equal(p.collision(a,b),false);
    }finally{p.dispose();}
});

test('unrelated terrain revision after the physics frame does not discard an otherwise valid deferred directional ray',()=>{
    const f=directionalFixture();try{f.probe.collision(f.pos(0),f.pos(.1));f.unrelatedChange();f.flush();assert.equal(f.rays(),1);assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),'model');}finally{f.probe.dispose();}
});

test('native CPU triangle contact remains solid through real Advanced 60/120/240 Hz and Legacy approaches',async()=>{
    const C=require('../../web/cesium/index.cjs'),{createSimulator}=require('../../web/features/flight/free_flight.js'),R=require('../../web/features/scene/structure_cpu_registry.js'),B=require('../../web/features/scene/structure_cpu_bvh.js'),S=require('../../web/features/scenery/scenery_collision.js');
    const origin={longitude:8.2,latitude:46.8,height:130},center=C.Cartesian3.fromDegrees(origin.longitude,origin.latitude,origin.height),enu=C.Transforms.eastNorthUpToFixedFrame(center);
    for(const [physicsModel,hz] of [['advanced',60],['advanced',120],['advanced',240],['legacy',120]])for(const sign of [-1,1]){
        const roof=sign*2,mesh=S.parse(B.build({positions:new Float32Array([-20,-20,roof,20,-20,roof,20,20,roof,-20,20,roof]),indices:new Uint32Array([0,1,2,0,2,3])}).buffer);
        const tile={contentReady:true,boundingSphere:{center,radius:40}},entry={mesh,enuToEcef:C.Matrix4.pack(enu,[])};
        const viewer={scene:{mode:C.SceneMode.SCENE3D,sampleHeightSupported:false,globe:{}}};
        const p=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>true,nativeBuildingSweep:(a,b,radius)=>R.shadowSweep([tile],()=>entry,C.Cartesian3.fromDegrees(a.longitude,a.latitude,a.height),C.Cartesian3.fromDegrees(b.longitude,b.latitude,b.height),radius,{now:()=>0,allowInitialEscape:true})});
        p.setEnabled(true);p.setDiagnosticsEnabled(true);
        const sim=createSimulator({sampleHeight:async()=>100,renderedHeight:()=>100,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{},modeledCollision:(a,b)=>p.collision(a,b),beginPhysicsFrame:()=>p.beginPhysicsFrame(),endPhysicsFrame:()=>p.endPhysicsFrame()});
        try{
            await sim.start({...origin,agl:30,physicsModel,physicsStepHz:hz,flightMode:'gps'},new AbortController().signal);sim.vertical(sign);
            for(let i=0;i<600;i++)sim.tick(1/60);
            assert.ok(sign*(sim.status().height-130)<=1.751,`${physicsModel} ${hz} ${sign} cannot penetrate`);
            assert.ok(p.diagnostics().buildingCpuHits>50);assert.equal(p.diagnostics().rayAttempts,0);
            sim.vertical(-sign);for(let i=0;i<60;i++)sim.tick(1/60);
            assert.ok(sign*(sim.status().height-130)<1.5,'escape');
        }finally{sim.stop();p.dispose();}
    }
});

test('qualified structure CPU positives use a separate hard-stop path and report local exclusions without GPU support',()=>{
    const C=require('../../web/cesium/index.cjs');let allowed=true,r={state:'partial',hit:true,nodes:3,triangles:2,durationMs:.1};
    const p=FPVSceneModelCollision.create(C,{scene:{mode:C.SceneMode.SCENE3D,globe:{}}},{hasVisibleModels:()=>true,nativeStructureSweep:()=>r,nativeStructureAllowed:()=>allowed,nativeBuildingSweep:()=>({state:'unavailable',reason:'portal',hit:null,nodes:0,triangles:0})});
    const a={longitude:8.2,latitude:46.8,height:130},b={...a,height:126};
    try{p.setEnabled(true);p.setDiagnosticsEnabled(true);assert.equal(p.collision(a,b),'structure');
        let d=p.diagnostics();assert.equal(d.structureCpuHits,1);assert.equal(d.structureCpuTriangles,2);assert.equal(d.buildingCpuUnavailablePortal,1);assert.equal(d.rayAttempts,0);
        r={state:'unavailable',reason:'mesh',hit:null,nodes:0,triangles:0};assert.equal(p.collision(a,b),false);assert.equal(p.diagnostics().structureCpuUnavailableMesh,1);
        allowed=false;p.beginPhysicsFrame();assert.equal(p.collision(a,b),false);p.endPhysicsFrame();assert.equal(p.diagnostics().structureCpuSkipped,1);
    }finally{p.dispose();}
});

test('benchmark veto uses a bounded segment without seeding live collision evidence',()=>{
    const f=directionalFixture({hitDistance:2});
    try{
        assert.equal(f.probe.benchmarkRayBlocked(f.pos(0),f.pos(1)),false);
        assert.equal(f.probe.benchmarkRayBlocked(f.pos(0),f.pos(3)),true);
        assert.equal(f.probe.diagnostics().rayCached,false);
        assert.equal(f.probe.collision(f.pos(1.9),f.pos(2.1)),false);
        f.unload();assert.equal(f.probe.benchmarkRayBlocked(f.pos(0),f.pos(3)),false);
    }finally{f.probe.dispose();}
});

test('terrain progress invalidates stale depths but cannot repeatedly bypass readback pacing',()=>{
    let progress=0,revision=0;
    const f=fixture({terrainProgress:()=>progress,exclusionRevision:()=>revision});
    const p={...f.a,height:200};
    try{
        f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
        const sweep=(point=p)=>{const hit=f.probe.collision(point,point);f.flush();return hit;};
        sweep();assert.equal(f.attempts(),1);
        for(let i=1;i<=17;i++){progress++;f.advance(20);sweep();}
        assert.equal(f.attempts(),1);
        assert.equal(f.probe.diagnostics().cached,false);
        assert.equal(f.probe.diagnostics().terrainCooldownPreserved,17);
        f.advance(10);sweep();assert.equal(f.attempts(),2);
        progress++;assert.equal(sweep(f.a),false,'never use stale roof');
        assert.equal(f.attempts(),3,'near roof can request another probe');
        revision++;sweep();assert.equal(f.attempts(),4,'real exclusion changes bypass pacing');
    }finally{f.probe.dispose();}
});

test('scope rejection skips only a native ray and keeps the independent top probe',()=>{
    let eligible=false;
    const f=directionalFixture({rayCost:20,nativeRayMayHit:()=>eligible});
    try{
        f.probe.collision(f.pos(0),f.pos(.1));f.flush();
        assert.equal(f.rays(),0);assert.equal(f.depths(),1);
        assert.equal(f.probe.diagnostics().rayScopeSkipped,1);
        eligible=true;f.advance(600);
        f.probe.collision(f.pos(0),f.pos(.1));f.flush();
        assert.equal(f.rays(),1);
        const timing=f.probe.gpuProbeTiming(0,3000);assert.equal(timing.rayCalls,1);assert.equal(timing.depthCalls,1);assert.equal(timing.maxMs,20);
        assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),'model');
    }finally{f.probe.dispose();}
});

test('limited high flight splits misses across frames, throttles open space and clears on descent',()=>{
    let mode='limited';
    const f=directionalFixture({hitDistance:60,probePolicy:()=>mode});
    const sample=()=>{f.probe.collision(f.pos(0,0,100),f.pos(.1,0,100));f.flush();};
    try{
        sample();assert.equal(f.rays(),1);assert.equal(f.depths(),0);
        f.advance(410);sample();assert.equal(f.rays(),1);assert.equal(f.depths(),1);
        f.advance(500);sample();assert.equal(f.rays(),1);assert.equal(f.depths(),1);
        assert.equal(f.probe.diagnostics().limitedDeferrals,1);
        mode='standard';sample();assert.equal(f.rays(),2);assert.equal(f.depths(),2);
    }finally{f.probe.dispose();}
});

test('probe isolation suppresses scheduled and future GPU work, CPU collision stays live',()=>{
    let mode='standard',hit=false;
    const f=directionalFixture({probePolicy:()=>mode,nativeBuildingSweep:()=>({hit,state:'ready'})});
    try{
        f.probe.collision(f.pos(0),f.pos(.1));mode='disabled';f.flush();
        f.probe.collision(f.pos(0),f.pos(.1));f.flush();
        assert.equal(f.rays()+f.depths(),0);assert.ok(f.probe.diagnostics().probeSuppressed>0);
        hit=true;assert.equal(f.probe.collision(f.pos(0),f.pos(.1)),'building');
        hit=false;mode='standard';f.probe.collision(f.pos(0),f.pos(.1));f.flush();
        assert.equal(f.rays(),1);
    }finally{f.probe.dispose();}
});

test('standard costly directional misses defer and never starve independent depth probes',()=>{
    const f=directionalFixture({hitDistance:60,rayCost:30});
    const sample=()=>{f.probe.collision(f.pos(0,0,100),f.pos(.1,0,100));f.flush();};
    try{
        sample();assert.equal(f.rays(),1);assert.equal(f.depths(),0);
        f.advance(600);sample();assert.equal(f.rays(),1);assert.equal(f.depths(),1);
        f.advance(600);sample();assert.equal(f.rays(),2);assert.equal(f.depths(),1);
        f.advance(600);sample();assert.equal(f.rays(),2);assert.equal(f.depths(),2);
        assert.equal(f.probe.diagnostics().costlyRayDepthDeferrals,2);
    }finally{f.probe.dispose();}
});

test('optional depth scope skips only a clear envelope, retries soon, and restores standard probes immediately',()=>{
    let enabled=true,scope='clear';
    const f=fixture({depthScopeEnabled:()=>enabled,nativeDepthScope:()=>scope});
    f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
    try{
        f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.attempts(),0);
        const first=f.probe.diagnostics();
        assert.equal(first.depthScopeChecks,1);assert.equal(first.depthScopeSkipped,1);
        assert.equal(first.cached,false,'a negative scope is not cached as collision evidence');
        f.advance(99);f.probe.collision(f.a,f.b);f.flush();assert.equal(f.probe.diagnostics().depthScopeChecks,1);
        f.advance(1);scope='overlap';f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.attempts(),1);assert.equal(f.probe.diagnostics().depthScopeOverlap,1);
        f.probe.resetContacts();scope='unknown';f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.attempts(),2);assert.equal(f.probe.diagnostics().depthScopeUnknown,1);
        f.probe.resetContacts();scope='clear';f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.attempts(),2);
        enabled=false;f.probe.collision(f.a,f.b);f.flush();
        assert.equal(f.attempts(),3,'descent or preference change releases scope retry immediately');
        assert.equal(f.probe.diagnostics().depthScopeReleases,1);
        assert.equal(f.probe.collision(f.a,f.b),'model','positive depth contact still works');
    }finally{f.probe.dispose();}
});
test('exception in optional depth scope retains the ordinary GPU fallback',()=>{
    const f=fixture({depthScopeEnabled:()=>true,nativeDepthScope:()=>{throw Error('unknown bounds');}});
    f.probe.setEnabled(true);
    f.probe.collision(f.a,f.b);f.flush();
    assert.equal(f.attempts(),1);f.probe.dispose();
});

test('mobile limited costly miss keeps the fresh independent depth follow-up eligible',()=>{
    const f=directionalFixture({hitDistance:60,rayCost:30,probePolicy:()=>'limited',
        mobileProbePacing:true,depthScopeEnabled:()=>true});
    const sample=()=>{f.probe.collision(f.pos(0,0,100),f.pos(.1,0,100));f.flush();};
    try{
        sample();assert.equal(f.rays(),1);assert.equal(f.depths(),0);
        f.advance(400);sample();assert.equal(f.rays(),1);assert.equal(f.depths(),1);
        assert.equal(f.probe.diagnostics().mobileDepthPriority,1);
    }finally{f.probe.dispose();}
});

test('standard depth broad phase requires a slow read and current high clearance, releases on descent',()=>{
    for(const cost of [11,12,35]){
        let high=true,scope='clear';
        const f=fixture({top:100,cost,highClearanceDepthScope:()=>high,nativeDepthScope:()=>scope});
        f.probe.setEnabled(true);f.probe.setDiagnosticsEnabled(true);
        const sample=()=>{f.probe.collision(f.a,f.b);f.flush();};
        try{
            sample();assert.equal(f.attempts(),1);
            f.advance(600);sample();assert.equal(f.attempts(),cost>=12?1:2);
            assert.equal(f.probe.diagnostics().costlyDepthScopeSkipped,cost>=12?1:0);
            high=false;sample();assert.equal(f.attempts(),2);
            high=true;scope='unknown';f.advance(600);sample();assert.equal(f.attempts(),3);
            scope='overlap';f.advance(600);sample();assert.equal(f.attempts(),4);
            scope='clear';f.probe.resetContacts();sample();assert.equal(f.attempts(),5);
        }finally{f.probe.dispose();}
    }
});
