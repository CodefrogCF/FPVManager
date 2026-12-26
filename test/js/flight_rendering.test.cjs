const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {create,profiles,perspectiveFov,createStreamingBudget}=require('../../web/features/flight/flight_rendering.js');
const {createVectors}=require('../../web/features/infrastructure/obstacle_layers.js');
const {createSimulator}=require('../../web/features/flight/free_flight.js');
// Use the pinned runtime's actual coordinate/matrix math without a DOM/WebGL.
const scope={console,setTimeout,clearTimeout,URL,TextDecoder,TextEncoder,atob,btoa,
    TransformStream,ReadableStream,WritableStream,AbortController,Blob};scope.global=scope;
const C=vm.runInNewContext(fs.readFileSync(require.resolve('../../web/cesium/Cesium.js'),'utf8')+';Cesium',scope);
function fixture(options={}){
    let allocations=0,reference=null,last=null,ray=null,hitDistance=null,picks=0;
    const MathC={...C};
    for(const name of ['Cartesian3','Cartographic','Matrix4','Ray'])MathC[name]=class extends C[name]{constructor(...args){super(...args);allocations++;}};
    const viewer={resolutionScale:.95,scene:{msaaSamples:8,requestRender(){},globe:{ellipsoid:C.Ellipsoid.WGS84,
        tileCacheSize:100,preloadAncestors:true,preloadSiblings:false,maximumScreenSpaceError:2,
        getHeight:position=>position.latitude*100,
        pick:value=>{picks++;ray=value;if(hitDistance==null)return;return C.Cartesian3.add(value.origin,C.Cartesian3.multiplyByScalar(value.direction,hitDistance,new C.Cartesian3()),new C.Cartesian3());}}},
        camera:{setView(value){reference=value;last={position:C.Cartesian3.clone(value.destination),
            direction:value.orientation.direction&&C.Cartesian3.clone(value.orientation.direction),
            up:value.orientation.up&&C.Cartesian3.clone(value.orientation.up),heading:value.orientation.heading};}}};
    return {viewer,adapter:create(MathC,viewer,options),get allocations(){return allocations;},get reference(){return reference;},get last(){return last;},get picks(){return picks;},
        get ray(){return ray;},hit:distance=>hitDistance=distance};
}

test('fast turns only ease pending terrain refinement, then restore full detail in stages',()=>{
    let time=0,writes=0,value=2;
    const globe={tilesLoaded:false,get maximumScreenSpaceError(){return value;},
        set maximumScreenSpaceError(next){value=next;writes++;}};
    const budget=createStreamingBudget(globe,{now:()=>time});
    const point={heading:0,pitch:0,roll:0,agl:500};
    budget.update(point);assert.equal(writes,0,'inactive map is untouched');
    budget.start();budget.update(point);time+=16;
    budget.update({...point,heading:.1});
    assert.equal(value,4,'rapid view change defers finer pending tiles');
    globe.tilesLoaded=true;
    for(let i=0;i<30;i++){time+=16;budget.update({...point,heading:.1});}
    assert.equal(value,4,'does not oscillate between tile levels during the turn');
    time=816;budget.update({...point,heading:.1});assert.equal(value,3.5);
    for(let i=0;i<3;i++){time+=300;budget.update({...point,heading:.1});}
    assert.equal(value,2,'normal detail returns without a graphics-profile change');
    const settled=writes;
    for(let i=0;i<60;i++){time+=16;budget.update({...point,heading:i});}
    assert.equal(writes,settled,'resident, settled terrain does not churn LOD during turns');
    budget.stop();time+=100;budget.update(point);assert.equal(writes,settled);
});

test('a low pull-up limits the next terrain load before the old view reports pending tiles',()=>{
    let time=0;
    const globe={tilesLoaded:true,maximumScreenSpaceError:2,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time});
    const pose={heading:0,pitch:-.75,roll:0,agl:9,verticalSpeed:-20};
    budget.start();budget.update(pose);
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    time=16;budget.update({...pose,pitch:-.4,verticalSpeed:-8});
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    assert.equal(globe.maximumScreenSpaceError,2);
    time=430;budget.update({...pose,pitch:-.4,verticalSpeed:0});
    assert.equal(globe._surface._loadQueueTimeSlice,5);
    time=446;budget.update({...pose,pitch:.1});
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    budget.stop();assert.equal(globe._surface._loadQueueTimeSlice,5);
});

test('low flight relieves real streaming stalls without changing normal smooth low flight',()=>{
    let time=0;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2},budget=createStreamingBudget(globe,{now:()=>time});
    const point={heading:0,pitch:0,roll:0,agl:2};
    budget.start();budget.update(point);
    for(let i=0;i<120;i++){time+=16;budget.update(point);}
    assert.equal(globe.maximumScreenSpaceError,2);
    time+=75;budget.update(point);assert.equal(globe.maximumScreenSpaceError,4);
    budget.stop();globe.maximumScreenSpaceError=1;
    time+=1000;budget.update(point);assert.equal(globe.maximumScreenSpaceError,1,'exit restores ownership to map graphics');
    budget.start();globe.maximumScreenSpaceError=2;
    time+=1000;budget.update({...point,agl:500});
    time+=75;budget.update({...point,agl:500});
    assert.equal(globe.maximumScreenSpaceError,2,'an unrelated high-altitude pause does not reduce terrain detail');
});

test('pending graphics preparation is excluded from active flight streaming pressure',()=>{
    let time=0;const f=fixture({now:()=>time}),saved=f.adapter.captureGraphics();
    f.viewer.scene.globe.tilesLoaded=false;
    const pose={latitude:46.7,longitude:8.4,height:1003,heading:0,pitch:0,roll:0,agl:3};
    try{
        f.adapter.applyGraphics('balanced');f.adapter.applyPose({...pose,pending:true});
        time=12000;f.adapter.applyPose({...pose,pending:false});
        assert.equal(f.adapter.streamingStatus().terrainScreenSpaceError,2);
        time+=75;f.adapter.applyPose(pose);
        assert.equal(f.adapter.streamingStatus().terrainScreenSpaceError,4,'A real subsequent frame stall still applies relief');
    }finally{f.adapter.restoreGraphics(saved);}
});

test('streaming budget handles heading wrap, paused flight and backwards clocks without false turn pressure',()=>{
    let time=1000;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2},budget=createStreamingBudget(globe,{now:()=>time});
    const point={heading:Math.PI-.001,pitch:0,roll:0,agl:20};
    budget.start();budget.update(point);
    time+=16;budget.update({...point,heading:-Math.PI+.001});
    assert.equal(globe.maximumScreenSpaceError,2);
    time+=16;budget.update({...point,heading:0,paused:true});
    assert.equal(globe.maximumScreenSpaceError,2);
    time=0;budget.update(point);assert.equal(globe.maximumScreenSpaceError,2);
});

test('only an explicitly modeled passage exempts terrain triangles hidden by a portal material',()=>{
    let passage=false;
    const p=fixture({terrainPassage:()=>passage}),from={longitude:8.4,latitude:46.7,height:502},
        to={...from,height:503};
    p.hit(.5);
    assert.equal(p.adapter.terrainCollision(from,to),true,'normal terrain ray contact is retained');
    const calls=p.picks;
    passage=true;
    assert.equal(p.adapter.terrainCollision(from,to),false,'a clipped portal does not retain an invisible terrain bulkhead');
    assert.equal(p.picks,calls,'bounded exemption avoids an unnecessary unmodified terrain ray');
    passage=false;
    assert.equal(p.adapter.terrainCollision(from,to),true,'leaving the modeled passage restores terrain collision');
    passage='true';
    assert.equal(p.adapter.terrainCollision(from,to),true,'only a confirmed boolean passage can exempt contact');
});
test('horizontal FOV adapts to portrait without mixing camera tilt or changing physics',()=>{
    assert.ok(Math.abs(perspectiveFov(90,16/9)-Math.PI/2)<1e-12);
    assert.ok(perspectiveFov(90,9/16)>Math.PI/2);
    for(const bad of [49,141,Infinity,NaN])assert.throws(()=>perspectiveFov(bad,1));
    const p=fixture();
    p.viewer.camera.frustum={fov:Math.PI/3,aspectRatio:16/9};
    p.adapter.applyPose({longitude:8.4,latitude:46.7,height:1300,heading:0,pitch:0,cameraFovDegrees:110});
    assert.ok(Math.abs(p.viewer.camera.frustum.fov-110*Math.PI/180)<1e-12);
    p.viewer.camera.frustum.aspectRatio=9/16;
    p.adapter.applyPose({longitude:8.4,latitude:46.7,height:1300,heading:0,pitch:0,cameraFovDegrees:90});
    assert.ok(p.viewer.camera.frustum.fov>Math.PI/2);
});
test('graphics profiles apply live and restore the exact prior viewer settings',()=>{
    const p=fixture(),saved=p.adapter.captureGraphics();
    for(const name of Object.keys(profiles)){
        p.adapter.applyGraphics(name);
        assert.equal(p.viewer.resolutionScale,profiles[name].resolutionScale);assert.equal(p.viewer.scene.msaaSamples,profiles[name].msaaSamples);
    }
    for(const bad of ['unknown','__proto__',null])assert.throws(()=>p.adapter.applyGraphics(bad));
    p.adapter.restoreGraphics(saved);assert.equal(p.viewer.resolutionScale,.95);assert.equal(p.viewer.scene.msaaSamples,8);
});
test('flight tile budget stays stable across profile changes and sessions without changing detail or preloading',()=>{
    const p=fixture(),globe=p.viewer.scene.globe;
    for(let session=0;session<3;session++){
        const saved=p.adapter.captureGraphics();
        assert.equal(globe.tileCacheSize,100);
        for(const profile of ['balanced','quality','performance','balanced']){
            p.adapter.applyGraphics(profile);
            assert.equal(globe.tileCacheSize,512);
            assert.equal(globe.maximumScreenSpaceError,2,'Terrain detail is preserved');
            assert.equal(globe.preloadAncestors,true);
            assert.equal(globe.preloadSiblings,false,'No additional speculative tile downloads');
        }
        p.adapter.restoreGraphics(saved);assert.equal(globe.tileCacheSize,100);
    }
});
test('flight keeps a larger existing cache and restores a custom globe budget exactly',()=>{
    for(const size of [48,256,1024]){
        const p=fixture();p.viewer.scene.globe.tileCacheSize=size;
        const saved=p.adapter.captureGraphics();
        p.adapter.applyGraphics('performance');assert.equal(p.viewer.scene.globe.tileCacheSize,Math.max(512,size));
        assert.throws(()=>p.adapter.applyGraphics('invalid'));assert.equal(p.viewer.scene.globe.tileCacheSize,Math.max(512,size));
        p.adapter.restoreGraphics(saved);assert.equal(p.viewer.scene.globe.tileCacheSize,size);
    }
});
test('real flight lifecycle restores the tile budget after reset, mode switches, terrain loss and startup failure',async()=>{
    const p=fixture();let ready=true,failPose=false;
    const simulator=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
        captureCamera:()=>({heading:0,graphics:p.adapter.captureGraphics()}),
        restoreCamera:saved=>p.adapter.restoreGraphics(saved.graphics),applyGraphics:p.adapter.applyGraphics,
        applyPose:point=>{if(failPose)throw new Error('fixture pose failure');p.adapter.applyPose(point);},
        isTerrainReady:()=>ready,onState(){}});
    const start=flightMode=>simulator.start({latitude:46.7,longitude:8.4,flightMode},new AbortController().signal);
    for(const mode of ['angle','acro','gps']){
        await start(mode);assert.equal(p.viewer.scene.globe.tileCacheSize,512);
        await simulator.reset();assert.equal(p.viewer.scene.globe.tileCacheSize,512);
    }
    ready=false;simulator.tick(1/60);
    assert.equal(simulator.active,false);assert.equal(p.viewer.scene.globe.tileCacheSize,100);
    ready=true;failPose=true;
    await assert.rejects(start('acro'),/fixture pose failure/);
    assert.equal(p.viewer.scene.globe.tileCacheSize,100);
    failPose=false;await start('angle');simulator.stop();simulator.stop();
    assert.equal(p.viewer.scene.globe.tileCacheSize,100);
});
test('pooled camera math matches the previous ENU transform at different positions and orientations',()=>{
    const p=fixture(),allocations=p.allocations;
    let destination,direction,up;
    for(const longitude of [8.4,-179.9,179.9])for(const latitude of [46.7,-65,80]){
        const point={longitude,latitude,height:1234,direction:{east:.3,north:.4,up:.5},up:{east:.7,north:-.4,up:.1}};
        p.adapter.applyPose(point);
        const expected=C.Cartesian3.fromDegrees(longitude,latitude,1234),transform=C.Transforms.eastNorthUpToFixedFrame(expected);
        const world=v=>C.Matrix4.multiplyByPointAsVector(transform,new C.Cartesian3(v.east,v.north,v.up),new C.Cartesian3());
        assert.ok(C.Cartesian3.equalsEpsilon(p.last.position,expected,1e-12));
        assert.ok(C.Cartesian3.equalsEpsilon(p.last.direction,world(point.direction),1e-12));
        assert.ok(C.Cartesian3.equalsEpsilon(p.last.up,world(point.up),1e-12));
        if(destination){assert.equal(p.reference.destination,destination);assert.equal(p.reference.orientation.direction,direction);assert.equal(p.reference.orientation.up,up);}
        destination=p.reference.destination;direction=p.reference.orientation.direction;up=p.reference.orientation.up;
    }
    p.adapter.applyPose({longitude:8,latitude:47,height:1000,heading:.4,pitch:.2,roll:.1});assert.equal(p.last.heading,.4);
    assert.equal(p.allocations,allocations,'No new adapter vectors/matrices after initialization');
});
test('pooled collision ray retains segment limits and terrain probes reuse their Cartographic',()=>{
    const p=fixture(),allocations=p.allocations,from={longitude:8,latitude:47,height:1000},to={...from,height:1010};
    p.hit(5);assert.equal(p.adapter.terrainCollision(from,to),true);const ray=p.ray;
    p.hit(10.002);assert.equal(p.adapter.terrainCollision(from,to),false);assert.equal(p.ray,ray);
    p.hit(null);assert.equal(p.adapter.terrainCollision(from,to),false);
    assert.equal(p.adapter.terrainCollision(from,from),false);
    for(let i=0;i<100;i++)assert.ok(Number.isFinite(p.adapter.renderedHeight(from)));
    assert.equal(p.allocations,allocations);
});

test('actual Cesium entities keep constant obstacle geometry and follow terrain refinement together',async()=>{
    let ground=600,clock=0,calls=0;
    const viewer={dataSources:new C.DataSourceCollection(),camera:{changed:new C.Event(),moveEnd:new C.Event()},
        scene:{preUpdate:new C.Event(),globe:{tileLoadProgressEvent:new C.Event(),getHeight(){calls++;return ground;}},requestRender(){}}};
    const manager=createVectors(C,viewer,{now:()=>clock});
    const mast=(id,lon,sourceHeight,agl)=>({id,category:'masts',parts:[{kind:'Point',elevated:true,coordinates:[[lon,47,sourceHeight]],heightAgl:agl}]});
    await manager.replace({revision:1,features:[mast('a',8,700,50),mast('b',8.01,710,60),
        {id:'cable',category:'powerLines',parts:[{kind:'LineString',elevated:true,coordinates:[[8,47,700],[8.01,47,710]]}]}]});
    const entities=viewer.dataSources.get(0).entities.values,marker=entities[0],cable=entities[4];
    assert.equal(marker.position.isConstant,true);assert.equal(cable.polyline.positions.isConstant,true);
    const top=()=>marker.position.getValue(C.JulianDate.now()),positions=()=>cable.polyline.positions.getValue(C.JulianDate.now());
    assert.ok(C.Cartesian3.equalsEpsilon(top(),positions()[0],1e-12));assert.equal(calls,2);
    for(let i=0;i<600;i++){clock+=16;viewer.scene.preUpdate.raiseEvent();}assert.equal(calls,2);
    ground=620;clock+=201;viewer.scene.globe.tileLoadProgressEvent.raiseEvent(0);viewer.scene.preUpdate.raiseEvent();
    assert.equal(calls,4);assert.ok(Math.abs(C.Cartographic.fromCartesian(top()).height-670)<1e-6);
    assert.ok(C.Cartesian3.equalsEpsilon(top(),positions()[0],1e-12));
    manager.dispose();assert.equal(viewer.dataSources.length,0);assert.equal(viewer.scene.preUpdate.numberOfListeners,0);
});

test('flight restores the finer topographic detail budget on exit',()=>{
  const p=fixture();p.viewer.scene.globe.maximumScreenSpaceError=1;
  const saved=p.adapter.captureGraphics();p.adapter.applyGraphics('balanced');
  assert.equal(p.viewer.scene.globe.maximumScreenSpaceError,2);
  p.adapter.restoreGraphics(saved);assert.equal(p.viewer.scene.globe.maximumScreenSpaceError,1);
});

test('explicit resolution override preserves profile MSAA, terrain and map restoration',()=>{
    const p=fixture(),saved=p.adapter.captureGraphics();
    for(const name of Object.keys(profiles)){
        p.adapter.applyGraphics(name,.5);
        assert.equal(p.viewer.resolutionScale,.5);
        assert.equal(p.viewer.scene.msaaSamples,profiles[name].msaaSamples);
        assert.equal(p.viewer.scene.globe.maximumScreenSpaceError,2);
    }
    for(const bad of [0,.39,1.01,NaN,Infinity,'0.5'])assert.throws(()=>p.adapter.applyGraphics('balanced',bad));
    p.adapter.applyGraphics('balanced',null);assert.equal(p.viewer.resolutionScale,.85);
    p.adapter.restoreGraphics(saved);assert.equal(p.viewer.resolutionScale,.95);
});

test('desktop quality reduces MSAA only; raster scale, terrain detail and restore remain unchanged',()=>{
    const f=fixture({desktopQualityMsaa:true}),saved=f.adapter.captureGraphics();
    f.adapter.applyGraphics('quality');assert.equal(f.viewer.resolutionScale,1);
    assert.equal(f.viewer.scene.msaaSamples,2);assert.equal(f.viewer.scene.globe.maximumScreenSpaceError,2);
    f.adapter.applyGraphics('performance');assert.equal(f.viewer.scene.msaaSamples,1);
    f.adapter.restoreGraphics(saved);assert.equal(f.viewer.scene.msaaSamples,8);
    const mobile=fixture();mobile.adapter.applyGraphics('quality');assert.equal(mobile.viewer.scene.msaaSamples,4);
});

test('optional HD target selects a fixed preflight scale with a profile ceiling and manual precedence',()=>{
    const f=fixture(),viewer=f.viewer;
    viewer.scene.canvas={clientWidth:2560,clientHeight:1377};
    f.adapter.applyGraphics('quality',null,true);
    const scale=viewer.resolutionScale;
    assert.ok(Math.abs(2560*1377*scale**2-921600)<.001);
    viewer.scene.canvas.clientWidth=1264;viewer.scene.canvas.clientHeight=681;
    f.adapter.beginPhysicsFrame();f.adapter.endPhysicsFrame();assert.equal(viewer.resolutionScale,scale);
    f.adapter.applyGraphics('balanced',null,true);assert.equal(viewer.resolutionScale,.85);
    viewer.scene.canvas={clientWidth:3840,clientHeight:2160};
    f.adapter.applyGraphics('quality',null,true);assert.equal(viewer.resolutionScale,.4);
    f.adapter.applyGraphics('balanced',.9,true);assert.equal(viewer.resolutionScale,.9);
    f.adapter.applyGraphics('quality');assert.equal(viewer.resolutionScale,1);
});

test('DGM5 limits the busy load queue even in straight flight and restores the original slice',()=>{
    let time=0,regional=true;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time,regionalTerrain:()=>regional});
    const pose={heading:0,agl:30,verticalSpeed:0};
    budget.start();budget.update(pose);
    assert.equal(globe._surface._loadQueueTimeSlice,1.5);assert.equal(budget.status().regionalSlices,1);
    time+=16;budget.update({...pose,paused:true});assert.equal(globe._surface._loadQueueTimeSlice,5);
    globe.tilesLoaded=true;time+=16;budget.update(pose);assert.equal(globe._surface._loadQueueTimeSlice,5);
    globe.tilesLoaded=false;regional=false;time+=16;budget.update(pose);
    assert.equal(globe._surface._loadQueueTimeSlice,5);assert.equal(globe.maximumScreenSpaceError,2);
    regional=true;time+=16;budget.update(pose);budget.stop();assert.equal(globe._surface._loadQueueTimeSlice,5);
});

test('DGM5 adds desktop tile headroom only during the regional flight',()=>{
    for(const regionalDesktop of [false,true])for(const regional of [false,true]){
        const p=fixture({regionalDesktop,regionalTerrain:()=>regional}),globe=p.viewer.scene.globe;
        const saved=p.adapter.captureGraphics();p.adapter.applyGraphics('balanced');
        assert.equal(globe.tileCacheSize,regionalDesktop&&regional?768:512);
        assert.equal(globe.maximumScreenSpaceError,2);
        p.adapter.restoreGraphics(saved);assert.equal(globe.tileCacheSize,100);
    }
});


test('manual MSAA survives profile and raster changes, with a faithful profile default',()=>{
    for(const desktop of [false,true]){
        const f=fixture({desktopQualityMsaa:desktop}),saved=f.adapter.captureGraphics();
        f.viewer.scene.canvas={clientWidth:2560,clientHeight:1377};
        for(const [mode,expected] of [['x1',1],['x2',2],['x4',4],['profile',null]]){
            for(const profile of Object.keys(profiles)){
                f.adapter.applyGraphics(profile,null,false,mode);
                const requested=expected??(desktop&&profile==='quality'?2:profiles[profile].msaaSamples);
                assert.equal(f.viewer.resolutionScale,profiles[profile].resolutionScale);
                assert.equal(f.viewer.scene.msaaSamples,requested);
                assert.deepEqual(f.adapter.msaaStatus(),{msaaMode:mode,requestedMsaaSamples:requested});
                assert.equal(f.viewer.scene.globe.maximumScreenSpaceError,2);
            }
        }
        f.adapter.applyGraphics('quality',null,true,'x4');
        assert.ok(f.viewer.resolutionScale<.6);assert.equal(f.viewer.scene.msaaSamples,4);
        f.viewer.scene.msaaSupported=false;f.adapter.applyMsaa('balanced','x4');
        assert.equal(f.viewer.scene.msaaSamples,1);assert.equal(f.adapter.msaaStatus().requestedMsaaSamples,4);
        for(const invalid of ['x8',0,false,null,'__proto__',{}]){
            assert.throws(()=>f.adapter.applyGraphics('quality',.8,false,invalid),/MSAA/);
            assert.equal(f.viewer.scene.msaaSamples,1);
        }
        f.adapter.restoreGraphics(saved);assert.equal(f.viewer.scene.msaaSamples,8);assert.equal(f.adapter.msaaStatus(),null);
    }
});

test('MSAA changes live without restarting flight and stays selected after reset and profile switching',async()=>{
    const f=fixture({desktopQualityMsaa:true}),a=f.adapter;
    let state,starts=0;
    const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
        captureCamera:()=>({heading:0,graphics:a.captureGraphics()}),restoreCamera:s=>a.restoreGraphics(s.graphics),
        applyGraphics:(p,scale,c)=>{starts++;a.applyGraphics(p,scale,c.hdFlightResolution,c.msaaMode);},
        applyMsaa:a.applyMsaa,applyPose:a.applyPose,isTerrainReady:()=>true,onState:s=>{state=s;}});
    const command={latitude:46.7,longitude:8.4,msaaMode:'off',renderScale:.7};
    await sim.start(command,new AbortController().signal);
    try{
        const flightId=sim.flightId;
        assert.equal(state.msaaMode,'x1');assert.equal(f.viewer.scene.msaaSamples,1);
        sim.msaaMode('x4');assert.equal(state.msaaMode,'x4');assert.equal(starts,1);
        assert.equal(sim.flightId,flightId);assert.equal(f.viewer.scene.msaaSamples,4);
        sim.graphicsProfile('performance');assert.equal(f.viewer.scene.msaaSamples,4);
        await sim.reset();assert.equal(f.viewer.scene.msaaSamples,4);
        assert.equal(sim.status().msaaMode,'x4');assert.equal(f.viewer.resolutionScale,.7);
        assert.throws(()=>sim.msaaMode('x3'),/MSAA/);
        await assert.rejects(sim.start({...command,msaaMode:null},new AbortController().signal),/MSAA/);
        assert.equal(sim.active,true);
        sim.msaaMode('profile');assert.equal(f.viewer.scene.msaaSamples,1);
    }finally{sim.stop();}
    assert.equal(f.viewer.scene.msaaSamples,8);
});

test('gentle quarter turn paces pending terrain without changing geometric error',()=>{
    let time=0;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time});
    budget.start();
    for(let i=0;i<=300;i++){
        time=i*20;budget.update({heading:Math.PI*i/600,agl:145,verticalSpeed:0});
        if(i)assert.equal(globe._surface._loadQueueTimeSlice,2);
        assert.equal(globe.maximumScreenSpaceError,2);
    }
    time+=500;budget.update({heading:Math.PI/2,agl:145,verticalSpeed:0});
    assert.equal(globe._surface._loadQueueTimeSlice,5);
    budget.stop();
});

test('flight horizon uses Cesium culling density and restores the exact original scene',()=>{
    const fog=new C.Fog();
    fog.renderable=false;fog.screenSpaceErrorFactor=3;fog.density=.0007;
    const original={...fog},globe={maximumScreenSpaceError:2},budget=createStreamingBudget(globe,{fog});
    const horizonDensity=(height,down=false)=>{
        const state={fog:{},mode:C.SceneMode.SCENE3D,camera:{
            positionCartographic:{height},positionWC:C.Cartesian3.UNIT_X,
            directionWC:down?C.Cartesian3.UNIT_X:C.Cartesian3.UNIT_Y}};
        fog.update(state);return state.fog.density;
    };
    budget.start('standard','reduced');
    const reduced=horizonDensity(500);
    assert.ok(reduced>0);assert.equal(fog.renderable,true);
    budget.start('standard','near');
    assert.equal(budget.status().horizonApplied,true);
    assert.ok(horizonDensity(500)>reduced*2);
    assert.equal(horizonDensity(2500),horizonDensity(500));
    assert.equal(horizonDensity(500,true),0);
    budget.start();assert.deepEqual({...fog},original);
    budget.start('sprint','near');budget.stop();assert.deepEqual({...fog},original);
    assert.throws(()=>budget.start('bad'),/Invalid terrain/);
    const fallback=createStreamingBudget(globe,{fog:{}});
    fallback.start('sprint','near');assert.equal(fallback.status().horizonApplied,false);
    fallback.stop();
});

test('sprint anticipates 180 km/h on a straight, protects low flight and releases after deceleration',()=>{
    let time=0;const switches=[];
    const globe={maximumScreenSpaceError:2,tilesLoaded:true,preloadSiblings:true,
        loadingDescendantLimit:20,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time,onSprint:v=>switches.push(v)});
    const fly=(speed,extra={})=>budget.update({horizontalSpeed:speed,agl:200,verticalSpeed:0,heading:1,...extra});
    budget.start();fly(50);assert.equal(globe._surface._loadQueueTimeSlice,5);
    budget.start('paced');fly(50);assert.equal(globe._surface._loadQueueTimeSlice,1);
    assert.equal(globe.maximumScreenSpaceError,2);assert.deepEqual(switches,[]);
    budget.start('sprint');fly(20);assert.equal(globe._surface._loadQueueTimeSlice,1.5);
    fly(50);assert.equal(globe._surface._loadQueueTimeSlice,.75);
    assert.equal(globe.maximumScreenSpaceError,5);assert.equal(globe.loadingDescendantLimit,4);
    assert.equal(globe.preloadSiblings,false);
    time+=400;fly(19);assert.deepEqual(switches,[true]);
    time+=100;fly(50,{agl:35});assert.equal(globe.maximumScreenSpaceError,2);
    fly(50,{verticalSpeed:-10});assert.equal(globe.maximumScreenSpaceError,2);
    time+=1500;fly(20);assert.deepEqual(switches,[true,false]);
    assert.equal(globe.preloadSiblings,true);assert.equal(globe.loadingDescendantLimit,20);
    fly(45);fly(45,{paused:true});assert.equal(globe._surface._loadQueueTimeSlice,5);
    fly(50);budget.stop();assert.equal(globe._surface._loadQueueTimeSlice,5);
    assert.equal(switches.at(-1),false);assert.equal(globe.loadingDescendantLimit,20);
});

test('live flight options survive profile and reset, invalid mode cannot replace the running settings',async()=>{
    const f=fixture(),a=f.adapter;
    let state;
    const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
        captureCamera:()=>({heading:0,graphics:a.captureGraphics()}),restoreCamera:s=>a.restoreGraphics(s.graphics),
        applyGraphics:(p,scale,c)=>a.applyGraphics(p,scale,false,c.msaaMode,c.terrainHorizon,c.flightStreaming),
        applyPose:a.applyPose,isTerrainReady:()=>true,onState:s=>{state=s;}});
    await sim.start({latitude:46.7,longitude:8.4,msaaMode:'x4',renderScale:.7},new AbortController().signal);
    try{
        const id=sim.flightId;
        sim.streaming({terrainHorizon:'near'});sim.streaming({flightStreaming:'sprint',modelProbes:'limited'});
        assert.equal(sim.flightId,id);
        assert.equal(sim.modelProbePolicy,'standard','no reduction in a hover');
        assert.throws(()=>sim.streaming({modelProbes:'disabled'}),/Invalid flight/);
        sim.graphicsProfile('quality');await sim.reset();
        assert.equal(state.terrainHorizon,'near');assert.equal(state.modelProbes,'limited');
        assert.equal(a.streamingStatus().flightStreaming,'sprint');
        assert.equal(f.viewer.resolutionScale,.7);assert.equal(f.viewer.scene.msaaSamples,4);
    }finally{sim.stop();}
    assert.equal(a.streamingStatus().flightStreaming,'standard');
});

test('standard high-speed backlog limits loading slices, without additional SSE loss',()=>{
    let time=0;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time});
    const p={heading:0,pitch:0,roll:0,agl:150,horizontalSpeed:40,verticalSpeed:0};
    budget.start();budget.update(p);
    assert.equal(globe._surface._loadQueueTimeSlice,5);
    time+=65;budget.update(p);
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    assert.equal(globe.maximumScreenSpaceError,2);
    assert.equal(budget.status().backlogSlices,1);
    time+=16;budget.update(p);assert.equal(globe._surface._loadQueueTimeSlice,2);
    globe.tilesLoaded=true;time+=16;budget.update(p);assert.equal(globe._surface._loadQueueTimeSlice,5);
    globe.tilesLoaded=false;time+=65;budget.update(p);
    time+=16;budget.update({...p,paused:true});assert.equal(globe._surface._loadQueueTimeSlice,5);
    budget.stop();assert.equal(globe._surface._loadQueueTimeSlice,5);
});


test('standard sprint at known high clearance paces the first backlog and restores ordinary slices on descent',()=>{
    let time=0;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time});
    const p={heading:0,pitch:0,roll:0,agl:150,horizontalSpeed:50,verticalSpeed:0};
    budget.start();budget.update(p);
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    assert.equal(globe.maximumScreenSpaceError,2);
    time+=16;budget.update({...p,verticalSpeed:-6});
    assert.equal(globe._surface._loadQueueTimeSlice,5);
    time+=16;budget.update(p);
    assert.equal(globe._surface._loadQueueTimeSlice,2);
    time+=16;budget.update({...p,agl:NaN});
    assert.equal(globe._surface._loadQueueTimeSlice,5);
    budget.stop();
});

test('pinned flight GPU job budgets preserve native scheduler semantics and restore on pause or exit',()=>{
    const {createFlightGpuBudget}=require('../../web/features/flight/flight_rendering.js');
    const original=new C.JobScheduler(),scene={_jobScheduler:original,frameState:{jobScheduler:original}};
    let time=0;
    const timestamp=C.JobScheduler.getTimestamp;C.JobScheduler.getTimestamp=()=>time;
    const budget=createFlightGpuBudget(C,scene,{now:()=>time});
    try{
        assert.equal(original.totalBudget,50);
        budget.start('standard');const flight=scene._jobScheduler;
        assert.notEqual(flight,original);assert.equal(scene.frameState.jobScheduler,flight);
        assert.equal(flight.totalBudget,12);assert.equal(budget.status().baseBudgetMs,50);
        const job={execute(){time+=13;}};
        assert.equal(flight.execute(job,C.JobType.BUFFER),true,'first native job is admitted even when individually expensive');
        assert.equal(flight.execute(job,C.JobType.BUFFER),false,'remaining creation is deferred by Cesium');
        assert.equal(budget.status().admitted,1);assert.equal(budget.status().deferred,1);
        flight.resetBudgets();assert.equal(flight.execute(job,C.JobType.BUFFER),true);
        budget.update({paused:true});assert.equal(scene._jobScheduler,original);assert.equal(scene.frameState.jobScheduler,original);
        budget.update({paused:false});assert.equal(scene._jobScheduler.totalBudget,12);
        budget.start('sprint');assert.equal(scene._jobScheduler.totalBudget,6);
        budget.stop();assert.equal(scene._jobScheduler,original);assert.equal(scene.frameState.jobScheduler,original);
    }finally{budget.stop();C.JobScheduler.getTimestamp=timestamp;}
});

test('unsupported or inconsistent scene scheduler never replaces an unrelated scheduler',()=>{
    const {createFlightGpuBudget}=require('../../web/features/flight/flight_rendering.js');
    const original=new C.JobScheduler(),different=new C.JobScheduler();
    for(const [runtime,state] of [[{...C,VERSION:'1.146.0'},original],[C,different]]){
        const scene={_jobScheduler:original,frameState:{jobScheduler:state}},b=createFlightGpuBudget(runtime,scene);
        b.start('paced');assert.equal(scene._jobScheduler,original);assert.equal(scene.frameState.jobScheduler,state);assert.equal(b.status().active,false);b.stop();
    }
});

test('sprint holds native and terrain streaming policy through high-clearance reversal only',()=>{
    let time=0,heading=0;const switches=[];
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,preloadSiblings:true,
        loadingDescendantLimit:20,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time,onSprint:v=>switches.push(v)});
    const fly=(speed,extra={})=>budget.update({horizontalSpeed:speed,agl:200,verticalSpeed:0,heading,...extra});
    budget.start('sprint','standard');fly(50);
    for(let i=0;i<20;i++){time+=100;heading+=.075;fly(10);}
    assert.deepEqual(switches,[true]);
    assert.ok(budget.status().turnCarryFrames>0);
    for(let i=0;i<20;i++){time+=100;heading+=.075;fly(5);}
    assert.deepEqual(switches,[true,false],'carry must expire even if turning');
    fly(50);time+=100;heading+=.075;fly(10,{agl:50});
    assert.ok(budget.status().sprintActive,'ordinary fast hysteresis remains available');
    assert.ok(globe.maximumScreenSpaceError<=4,'low clearance promptly restores ordinary terrain policy');
    time+=1400;fly(0,{agl:50});assert.equal(budget.status().sprintActive,false);
    fly(50);time+=100;heading+=.075;fly(10,{paused:true});assert.equal(budget.status().sprintActive,false);
    time+=100;heading+=.075;fly(10);assert.equal(budget.status().sprintActive,false);
    budget.stop();
});

test('mobile Sprint keeps terrain LOD stable at clearance and uses a moderate load slice',()=>{
    let time=0;
    const globe={tilesLoaded:false,maximumScreenSpaceError:2,preloadSiblings:true,
        loadingDescendantLimit:20,_surface:{_loadQueueTimeSlice:5}};
    const budget=createStreamingBudget(globe,{now:()=>time,mobileSprint:true});
    const p={heading:0,pitch:0,roll:0,agl:150,horizontalSpeed:50,verticalSpeed:0};
    budget.start('sprint','standard');budget.update(p);
    assert.equal(budget.status().sprintStrategy,'stable-mobile');
    assert.equal(globe.maximumScreenSpaceError,2);
    assert.equal(globe._surface._loadQueueTimeSlice,1.25);
    assert.equal(globe.loadingDescendantLimit,8);
    assert.equal(globe.preloadSiblings,false);
    time+=16;budget.update({...p,paused:true});
    assert.equal(globe.loadingDescendantLimit,20);
    assert.equal(globe.preloadSiblings,true);
    budget.stop();assert.equal(globe._surface._loadQueueTimeSlice,5);
});

test('desktop return terrain retention requires sustained high flight backlog and restores the cache',()=>{
    for(const [desktopHeadroom,mobileSprint,profile,eligible] of [
        [true,false,'balanced',true],[true,false,'quality',true],
        [false,false,'balanced',false],[true,true,'balanced',false],[true,false,'performance',false]]){
        let t=0;
        const globe={tileCacheSize:512,tilesLoaded:false,maximumScreenSpaceError:2};
        const b=createStreamingBudget(globe,{now:()=>t,desktopHeadroom,mobileSprint});
        b.start('standard','standard',profile);
        const fly=(n,extra={})=>{for(let i=0;i<n;i++){t+=100;b.update({agl:110,verticalSpeed:0,horizontalSpeed:50,...extra});}};
        fly(30,{agl:NaN});fly(25,{verticalSpeed:-6});fly(25,{paused:true});
        globe.tilesLoaded=true;fly(25);globe.tilesLoaded=false;
        fly(19);assert.equal(globe.tileCacheSize,512);
        fly(1);assert.equal(globe.tileCacheSize,eligible?640:512);
        fly(80);assert.equal(globe.tileCacheSize,eligible?768:512);
        assert.equal(b.status().terrainReserveGrowths,eligible?2:0);
        b.stop();assert.equal(globe.tileCacheSize,512);
    }
});
