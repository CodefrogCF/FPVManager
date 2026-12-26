'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Actual=require('../../web/cesium/index.cjs');
const T=require('../../web/features/scene/scene_environment.js').FPVTunnelFlythrough;
for(const name of ['HTMLCanvasElement','HTMLImageElement','ImageBitmap','OffscreenCanvas','HTMLVideoElement'])
    globalThis[name]??=class {};
const origin=[8.4,46.8],metres=111319.49079327358;
const coordinate=(x,y=0)=>[origin[0]+x/(metres*Math.cos(origin[1]*Math.PI/180)),origin[1]+y/metres];
const pose=(x,y=0,height=502)=>({longitude:coordinate(x,y)[0],latitude:coordinate(x,y)[1],height});
const route=(id,points,kind='underpass')=>({id,name:id,kind,transport:'road',source:'Scheduling fixture',coordinates:points});
const routes=Array.from({length:4},(_,i)=>route(`bore-${i}`,[coordinate(i*100),coordinate(i*100+40)]));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
    const items=[],builds=[],credits=new Set();
    class Primitive{constructor(value){Object.assign(this,value);builds.push(this);}destroy(){this.destroyed=true;}}
    const C={...Actual,Primitive,PolylineCollection:null,MaterialAppearance:null};
    const viewer={cesiumWidget:{creditDisplay:{addStaticCredit:c=>credits.add(c),removeStaticCredit:c=>credits.delete(c)}},
        scene:{globe:{getHeight:()=>500},primitives:{add:p=>{items.push(p);return p;},remove:p=>{
        const index=items.indexOf(p);if(index>=0){items.splice(index,1);p.destroy?.();return true;}return false;}},requestRender(){}}};
    const service=T.create(C,viewer,()=>{},{sampleTerrain:async points=>points.map(()=>500),isSimulating:()=>true,...options});
    service.setPerformanceProfile('performance');service.setAutomaticEnabled(true);
    return {service,items,builds,viewer,credits};
}

test('automatic OSM tunnel attribution stays visible and shares ownership with bridge supports',async()=>{
    const P=require('../../web/features/map/map_providers.js'),f=fixture(),display=f.viewer.cesiumWidget.creditDisplay;
    const bridgeCredit=new Actual.Credit('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a>',true);
    const osm={...routes[0],source:'OpenStreetMap / Geofabrik'};
    try{
        await f.service.setAutomaticRoutes([osm],pose(20));
        assert.equal(f.credits.size,1);assert.equal([...f.credits][0].showOnScreen,true);
        P.retainStaticCredit(display,bridgeCredit);assert.equal(f.credits.size,1);
        f.service.setAutomaticEnabled(false);assert.equal(f.credits.size,1,'bridge still owns the shared source');
        P.releaseStaticCredit(display,bridgeCredit);assert.equal(f.credits.size,0);
    }finally{f.service.dispose();}
});

test('flight loads retain all requested tunnels while admitting one full mesh per rendered opportunity',async()=>{
    const perFrame=[];let previous=0,f;
    f=fixture({yieldToFrame:async()=>{perFrame.push(f.builds.length-previous);previous=f.builds.length;}});
    try{
        assert.equal((await f.service.setAutomaticRoutes(routes,pose(0))).count,4);
        perFrame.push(f.builds.length-previous);
        assert.deepEqual(perFrame,[1,1,1,1]);
        assert.equal(f.items.length,4);
        for(let i=0;i<4;i++){
            assert.ok(Math.abs(f.service.floorAt(pose(i*100+20))-499.9)<.001,'flight floor is retained for every model');
            assert.equal(f.service.intersects(pose(i*100+20),pose(i*100+20,4)),true,'wall collisions retain exact geometry');
        }
    }finally{f.service.dispose();}
});

test('default flight scheduler waits through a browser render callback before building the next tunnel',async()=>{
    const originalRAF=globalThis.requestAnimationFrame,originalCancel=globalThis.cancelAnimationFrame;
    const frameRequested=new Promise(resolve=>{
        globalThis.requestAnimationFrame=callback=>{resolve(callback);return 1;};
    });
    globalThis.cancelAnimationFrame=()=>{};
    const f=fixture();
    try{
        const pending=f.service.setAutomaticRoutes(routes.slice(0,2),pose(0));
        // Observe the request in a microtask. An event-loop turn can be delayed
        // long enough for the background WebView fallback timer to run first.
        const render=await Promise.race([frameRequested,pending.then(()=>null)]);
        assert.equal(typeof render,'function','The next tunnel must wait for a render request');
        assert.equal(f.builds.length,1);
        render(16);
        assert.equal(f.builds.length,1);
        assert.equal((await pending).count,2);assert.equal(f.builds.length,2);
    }finally{f.service.dispose();globalThis.requestAnimationFrame=originalRAF;globalThis.cancelAnimationFrame=originalCancel;}
});

test('a superseded request discards staged flight meshes after a render yield without leaking resources',async()=>{
    let resume;
    const f=fixture({yieldToFrame:()=>new Promise(resolve=>{resume=resolve;})});
    try{
        const pending=f.service.setAutomaticRoutes(routes,pose(0));await flush();
        assert.equal(f.builds.length,1);assert.equal(f.items.length,1);
        f.service.setAutomaticEnabled(false);resume();
        assert.equal((await pending).cancelled,true);
        assert.equal(f.items.length,0);assert.ok(f.builds.every(p=>p.destroyed));
        assert.equal(f.service.diagnostics().count,0);
    }finally{f.service.dispose();}
});

test('cached source vertices retain exactly the same flat-shaded triangle coordinates while bounding conversions',()=>{
    const model=T.procedural(route('long-window',Array.from({length:96},(_,i)=>coordinate(i*18,Math.sin(i*.16)*8))),
        Array(96).fill(500),{profile:'vaulted'});
    let conversions=0;
    class Cartesian3 extends Actual.Cartesian3{
        static fromDegrees(...args){conversions++;return Actual.Cartesian3.fromDegrees(...args);}
    }
    const surfaces=T.surfaceGeometries({...Actual,Cartesian3},model),outlines=T.rings(model);
    assert.ok(conversions<3000,'shared source positions are converted once, not for all ~8500 triangle corners');
    const floor=surfaces.find(s=>s.kind==='road').geometry.attributes.position.values;
    for(let section=0;section<95;section++){
        const a=outlines[section],b=outlines[section+1],expected=[a[0],a[1],b[1],a[0],b[1],b[0]]
            .flatMap(p=>{const q=Actual.Cartesian3.fromDegrees(...p);return [q.x,q.y,q.z];});
        assert.deepEqual(Array.from(floor.slice(section*18,section*18+18)),expected);
    }
});

function setCamera(f,point){
    f.viewer.camera={positionCartographic:{longitude:point.longitude*Math.PI/180,
        latitude:point.latitude*Math.PI/180,height:point.height}};
}
function countedSines(action){
    const original=Math.sin;let calls=0;
    Math.sin=value=>{calls++;return original(value);};
    try{return {value:action(),calls};}finally{Math.sin=original;}
}
test('the occupied new corridor is collision-ready before commit while unrelated viewport tunnels remain lazy',async()=>{
    let opportunities=0;
    const f=fixture({yieldToFrame:async()=>{opportunities++;}});
    setCamera(f,pose(20));
    try{
        assert.equal((await f.service.setAutomaticRoutes(routes.slice(0,2),pose(20))).count,2);
        assert.equal(opportunities,2,'one geometry separation and one occupied-collider preparation slot');
        const warm=countedSines(()=>f.service.intersects(pose(20),pose(21)));
        assert.equal(warm.value,false);
        assert.equal(warm.calls,4,'first physics query converts only its two endpoints, never the full tube');
        const cold=countedSines(()=>f.service.intersects(pose(120),pose(121)));
        assert.equal(cold.value,false);
        assert.ok(cold.calls>40,'the unrelated tunnel was not eagerly prepared');
    }finally{f.service.dispose();}
});

test('collision preparation uses the final junction lining and keeps the resident until cancellation resolves',async()=>{
    let pause=false,resume,opportunities=0;
    const f=fixture({yieldToFrame:()=>{opportunities++;return pause?new Promise(resolve=>{resume=resolve;}):Promise.resolve();}});
    const receiver=route('receiver',[coordinate(-100),coordinate(0),coordinate(100)]);
    const branch=route('branch',[coordinate(0),coordinate(0,50)]);
    setCamera(f,pose(-20));
    try{
        assert.equal((await f.service.setAutomaticRoutes([receiver,branch],pose(-20))).count,2);
        const warm=countedSines(()=>f.service.intersects(pose(-20),pose(-19)));
        assert.equal(warm.value,false);assert.equal(warm.calls,4,'the final receiver with its junction cut was warmed');
        assert.equal(f.service.intersects(pose(0),pose(0,4)),false,'final branch mouth is physically open');
        const resident=f.items.slice();pause=true;
        const changed=route('next-window',[coordinate(-20,-100),coordinate(-20,100)]);
        const pending=f.service.setAutomaticRoutes([changed],pose(-20));await flush();
        assert.ok(resume,'the newly occupied collider gets a separate preparation slot');
        assert.ok(resident.every(p=>f.items.includes(p)),'resident lining is retained while preparation is suspended');
        assert.equal(f.service.intersects(pose(0),pose(0,4)),false,'resident cut remains unchanged during the yield');
        f.service.dispose();resume();
        assert.equal((await pending).cancelled,true);assert.equal(f.items.length,0);
        assert.ok(opportunities>=3);
    }finally{f.service.dispose();}
});

test('empty terrain failures get a bounded provider retry on the next matching scan',async()=>{
    let clock=0,ready=false;const sizes=[];
    const f=fixture({now:()=>clock,sampleTerrain:async points=>{
        sizes.push(points.length);if(!ready)throw Error('temporary');return points.map(()=>500);
    }});
    f.viewer.scene.globe.getHeight=()=>ready?500:undefined;
    f.service.setDiagnosticsEnabled(true);
    try{
        const refresh=()=>f.service.setAutomaticRoutes([routes[0]],pose(20));
        const first=await refresh();assert.equal(first.count,0);
        assert.equal(f.service.performanceDiagnostics().visual.retryableTerrain,true);
        ready=true;clock=1000;assert.equal((await refresh()).reused,true);
        clock=2600;assert.equal((await refresh()).count,1);
        assert.equal(f.service.performanceDiagnostics().visual.refinedCenterline,false);
        assert.deepEqual(sizes,[17,14]);
        clock=6000;assert.equal((await refresh()).reused,true);
    }finally{f.service.dispose();}
});

test('empty classified viewport requests bounded flight context and leaves good windows alone',async()=>{
    let clock=0;
    const f=fixture({now:()=>clock});
    try{
        f.service.setDiagnosticsEnabled(true);
        assert.equal(f.service.flightCoverageTarget(pose(0)),null);
        const source={...routes[0],generationAllowed:false};
        await f.service.setAutomaticRoutes([source],pose(0));
        clock=1000;assert.equal(f.service.flightCoverageTarget(pose(0)).longitude,pose(0).longitude);
        clock=4000;assert.equal(f.service.flightCoverageTarget(pose(400)),null);
        clock=14000;assert.equal(f.service.flightCoverageTarget(pose(50)),null);
        clock=15000;assert.ok(f.service.flightCoverageTarget(pose(400)));
        assert.equal(f.service.performanceDiagnostics().visual.emptyWindowQueries,2);
        await f.service.setAutomaticRoutes([routes[0]],pose(0));
        clock=31000;assert.equal(f.service.flightCoverageTarget(pose(0)),null);
    }finally{f.service.dispose();}
});

test('flight groups detailed terrain probes without combining mesh builds or bridge picks',async()=>{
    const sizes=[],builds=[];
    const f=fixture({sampleTerrain:async points=>{sizes.push(points.length);return points.map(()=>500);},
        yieldToFrame:async()=>{builds.push(f.builds.length);}});
    f.service.setDiagnosticsEnabled(true);
    try{
        await f.service.setAutomaticRoutes(routes,pose(0));
        const stats=f.service.performanceDiagnostics().visual;
        assert.equal(stats.terrainBatches,2);assert.equal(stats.terrainRoutes,4);
        assert.deepEqual(sizes,[42,14]);assert.deepEqual(builds,[1,2,3]);
        assert.equal(stats.admitted,4);
    }finally{f.service.dispose();}
});

test('grade conflicts trigger a consistent detailed centreline on a new flight window',async()=>{
    const sizes=[];
    const f=fixture({sampleTerrain:async points=>{sizes.push(points.length);return points.map(()=>500);}});
    f.service.setDiagnosticsEnabled(true);
    f.viewer.scene.globe.getHeight=p=>p.longitude>origin[0]*Math.PI/180+.000003?540:500;
    try{
        await f.service.setAutomaticRoutes([routes[0]],pose(0));
        const first=f.service.performanceDiagnostics().visual;
        assert.equal(first.geometryFailures.grade,1,JSON.stringify(first));
        assert.equal(first.admitted,0);
        await f.service.setAutomaticRoutes([routes[0]],pose(350));
        const second=f.service.performanceDiagnostics().visual;
        assert.equal(second.refinedCenterline,true);assert.equal(second.admitted,1);
        assert.deepEqual(sizes,[14,17]);
    }finally{f.service.dispose();}
});

test('automatic tunnel batches reuse exact provider data only across matching fresh windows',async()=>{
    let clock=0,owner={},requests=0,fail=false;
    const f=fixture({now:()=>clock,terrainSampleOwner:()=>owner,
        sampleTerrain:async points=>{requests++;return points.map(()=>fail?NaN:500);}});
    f.service.setDiagnosticsEnabled(true);
    const refresh=async()=>{
        f.service.setAutomaticEnabled(false);f.service.setAutomaticEnabled(true);
        return f.service.setAutomaticRoutes([routes[0]],pose(0));
    };
    try{
        await refresh();assert.equal(requests,1);
        clock=2000;await refresh();assert.equal(requests,1);
        assert.equal(f.service.performanceDiagnostics().visual.terrainBatchHits,1);
        assert.equal(f.service.performanceDiagnostics().visual.terrainPointsReused,14);
        clock=90000;await refresh();assert.equal(requests,2);
        owner={};await refresh();assert.equal(requests,3);
        owner={};fail=true;await refresh();await refresh();assert.equal(requests,5);
        owner=null;fail=false;await refresh();await refresh();assert.equal(requests,7);
    }finally{f.service.dispose();}
});
