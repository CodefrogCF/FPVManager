'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {FPVSceneModelCollision}=require('../../web/features/scene/scene_environment.js');
function fixture({top=130,ground=100,models=true,supported=true,cost=0,postRender=true,residencySignature=()=>null,nativeShadow=null}={}){
    let calls=0,time=1000,job=0,lastPoint=null;
    const timers=new Map(),listeners=new Set();
    const C={Cartographic:{fromDegrees:(longitude,latitude)=>({longitude,latitude})},SceneMode:{SCENE3D:3}};
    const viewer={scene:{mode:3,sampleHeightSupported:supported,
        sampleHeight:point=>{calls++;time+=cost;lastPoint=point;return top;},globe:{getHeight:()=>ground}}};
    if(postRender)viewer.scene.postRender={addEventListener:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}};
    const probe=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>models,now:()=>time,residencySignature,nativeShadow,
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

function directionalFixture({hitDistance=2,rayCost=0}={}){
    const C=require('../../web/cesium/index.cjs');let time=1000,job=0,rays=0,depths=0,revision=0,selected=true,source=true,otherRevision=0;
    const timers=new Map(),listeners=new Set(),feature={content:{tile:{computedTransform:Array.from({length:16},(_,i)=>i%5===0?1:0)}}},excluded={};
    const a={longitude:8.2,latitude:46.8,height:130},origin=C.Cartesian3.fromDegrees(a.longitude,a.latitude,a.height),enu=C.Transforms.eastNorthUpToFixedFrame(origin);
    function pos(x,y=0,z=0){const c=C.Cartographic.fromCartesian(C.Matrix4.multiplyByPoint(enu,new C.Cartesian3(x,y,z),new C.Cartesian3()));return {longitude:C.Math.toDegrees(c.longitude),latitude:C.Math.toDegrees(c.latitude),height:c.height};}
    const viewer={scene:{mode:C.SceneMode.SCENE3D,sampleHeightSupported:true,globe:{getHeight:()=>100},sampleHeight:()=>{depths++;return 100;},
        pickFromRay(ray,exclusions,width){rays++;time+=rayCost;assert.ok(exclusions.includes(excluded));assert.equal(width,.1);return {object:feature,position:C.Ray.getPoint(ray,hitDistance)};},
        postRender:{addEventListener:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}}}};
    const probe=FPVSceneModelCollision.create(C,viewer,{hasVisibleModels:()=>true,now:()=>time,exclusionRevision:()=>otherRevision,residencySignature:()=>String(otherRevision),
        nativeRaySource:(f,requireSelected)=>f===feature&&source&&(!requireSelected||selected)?'buildings':false,nativeRayRevision:()=>revision,nativeRayExclusions:()=>[excluded],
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
        assert.equal(f.probe.collision(f.pos(1.7),f.pos(1.9)),false,'one contact per ray');
        assert.equal(f.probe.diagnostics().rayContacts,1);assert.equal(f.probe.diagnostics().rayHits,1);assert.equal(f.probe.diagnostics().rayBuildingContacts,1);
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
