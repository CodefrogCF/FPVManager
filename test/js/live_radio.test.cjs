const {test}=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../../web/features/signal/live_radio.js');
function setup(options={}){
    let now=0,calls=0,levels=[],resolve=null,fail=false,defer=false,availability=true;const events=[],layers=[],stations=[],nodes=new Map(),sampleSizes=[];
    const doc={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{dataset:{},listeners:{},addEventListener(k,v){this.listeners[k]=v;}});return nodes.get(id);}};
    const C={Cartographic:{fromDegrees:(longitude,latitude)=>({latitude,longitude})},sampleTerrainMostDetailed:async(provider,positions)=>{
        calls++;sampleSizes.push(positions.length);levels.push('most-detailed');if(defer)await new Promise(r=>resolve=r);return positions.map(p=>({...p,height:fail?NaN:1000}));
    }};
    const layer={set:c=>layers.push(c),clear:()=>layers.push(null),setStation:c=>stations.push(c),dispose:()=>layers.push('disposed')};
    const api=create({C,viewer:{},terrain:{sample:(fn)=>fn(availability?{availability:{}}:{})},ready:()=>true,emit:(type,p)=>events.push({type,...p}),doc,layer,clock:()=>now,wallClock:()=>100000+now,...options});
    return {api,events,layers,stations,nodes,sampleSizes,clock:n=>now=n,get calls(){return calls;},levels,get resolve(){return resolve;},set defer(v){defer=v;},set fail(v){fail=v;},set availability(v){availability=v;}};
}
const command={positions:[{latitude:46.7,longitude:8.4},{latitude:46.701,longitude:8.4}]};

test('valid vertical observations reach the RF model using antenna-to-aircraft slant distance',()=>{
    const p=setup();
    try{
        p.api.monitor({enabled:true,revision:1,rfProfiles:{video:{eirpDbm:14},control:{eirpDbm:14}}});
        p.api.observe({active:true,paused:false,flightId:1});
        p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',
            distanceMeters:48,observation:{quality:'valid',ageMs:0},
            pilot:{latitude:47,longitude:8,height:502},
            rays:[{latitude:47,longitude:8,height:550,state:'noSampledObstruction'}],
            assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',
                controlLink:'unknown',videoLink:'unknown',sampleCount:2,
                minimumClearanceMeters:2,minimumFresnelMarginMeters:2}});
        const assessment=p.api.assessment();
        assert.equal(assessment.observation.quality,'valid');
        assert.equal(assessment.visibility,'clear');
        assert.equal(assessment.controlLink.source,'rfModel');
        assert.equal(assessment.controlLink.distanceMeters,48);
        assert.ok(Number.isFinite(assessment.controlLink.quality));
        assert.ok(assessment.controlLink.quality>0);
        assert.equal(assessment.videoLink.source,'rfModel');
        assert.equal(assessment.videoLink.distanceMeters,48);
        assert.equal(p.nodes.get('hud-live-radio').dataset.state,'noSampledObstruction');
        p.api.set({revision:3,state:'unknown',rays:[],observation:{quality:'unknown',ageMs:0},
            assessment:{visibility:'unknown',source:'unavailable',confidence:'unavailable',
                controlLink:'unknown',videoLink:'unknown'}});
        assert.equal(p.api.assessment().controlLink,'unknown',
            'Missing terrain must not be turned into a recovered RF observation above home');
    }finally{p.api.dispose();}
});

test('default sampling timers preserve browser Window receiver semantics',async()=>{
    const nativeSet=globalThis.setTimeout,nativeClear=globalThis.clearTimeout;
    let started=0,cleared=0,api;
    globalThis.setTimeout=function(fn,ms){'use strict';
        if(this!==undefined&&this!==globalThis)throw TypeError('Illegal invocation');
        started++;return Reflect.apply(nativeSet,globalThis,arguments);
    };
    globalThis.clearTimeout=function(id){'use strict';
        if(this!==undefined&&this!==globalThis)throw TypeError('Illegal invocation');
        cleared++;return Reflect.apply(nativeClear,globalThis,arguments);
    };
    try{
        const p=setup();api=p.api;
        const result=await api.sample(command,new AbortController().signal);
        assert.deepEqual(result.heights,[1000,1000]);
        assert.equal(p.calls,1,'a host timer must not fail before terrain sampling');
        assert.ok(started>0);assert.ok(cleared>0);
        assert.equal(api.diagnostics().activeRequests,0);
    }finally{
        globalThis.setTimeout=nativeSet;globalThis.clearTimeout=nativeClear;
        api?.dispose();
    }
});
test('live pose bridge is opt-in and bounded; controls expose settings without sharing per-frame telemetry',()=>{
    const p=setup(),state={active:true,paused:false,flightId:1,position:{latitude:46.7,longitude:8.4},height:1100,home:{latitude:46.7,longitude:8.3}};
    p.api.observe(state);assert.equal(p.events.length,0);p.api.monitor({enabled:true,revision:1});
    for(let i=0;i<120;i++){p.clock(i*1000/60);p.api.observe(state);}
    assert.equal(p.events.length,3);p.api.observe({...state,active:false},true);assert.equal(p.events.at(-1).active,false);
    p.nodes.get('hud-live-radio').listeners.click();assert.equal(p.events.at(-1).type,'flight-radio-settings-request');
    p.nodes.get('flight-radio-enabled').checked=false;p.nodes.get('flight-radio-enabled').listeners.change();assert.equal(p.events.at(-1).enabled,false);
    p.api.monitor({enabled:false,revision:3});assert.equal(p.nodes.get('hud-live-radio').hidden,true);
    assert.throws(()=>p.api.monitor({enabled:'yes',revision:3}));
});
test('highest-available terrain samples are cached exactly, expire and are invalidated with terrain',async()=>{
    const p=setup(),signal=new AbortController().signal;
    assert.deepEqual((await p.api.sample(command,signal)).heights,[1000,1000]);assert.deepEqual(p.levels,['most-detailed']);
    await p.api.sample(command,signal);assert.equal(p.calls,1);
    p.clock(30000);await p.api.sample(command,signal);assert.equal(p.calls,2);
    p.api.terrainChanged();await p.api.sample(command,signal);assert.equal(p.calls,3);
    p.fail=true;p.api.terrainChanged();await assert.rejects(p.api.sample(command,signal),/Incomplete/);
    p.fail=false;await p.api.sample(command,signal);assert.equal(p.calls,5);
    await assert.rejects(p.api.sample({positions:Array(4097).fill(command.positions[0])},signal));
    await assert.rejects(p.api.sample({positions:[{latitude:91,longitude:0}]},signal));
});

test('fused fast-flight profiles cross one logical request within the shared geometry bound',async()=>{
    const p=setup(),signal=new AbortController().signal;
    try{
        const positions=count=>Array.from({length:count},(_,i)=>({latitude:46.7,longitude:8.4+i*.000001}));
        const fused=await p.api.sample({positions:positions(511)},signal);
        assert.equal(fused.heights.length,511);assert.ok(fused.heights.every(h=>h===1000));
        assert.deepEqual(p.sampleSizes,[511],'a fused profile must not become multiple bridge/native batches');
        assert.equal(fused.diagnostics.sampleCount,511);
        p.api.terrainChanged();
        const maximum=await p.api.sample({positions:positions(4096)},signal);
        assert.equal(maximum.heights.length,4096);assert.equal(p.calls,2);
        assert.equal(p.api.diagnostics().cacheEntries,4096,'the existing exact-height cache remains bounded');
        await assert.rejects(p.api.sample({positions:positions(4097)},signal),error=>error.category==='INVALID_RESULT');
        assert.equal(p.calls,2,'oversized geometry must fail before terrain I/O');
    }finally{p.api.dispose();}
});

test('a fused 511-point terrain request retains four detailed-tile workers and exact heights',async()=>{
    let active=0,peak=0,requests=0,fallback=0;
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:p=>({x:Math.round((p.longitude-8.4)*1e6),y:0}),tileXYToRectangle:()=>({})},
        async requestTileGeometry(){requests++;active++;peak=Math.max(peak,active);
            await Promise.resolve();active--;return {interpolateHeight:(_rect,lon)=>500+lon};}};
    const p=setup({terrain:{provider,sample:fn=>fn(provider)},C:{
        Cartographic:{fromDegrees:(longitude,latitude)=>({latitude,longitude})},
        sampleTerrainMostDetailed:async()=>{fallback++;throw Error('Unexpected fallback');}}});
    try{
        const positions=Array.from({length:511},(_,i)=>({latitude:46.7,longitude:8.4+i*.000001}));
        const result=await p.api.sample({positions},new AbortController().signal);
        assert.equal(result.heights.length,511);
        result.heights.forEach((height,i)=>assert.equal(height,500+positions[i].longitude));
        assert.equal(requests,511);assert.equal(peak,4);assert.equal(active,0);assert.equal(fallback,0);
        assert.equal(p.api.diagnostics().cachedTiles,256,'decoded terrain retention respects the expanded bounded working set');
        assert.ok(p.api.terrainCacheDiagnostics().estimatedBytes<=48*1024*1024);
    }finally{p.api.dispose();}
});
test('missing detailed-terrain availability cannot be presented as clear terrain',async()=>{
    const p=setup(),signal=new AbortController().signal;
    p.availability=false;
    await assert.rejects(p.api.sample(command,signal),/Detailed live terrain unavailable/);
    assert.equal(p.calls,0,'no fixed-level fallback that could miss a ridge');
    p.availability=true;
    const result=await p.api.sample(command,signal);
    assert.deepEqual(result.heights,[1000,1000]);
    assert.equal(result.samplingMethod,'most-detailed-available');
});
test('overlapping queries are bounded, late terrain and cancelled responses never populate the cache',async()=>{
    const p=setup();p.defer=true;const abort=new AbortController(),pending=p.api.sample(command,abort.signal);
    await assert.rejects(p.api.sample(command,new AbortController().signal),/already running/);assert.equal(p.calls,1);
    p.api.terrainChanged();p.resolve();await assert.rejects(pending,/changed/);
    p.defer=false;await p.api.sample(command,new AbortController().signal);assert.equal(p.calls,2);
    p.api.terrainChanged();p.defer=true;const cancelled=p.api.sample(command,abort.signal);abort.abort();p.resolve();await assert.rejects(cancelled);
    p.defer=false;await p.api.sample(command,new AbortController().signal);assert.equal(p.calls,4);
    p.api.dispose();await assert.rejects(p.api.sample(command,new AbortController().signal));
});
test('terrain provider change releases obsolete query slot before its promise settles',async()=>{
    const p=setup(),signal=new AbortController().signal;
    p.defer=true;
    const stale=p.api.sample(command,signal);
    const finishStale=p.resolve;
    p.api.terrainChanged();
    p.defer=false;
    const fresh=await p.api.sample(command,signal);
    assert.deepEqual(fresh.heights,[1000,1000]);
    assert.equal(p.calls,2,'do not block the new terrain behind obsolete requests');
    finishStale();
    await assert.rejects(stale,/changed/);
    await p.api.sample(command,signal);
    assert.equal(p.calls,2,'late old results must not clear the new cache');
    p.api.dispose();
});
test('old results cannot restore a clear status after settings, terrain changes or disabling',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:1});
    const result={revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',rays:[{state:'noSampledObstruction'}],message:'Sampled'};
    p.api.set(result);assert.equal(p.nodes.get('hud-live-radio').dataset.state,'noSampledObstruction');
    p.clock(6000);p.api.observe({active:true,paused:false,flightId:1});assert.equal(p.nodes.get('hud-live-radio').dataset.state,'unknown');
    p.api.set({...result,expiresAtMs:111000});
    p.api.terrainChanged();const n=p.layers.length;p.api.set(result);assert.equal(p.layers.length,n);assert.equal(p.nodes.get('hud-live-radio').dataset.state,'unknown');
    p.api.observe({active:true,paused:false,flightId:2});p.api.set({...result,revision:3,expiresAtMs:111000});assert.equal(p.nodes.get('hud-live-radio').dataset.state,'unknown');
    p.api.monitor({enabled:false,revision:4});p.api.set({...result,revision:5});assert.equal(p.nodes.get('hud-live-radio').hidden,true);
    p.api.monitor({enabled:true,revision:6});assert.throws(()=>p.api.set({revision:6,flightId:2,state:'noSampledObstruction',rays:[]}));
    p.api.dispose();assert.equal(p.layers.at(-1),'disposed');
});
test('terrain cache has a bounded capacity',async()=>{
    const p=setup(),signal=new AbortController().signal;
    for(let batch=0;batch<17;batch++)await p.api.sample({positions:Array.from({length:256},(_,i)=>({latitude:46.7,longitude:8+(batch*256+i)*.000001}))},signal);
    assert.equal(p.calls,17);await p.api.sample({positions:[{latitude:46.7,longitude:8}]},signal);assert.equal(p.calls,18);
});

test('station selection, visibility flags and LOS rays are independent',()=>{
    const p=setup();
    p.api.monitor({enabled:true,revision:1,useSpawn:false,showGroundStationMarker:true,showSignalPath:false});
    p.api.station({revision:1,position:{latitude:47.0,longitude:8.0}});
    assert.equal(p.stations.at(-1).latitude,47);
    p.api.observe({active:true,paused:false,flightId:1});
    p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'obstructed',rays:[{state:'obstructed'}],message:'Terrain obstruction'});
    assert.equal(p.layers.at(-1),null,'hide sight line, not the assessment status');
    assert.equal(p.nodes.get('hud-live-radio').dataset.state,'obstructed');
    assert.equal(p.stations.at(-1).longitude,8,'station survives unknown/ray clearing');
    p.api.station({revision:1,position:{latitude:47,longitude:8.5}});
    assert.equal(p.stations.at(-1).longitude,8,'reject older station updates');
    p.api.monitor({enabled:true,revision:3,useSpawn:false,showGroundStationMarker:false,showSignalPath:true});
    p.api.station({revision:3,position:{latitude:47,longitude:8.5}});
    assert.equal(p.stations.at(-1),null,'visibility controls station independently');
    p.api.monitor({enabled:false,revision:4});
    assert.equal(p.stations.at(-1),null);
    assert.throws(()=>p.api.monitor({enabled:true,revision:5,showSignalPath:5}));
    p.api.monitor({enabled:true,revision:5});
    assert.throws(()=>p.api.station({revision:5,position:{latitude:91,longitude:8}}),/Invalid/);
    p.api.dispose();
});

test('link assessment is immutable, expires, and cannot equate geometric loss with RC loss',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:1});
    const assessment={visibility:'obstructed',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:22};
    const record={revision:2,flightId:1,expiresAtMs:105000,state:'obstructed',rays:[{state:'obstructed'}],assessment};
    p.api.set(record);
    assert.equal(p.api.assessment().visibility,'obstructed');
    assert.equal(p.api.assessment().controlLink,'unknown');
    assert.equal(Object.isFrozen(p.api.assessment()),true);
    assert.throws(()=>p.api.set({...record,revision:3,assessment:{...assessment,controlLink:'lost'}}),/Inconsistent/);
    p.clock(6000);p.api.observe({active:true,paused:false,flightId:1});
    assert.equal(p.api.assessment().visibility,'unknown');
    p.api.dispose();
});

test('explicit modelled RC/video readings are accepted independently, while terrain-only values stay unknown',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:1});
    const assessment={visibility:'clear',source:'sampledTerrain',confidence:'approximate',
        controlLink:{quality:.9,source:'estimatedModel'},videoLink:{quality:.23,source:'rfModel'}};
    const command={revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',
        rays:[{state:'noSampledObstruction'}],assessment};
    p.api.set(command);
    assert.equal(p.api.assessment().controlLink.quality,.9);
    assert.equal(p.api.assessment().videoLink.quality,.23);
    assert.throws(()=>p.api.set({...command,revision:3,assessment:{...assessment,controlLink:{quality:1.5,source:'rfModel'}}}),/Inconsistent/);
    assert.throws(()=>p.api.set({...command,revision:3,assessment:{...assessment,videoLink:{quality:0,source:'measured'}}}),/Inconsistent/);
    p.clock(6000);p.api.observe({active:true,paused:false,flightId:1});
    assert.equal(p.api.assessment().videoLink,'unknown');
    p.api.dispose();
});

test('automatic RF estimation exposes independent simulated links, supports CE custom profiles and never treats missing terrain as loss',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1,rfProfiles:{video:{eirpDbm:14},control:{eirpDbm:14}}});
    p.api.observe({active:true,paused:false,flightId:1});
    const assessment={visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',
        minimumClearanceMeters:20,minimumFresnelMarginMeters:10};
    const sample={revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',
        pilot:{latitude:47,longitude:8,height:1200},
        rays:[{state:'noSampledObstruction',latitude:47,longitude:8.01,height:1200,ground:1000}],assessment};
    p.api.set(sample);
    assert.equal(p.api.assessment().controlLink.source,'rfModel');
    assert.equal(p.api.assessment().videoLink.source,'rfModel');
    assert.ok(p.api.assessment().controlLink.quality>=p.api.assessment().videoLink.quality);
    p.api.setTrainingRc(0);assert.equal(p.api.assessment().controlLink.quality,0);
    assert.ok(p.api.assessment().videoLink.quality>=0);
    p.api.setTrainingRc(null);
    p.api.set({...sample,revision:3,state:'unknown',rays:[],assessment:{visibility:'unknown',source:'unavailable',confidence:'unavailable',controlLink:'unknown',videoLink:'unknown'}});
    assert.equal(p.api.assessment().controlLink,'unknown');
});

test('fast flight uses bounded faster pose updates and reports modeled speed',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    const state={active:true,paused:false,flightId:1,position:{latitude:47,longitude:8},
        home:{latitude:47,longitude:8},height:1100,speed:60};
    p.api.observe(state);assert.equal(p.events.length,1);assert.equal(p.events[0].speed,60);
    p.clock(119);p.api.observe(state);assert.equal(p.events.length,1);
    p.clock(120);p.api.observe(state);assert.equal(p.events.length,2);
    p.clock(239);p.api.observe(state);assert.equal(p.events.length,2);
    p.clock(240);p.api.observe(state);assert.equal(p.events.length,3);
    p.api.dispose();
});

test('live radio details show model-derived range separately from geometry, never invented data',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:10});
    const sample={revision:2,flightId:10,expiresAtMs:105000,state:'noSampledObstruction',
        pilot:{latitude:47,longitude:8,height:1100},rays:[{state:'noSampledObstruction',latitude:47,longitude:8.01,height:1200}],
        assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown'}};
    p.api.set(sample);
    const details=p.nodes.get('flight-radio-status').textContent;
    assert.match(details,/SIM Video: .* dB reserve; free-space .* km/);
    assert.match(details,/RC: .* dB reserve; free-space .* km/);
    p.api.set({...sample,revision:3,state:'unknown',rays:[],assessment:{visibility:'unknown',source:'unavailable',confidence:'unavailable',controlLink:'unknown',videoLink:'unknown'}});
    assert.doesNotMatch(p.nodes.get('flight-radio-status').textContent,/free-space/);
    p.api.dispose();
});

test('limited extended-range terrain keeps both links unknown while displaying free-space diagnostics',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:1});
    const limited={visibility:'clear',source:'sampledTerrain',confidence:'limited',controlLink:'unknown',videoLink:'unknown',
        sampleCount:160,maximumSampleGapMeters:520,samplingTier:'extendedRange'};
    p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',
        distanceMeters:48000,
        sampling:{tier:'extendedRange',samples:160,coarseSamples:96,refinedSamples:64,queries:2,maximumGapMeters:520,limited:true},
        pilot:{latitude:47,longitude:8,height:950},
        rays:[{latitude:47.4,longitude:8,height:1200,ground:500,state:'noSampledObstruction'}],
        assessment:limited});
    assert.equal(p.api.assessment().controlLink,'unknown');
    assert.equal(p.api.assessment().videoLink,'unknown');
    assert.throws(()=>p.api.set({revision:3,flightId:1,expiresAtMs:105000,
        state:'noSampledObstruction',rays:[{state:'noSampledObstruction'}],
        assessment:{...limited,controlLink:{quality:1,source:'rfModel'}}}),/Inconsistent/);
    assert.equal(p.nodes.get('hud-live-radio').dataset.state,'unknown');
    assert.match(p.nodes.get('flight-radio-status').textContent,/LIMITED/);
    assert.match(p.nodes.get('flight-radio-status').textContent,/SIM free-space ONLY/);
    p.api.set({revision:3,state:'unknown',distanceMeters:60000,rays:[]});
    assert.equal(p.api.assessment().controlLink,'unknown');
    assert.match(p.nodes.get('flight-radio-status').textContent,/free-space ONLY/);
    p.api.dispose();
});


test('11 km sampled blockage in sparse terrain supplies visibly qualified RF estimates and opt-in RC failsafe',()=>{
    const failsafe=require('../../web/features/signal/simulated_failsafe.js');
    const p=setup();p.api.monitor({enabled:true,revision:1});
    p.api.observe({active:true,paused:false,flightId:18});
    p.api.set({revision:2,flightId:18,expiresAtMs:105000,state:'obstructed',
        distanceMeters:11389,
        sampling:{tier:'mediumRange',samples:160,coarseSamples:96,refinedSamples:64,
            queries:2,maximumGapMeters:420,limited:true},
        pilot:{latitude:47,longitude:8,height:1000},
        rays:[{latitude:47,longitude:8.15,height:1150,ground:1200,state:'obstructed'}],
        assessment:{visibility:'obstructed',source:'sampledTerrain',confidence:'limited',
            sampleCount:160,minimumClearanceMeters:-40,minimumFresnelMarginMeters:-70,
            controlLink:'unknown',videoLink:'unknown'}});
    const assessed=p.api.assessment();
    assert.equal(assessed.confidence,'limited');
    assert.equal(assessed.controlLink.source,'rfModel');
    assert.equal(assessed.videoLink.source,'rfModel');
    assert.equal(assessed.controlLink.detail,'sampledObstructionOnly');
    assert.match(p.nodes.get('flight-radio-status').textContent,/sampled obstruction/);
    assert.match(p.nodes.get('flight-radio-status').textContent,/LIMITED/);
    assert.equal(p.nodes.get('hud-live-radio').dataset.state,'obstructed');
    // An explicitly enabled model-based RC failsafe, not the geometric label,
    // may consume the quality estimate after its normal activation delay.
    const machine=failsafe.create({enabled:true,mode:'hold',activationDelaySeconds:.6});
    for(let i=0;i<9;i++)machine.step(.1,assessed);
    assert.equal(machine.status().phase,'hold');
    const off=failsafe.create({enabled:false});
    for(let i=0;i<9;i++)off.step(.1,assessed);
    assert.equal(off.status().phase,'normal');
    p.clock(6000);p.api.observe({active:true,paused:false,flightId:18});
    assert.equal(p.api.assessment().controlLink,'unknown');
});

test('renderer live RF reuses decoded highest-LOD terrain on new flight-ray coordinates and flushes it on terrain change',async()=>{
    const {create:make}=require('../../web/features/signal/live_radio.js');
    let geometryCalls=0,fallBackCalls=0;
    const P={availability:{computeMaximumLevelAtPosition:()=>15},
        tilingScheme:{positionToTileXY:()=>({x:3,y:7}),tileXYToRectangle:()=>({west:8,east:9,south:46,north:47})},
        requestTileGeometry(){geometryCalls++;return Promise.resolve({interpolateHeight:(_r,lon,lat)=>lon*5+lat});}};
    const C={Cartographic:{fromDegrees:(longitude,latitude)=>({longitude,latitude})},
        sampleTerrainMostDetailed:async(_,positions)=>{fallBackCalls++;return positions.map(p=>({...p,height:999}));}};
    const nodes=new Map();
    const api=make({C,viewer:{},terrain:{sample:fn=>fn(P)},ready:()=>true,emit:()=>{},
        layer:{clear(){},setStation(){},dispose(){}},doc:{getElementById(id){
            if(!nodes.has(id))nodes.set(id,{dataset:{},addEventListener(){}});
            return nodes.get(id);}},clock:()=>0,wallClock:()=>100000});
    const signal=new AbortController().signal;
    const a=await api.sample({positions:[{latitude:46.2,longitude:8.1},{latitude:46.4,longitude:8.3}]},signal);
    const b=await api.sample({positions:[{latitude:46.6,longitude:8.7}]},signal);
    assert.equal(geometryCalls,1);
    assert.equal(fallBackCalls,0);
    assert.deepEqual(a.heights,[86.7,87.9]);
    assert.deepEqual(b.heights,[90.1]);
    api.terrainChanged();
    await api.sample({positions:[{latitude:46.8,longitude:8.8}]},signal);
    assert.equal(geometryCalls,2,'terrain changes invalidate decoded tile geometry');
    api.dispose();
});
function deterministicTimers(){
    let now=0,id=0;const pending=new Map();
    return {clock:()=>now,setTimeout(fn,ms){const key=++id;pending.set(key,{at:now+ms,fn});return key;},
        clearTimeout(key){pending.delete(key);},advance(ms){now+=ms;
            for(;;){const next=[...pending].filter(([,v])=>v.at<=now).sort((a,b)=>a[1].at-b[1].at)[0];
                if(!next)break;pending.delete(next[0]);next[1].fn();}},get size(){return pending.size;}};
}
const flushMicrotasks=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};

test('high-latency sampling completes with monotonic request diagnostics before its finite deadline',async()=>{
    const timers=deterministicTimers(),p=setup({timers,clock:timers.clock,sampleTimeoutMs:100});
    p.defer=true;const pending=p.api.sample({...command,generation:4,analysisRequestId:12},new AbortController().signal);
    assert.equal(p.api.diagnostics().active,1);timers.advance(90);await flushMicrotasks();
    assert.equal(p.api.diagnostics().active,1);
    p.resolve();const result=await pending;
    assert.deepEqual(result.heights,[1000,1000]);assert.equal(result.diagnostics.requestId,12);
    assert.equal(result.diagnostics.generation,4);assert.equal(result.diagnostics.durationMs,90);
    assert.equal(result.diagnostics.validSamples,2);assert.equal(result.diagnostics.missingSamples,0);
    assert.equal(p.api.diagnostics().latencyP50Ms,90);assert.equal(p.api.diagnostics().latencyP95Ms,90);
    assert.equal(timers.size,0);p.api.dispose();
});

test('a sampler ignoring cancellation cannot keep the timeout slot busy or overwrite fresh cache',async()=>{
    const timers=deterministicTimers(),p=setup({timers,clock:timers.clock,sampleTimeoutMs:100});
    p.defer=true;const pending=p.api.sample({...command,generation:1},new AbortController().signal),finishOld=p.resolve;
    timers.advance(100);await assert.rejects(pending,error=>error.category==='TIMEOUT');
    assert.equal(p.api.diagnostics().active,0);assert.equal(p.api.diagnostics().consecutiveFailures,1);
    p.defer=false;const recovered=await p.api.sample({...command,generation:1},new AbortController().signal);
    assert.deepEqual(recovered.heights,[1000,1000]);assert.equal(p.api.diagnostics().consecutiveFailures,0);
    p.fail=true;finishOld();await flushMicrotasks();p.fail=false;
    assert.deepEqual((await p.api.sample(command,new AbortController().signal)).heights,[1000,1000]);
    assert.equal(p.calls,2);assert.equal(timers.size,0);p.api.dispose();
});

test('analysis generation supersedes an obsolete query while identical-generation overlap stays bounded',async()=>{
    const p=setup();p.defer=true;
    const obsolete=p.api.sample({...command,generation:1,analysisRequestId:11},new AbortController().signal),finish=p.resolve;
    const rejected=assert.rejects(obsolete,error=>error.category==='SUPERSEDED');
    await assert.rejects(p.api.sample({...command,generation:1},new AbortController().signal),error=>error.category==='PENDING');
    p.defer=false;
    const fresh=await p.api.sample({...command,generation:2,analysisRequestId:13},new AbortController().signal);
    await rejected;assert.deepEqual(fresh.heights,[1000,1000]);
    finish();await flushMicrotasks();assert.equal(p.api.diagnostics().requestId,13);
    assert.equal(p.api.diagnostics().errorCategory,null);p.api.dispose();
});

test('duplicate coordinates are sampled once, missing data stays explicit and latency retention is bounded',async()=>{
    const p=setup(),signal=new AbortController().signal;
    const repeated={positions:[command.positions[0],command.positions[0],command.positions[1],command.positions[1]]};
    const result=await p.api.sample(repeated,signal);
    assert.deepEqual(result.heights,[1000,1000,1000,1000]);assert.deepEqual(p.sampleSizes,[2]);
    p.api.terrainChanged();p.fail=true;
    for(let i=0;i<140;i++)await assert.rejects(p.api.sample(command,signal),error=>error.category==='TERRAIN_UNAVAILABLE');
    assert.equal(p.api.diagnostics().consecutiveFailures,140);assert.equal(p.api.diagnostics().missingSamples,2);
    assert.equal(p.api.diagnostics().validSamples,0);assert.equal(p.api.diagnostics().latencyWindowSamples,128);
    assert.equal(p.api.diagnostics().cacheEntries,0);p.fail=false;
    await p.api.sample(command,signal);assert.equal(p.api.diagnostics().consecutiveFailures,0);p.api.dispose();
});

test('observation metadata ages from capture, stays uncertain through pending gaps, and manual training is explicit',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
    const valid={revision:2,flightId:1,expiresAtMs:104000,state:'obstructed',rays:[{state:'obstructed'}],
        observation:{quality:'valid',ageMs:1000},assessment:{visibility:'obstructed',source:'sampledTerrain',confidence:'approximate',
            controlLink:{quality:.01,source:'rfModel'},videoLink:'unknown'}};
    p.api.set(valid);const first=p.api.assessment();
    assert.equal(first.observation.ageMs,1000);assert.equal(first.observation.id,2);assert.equal(first.observation.enabled,true);
    p.clock(1000);assert.equal(p.api.assessment().observation.ageMs,2000);
    p.api.set({revision:3,state:'unknown',rays:[],observation:{quality:'pending',ageMs:2000},errorCategory:'PENDING'});
    const gap=p.api.assessment();assert.equal(gap.controlLink,'unknown');assert.equal(gap.observation.quality,'pending');
    assert.equal(gap.observation.ageMs,2000);assert.equal(gap.observation.id,2);assert.equal(gap.observation.errorCategory,'PENDING');assert.equal(p.api.rendererDiagnostics().observationErrorCategory,'PENDING');
    p.clock(5000);assert.equal(p.api.assessment().observation.ageMs,6000);
    p.api.set({...valid,revision:4,expiresAtMs:110000,observation:{quality:'valid',ageMs:5001}});
    assert.equal(p.api.assessment().observation.quality,'stale');assert.equal(p.api.assessment().controlLink,'unknown');
    p.api.setTrainingRc(0);assert.equal(p.api.assessment().observation.manual,true);
    assert.equal(p.api.assessment().observation.quality,'valid');assert.equal(p.api.assessment().observation.ageMs,0);
    p.api.setTrainingRc(null);p.api.monitor({enabled:false,revision:5});assert.equal(p.api.assessment().observation.enabled,false);
    p.api.dispose();
});

test('invalid link input cannot freshen the last valid observation',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
    const command={revision:2,flightId:1,expiresAtMs:105000,state:'obstructed',rays:[{state:'obstructed'}],
        assessment:{visibility:'obstructed',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown'}};
    p.api.set(command);p.clock(3000);
    assert.throws(()=>p.api.set({...command,revision:3,assessment:{...command.assessment,controlLink:{quality:9,source:'rfModel'}}}),/Inconsistent/);
    assert.equal(p.api.assessment().observation.ageMs,3000);assert.equal(p.api.assessment().observation.id,2);p.api.dispose();
});

test('late older-generation query cannot cancel a newer in-flight profile',async()=>{
    const p=setup();p.defer=true;
    const fresh=p.api.sample({...command,generation:8},new AbortController().signal);
    await assert.rejects(p.api.sample({...command,generation:7},new AbortController().signal),error=>error.category==='SUPERSEDED');
    assert.equal(p.api.diagnostics().active,1);assert.equal(p.calls,1);
    p.resolve();assert.deepEqual((await fresh).heights,[1000,1000]);p.api.dispose();
});

test('diagnostics are opt-in and retain bounded remote fields without changing live results',()=>{
    const p=setup();assert.equal(p.api.diagnosticsEnabled,false);
    p.api.setDiagnostics({enabled:true});assert.equal(p.api.diagnosticsEnabled,true);
    p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
    p.api.set({revision:2,state:'unknown',rays:[],diagnostics:{movementMeters:20,latencyP50Ms:100,
        dangerousNested:{unbounded:true},badNumber:Infinity},distanceMeters:3000});
    const diagnostic=p.api.diagnostics();assert.equal(diagnostic.enabled,true);assert.equal(diagnostic.movementMeters,20);
    assert.equal(diagnostic.dangerousNested,undefined);assert.equal(diagnostic.badNumber,undefined);
    assert.equal(diagnostic.distanceMeters,3000);assert.equal(diagnostic.observationQuality,'unknown');
    p.api.setDiagnostics({enabled:false});assert.equal(p.api.diagnosticsEnabled,false);p.api.dispose();
});

test('bridge transit cannot freshen the terrain capture age',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
    p.clock(2000);
    p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',
        rays:[{state:'noSampledObstruction'}],observation:{quality:'valid',ageMs:300}});
    assert.equal(p.api.assessment().observation.ageMs,2000,'the expired part of the original five-second budget includes transport');
    p.api.dispose();
});

test('exact-position cache rechecks finer terrain availability before reusing old heights',async()=>{
    let highest=7,requests=0;
    const provider={availability:{computeMaximumLevelAtPosition:()=>highest},
        tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry:async(_x,_y,level)=>{requests++;return {interpolateHeight:()=>level*100};}};
    const p=setup({terrain:{provider,sample:fn=>fn(provider)}}),signal=new AbortController().signal;
    assert.deepEqual((await p.api.sample(command,signal)).heights,[700,700]);assert.equal(requests,1);
    highest=8;
    assert.deepEqual((await p.api.sample(command,signal)).heights,[800,800]);assert.equal(requests,2,
        'a newly available finer mountain tile must replace memoized coordinates');p.api.dispose();
});

test('repeated insufficient clear profiles never refresh the last valid observation age or identity',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
    const clear={state:'noSampledObstruction',flightId:1,rays:[{state:'noSampledObstruction'}],
        assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',
            controlLink:{quality:.9,source:'rfModel'},videoLink:'unknown'}};
    p.api.set({...clear,revision:2,expiresAtMs:105000});
    const limited={...clear,assessment:{...clear.assessment,confidence:'limited',controlLink:'unknown'}};
    p.clock(1000);p.api.set({...limited,revision:3,expiresAtMs:106000,observation:{quality:'unknown',ageMs:0}});
    assert.equal(p.api.assessment().observation.quality,'unknown');
    assert.equal(p.api.assessment().observation.ageMs,1000);assert.equal(p.api.assessment().observation.id,2);
    p.clock(2000);p.api.set({...limited,revision:4,expiresAtMs:107000});
    assert.equal(p.api.assessment().observation.quality,'unknown','legacy limited-clear commands default to insufficient data');
    assert.equal(p.api.assessment().controlLink,'unknown');
    assert.equal(p.api.assessment().observation.ageMs,2000);assert.equal(p.api.assessment().observation.id,2);
    p.clock(6000);p.api.observe({active:true,paused:false,flightId:1});
    assert.equal(p.api.assessment().observation.ageMs,6000);assert.equal(p.api.assessment().observation.id,2);
    assert.equal(p.api.diagnostics().lastValidAgeMs,6000);p.api.dispose();
});

test('bounded provider reason is an observation hint and cannot supply RF evidence',()=>{
    const p=setup(),reason='BKG 3D Beta: RF height reference unverified';
    try{
        p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
        const missing=revision=>({revision,state:'unknown',rays:[],observation:{quality:'unknown',
            ageMs:null,errorCategory:'TERRAIN_UNAVAILABLE',reason}});
        p.api.set(missing(2));
        assert.equal(p.api.assessment().observation.reason,reason);
        assert.equal(p.api.assessment().controlLink,'unknown');assert.equal(p.api.assessment().videoLink,'unknown');
        assert.equal(p.api.assessment().observation.quality,'unknown');
        p.api.set({...missing(3),observation:{...missing(3).observation,reason:'x'.repeat(10000)}});
        assert.equal(p.api.assessment().observation.reason.length,160);
        p.api.set({revision:4,state:'unknown',rays:[]});
        assert.equal(p.api.assessment().observation.reason,null,'later results must not inherit a provider reason');
        p.api.set(missing(5));p.api.terrainChanged();
        assert.equal(p.api.assessment().observation.reason,null,'provider reset clears the old reason');
        p.api.monitor({enabled:true,revision:7});
        assert.equal(p.api.assessment().observation.reason,null);
    }finally{p.api.dispose();}
});

test('scenery affects both modeled links and partial clear paths remain uncertain',()=>{
 let mode='clear';const p=setup({sceneryPath:(_a,_b,f)=>({complete:mode!=='partial',obstructions:mode==='blocked'?3:0,fresnelIntrusion:false,lossDb:mode==='blocked'?(f>1000?150:120):0,materials:mode==='blocked'?['metal']:[],durationMs:.2})});
 try{p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
 const send=revision=>p.api.set({revision,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',distanceMeters:48,observation:{quality:'valid',ageMs:0},pilot:{latitude:47,longitude:8,height:502},rays:[{latitude:47,longitude:8,height:550,state:'noSampledObstruction'}],assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:2,minimumClearanceMeters:2,minimumFresnelMarginMeters:2}});
 send(2);const clear=p.api.assessment();mode='blocked';send(3);const blocked=p.api.assessment();assert.equal(blocked.visibility,'obstructed');assert.ok(blocked.controlLink.quality<clear.controlLink.quality);assert.ok(blocked.videoLink.quality<clear.videoLink.quality);assert.equal(blocked.scenery.control.obstructions,3);
 mode='partial';send(4);assert.equal(p.api.assessment().controlLink,'unknown');assert.equal(p.api.assessment().videoLink,'unknown');assert.equal(p.api.assessment().visibility,'unknown');
 assert.equal(p.api.assessment().observation.errorCategory,'SCENERY_INCOMPLETE');assert.equal(p.api.assessment().observation.reason,'Scenery coverage incomplete');
 }finally{p.api.dispose();}
});

test('ground station terrain retention works with a hidden marker and clears on monitor changes',async()=>{
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},requestTileGeometry:()=>Promise.resolve({interpolateHeight:()=>500})};
    const p=setup({terrain:{provider,sample:fn=>fn(provider)},C:{Cartographic:{fromDegrees:(longitude,latitude)=>({longitude:longitude*Math.PI/180,latitude:latitude*Math.PI/180})},sampleTerrainMostDetailed:async()=>{throw Error('unexpected fallback');}}});
    try{p.api.monitor({enabled:true,revision:1,showGroundStationMarker:false});p.api.station({revision:1,position:{latitude:46.7,longitude:8.4}});
        await p.api.sample(command,new AbortController().signal);assert.equal(p.api.diagnostics().stationCachedTiles,1);assert.equal(p.stations.length,0);
        p.api.monitor({enabled:false,revision:2});assert.equal(p.api.diagnostics().stationCachedTiles,0);
    }finally{p.api.dispose();}
});

test('quiescent benchmark suppresses new radio samples and preserves terrain cache',async()=>{
    const p=setup(),signal=new AbortController().signal;
    try{
        await p.api.sample(command,signal);assert.equal(p.calls,1);
        p.api.setQuiescent(true);await assert.rejects(p.api.sample(command,signal),/cooldown/);assert.equal(p.calls,1);
        p.api.setQuiescent(false);await p.api.sample(command,signal);assert.equal(p.calls,1);
    }finally{p.api.dispose();}
});

test('optional building RF uses both band profiles and incomplete coverage cannot establish recovery',()=>{
    const calls=[];let mode='incomplete';
    const p=setup({sceneryPath:(_a,_b,frequency)=>{calls.push(frequency);return mode==='off'?{complete:true,lossDb:0,obstructions:0,fresnelIntrusion:false}:
        {complete:mode==='ready',lossDb:mode==='ready'?(frequency>1000?60:35):0,obstructions:mode==='ready'?2:0,fresnelIntrusion:false,buildingRf:{complete:mode==='ready',obstructions:mode==='ready'?2:0}};}});
    try{
        p.api.monitor({enabled:true,revision:1});p.api.observe({active:true,paused:false,flightId:1});
        const send=revision=>p.api.set({revision,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',distanceMeters:100,observation:{quality:'valid',ageMs:0},pilot:{latitude:47,longitude:8,height:500},rays:[{latitude:47,longitude:8.001,height:500,state:'noSampledObstruction'}],assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:8,minimumClearanceMeters:30,minimumFresnelMarginMeters:25}});
        send(2);assert.deepEqual(calls,[868,5800]);assert.equal(p.api.assessment().controlLink,'unknown');assert.equal(p.api.assessment().videoLink,'unknown');assert.equal(p.api.assessment().observation.quality,'unknown');
        mode='ready';send(3);assert.equal(p.api.assessment().visibility,'obstructed');assert.equal(p.api.assessment().controlLink.estimatedSceneryLossDb,35);assert.equal(p.api.assessment().videoLink.estimatedSceneryLossDb,60);
        p.api.invalidateBuildingRf();assert.equal(p.api.assessment().controlLink,'unknown');
        mode='off';send(4);assert.equal(p.api.assessment().visibility,'clear');assert.equal(p.api.assessment().controlLink.estimatedSceneryLossDb,0);
    }finally{p.api.dispose();}
});

// A deterministic flight replay exercises the actual publication scheduling,
// not just the per-mesh continuation cache. Rays move between publications but
// are immutable within the additional work slices of each publication.
function movingContinuationFixture(options={}){
    const timers=deterministicTimers(),calls=[],byRay=new Map(),work=[];
    const report=(from,to,frequency,fraction,budget)=>{
        const key=JSON.stringify([from,to,frequency,fraction]),n=(byRay.get(key)??0)+1;byRay.set(key,n);
        calls.push({from:{...from},to:{...to},frequency,fraction,budget,key});
        const done=n>=4;return {complete:done,pendingTraversals:done?0:1,lossDb:0,obstructions:0,fresnelIntrusion:false};
    };
    const p=setup({timers,clock:timers.clock,wallClock:()=>100000+timers.clock(),sceneryPath:report,recordSceneryWork:n=>work.push(n),...options});
    p.api.monitor({enabled:true,revision:1});
    function pose(longitude=8.001,height=500,extra={}){p.api.observe({active:true,paused:false,flightId:1,position:{latitude:47,longitude},height,speed:30,...extra});}
    function send(revision,longitude=8.001,height=500,age=0){const c={revision,flightId:1,expiresAtMs:105000+timers.clock()-age,
        state:'noSampledObstruction',distanceMeters:100,observation:{quality:'valid',id:`capture-${revision}`,ageMs:age},
        pilot:{latitude:47,longitude:8,height:500},rays:[{latitude:47,longitude,height,state:'noSampledObstruction'}],
        assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:8,minimumClearanceMeters:30,minimumFresnelMarginMeters:25}};p.api.set(c);return c;}
    return {...p,timers,calls,byRay,work,pose,send};
}

test('moving live RF completes exact snapshots between bridge publications without renewing freshness or redrawing unchanged geometry',()=>{
    const f=movingContinuationFixture();try{
        for(let i=0;i<5;i++){
            const longitude=8.001+i*.00008;f.pose(longitude);const c=f.send(2+i,longitude,500,40);
            const layers=f.layers.length;
            assert.equal(f.api.assessment().controlLink,'unknown');assert.equal(f.api.diagnostics().sceneryContinuation.pending,true);
            // Mutating the caller's command must not change the stored ray.
            c.rays[0].longitude=9;
            for(let slice=1;slice<=3;slice++){f.pose(longitude+slice*.000006);f.timers.advance(16);}
            const a=f.api.assessment();assert.equal(a.visibility,'clear');assert.equal(a.observation.id,`capture-${2+i}`);assert.equal(a.observation.ageMs,88);
            assert.equal(a.observation.quality,'valid');assert.ok(a.controlLink.quality>0);assert.equal(f.layers.length,layers+1,'only completed state redraws');
            const latest=f.calls.slice(-8);assert.ok(latest.every(x=>x.to.longitude===longitude));
            assert.ok(latest.slice(2).every(x=>x.budget.workMs===2));assert.equal(new Set(latest.map(x=>x.key)).size,2);
            f.timers.advance(152);
        }
        assert.equal(f.api.diagnostics().sceneryContinuation.completed,5);assert.equal(f.api.diagnostics().sceneryContinuation.slices,15);assert.equal(f.work.length,15);
        assert.equal(f.api.diagnostics().sceneryContinuation.pending,false);assert.equal(f.events.filter(e=>e.type==='flight-radio-position').length,5);
    }finally{f.api.dispose();}
});

test('continuation stops at new snapshots, pose drift, mode changes, provider/catalog revisions and expiry',()=>{
    let geometry=1;const f=movingContinuationFixture({sceneryRevision:()=>geometry});try{
        f.pose();f.send(2);f.timers.advance(16);assert.equal(f.calls.length,4);
        f.pose(8.0012);f.timers.advance(16);assert.equal(f.calls.length,4);assert.equal(f.api.diagnostics().sceneryContinuation.pending,false);
        f.pose();f.send(3,8.00105);f.send(4,8.00106,500);f.timers.advance(16);assert.equal(f.calls.length,10,'only latest command owns the continuation');
        geometry++;f.timers.advance(16);assert.equal(f.calls.length,10);
        f.pose(8.0013);f.send(5,8.0013);f.pose(8.0013,500,{paused:true});f.timers.advance(16);assert.equal(f.calls.length,12);
        f.pose(8.0015);f.send(6,8.0015,500,4990);f.timers.advance(16);assert.equal(f.calls.length,14,'expired evidence cannot be completed');
        f.pose(8.0016);f.send(7,8.0016);f.api.terrainChanged();f.timers.advance(16);assert.equal(f.calls.length,16);
        f.pose(8.0017);f.send(10,8.0017);f.api.dispose();f.timers.advance(16);assert.equal(f.calls.length,18);
        assert.equal(f.timers.size,0);
    }finally{f.api.dispose();}
});

test('continuation is bounded and terminal incomplete work cannot establish RC recovery',()=>{
    let calls=0;const f=movingContinuationFixture({sceneryPath:()=>{calls++;return {complete:false,pendingTraversals:1,obstructions:0,lossDb:0,fresnelIntrusion:false};}});
    try{f.pose();f.send(2);for(let i=0;i<12;i++){f.pose();f.timers.advance(16);}
        assert.equal(calls,18);assert.equal(f.api.diagnostics().sceneryContinuation.budgetExhausted,1);
        assert.equal(f.api.assessment().controlLink,'unknown');assert.equal(f.api.assessment().visibility,'unknown');
        assert.equal(require('../../web/features/signal/simulated_failsafe.js').rcQuality(f.api.assessment()),null);
    }finally{f.api.dispose();}
});

test('regional continuation drift guard compares matching height datums and rejects missing conversion',()=>{
    let covered=true;const f=movingContinuationFixture({sceneryPose:p=>{if(!covered)throw Error('missing datum');return {...p,height:p.height+40};}});
    try{f.pose(8.001,460);f.send(2);assert.equal(f.api.diagnostics().sceneryContinuation.pending,true);
        f.timers.advance(16);covered=false;f.timers.advance(16);assert.equal(f.calls.length,4);assert.equal(f.api.diagnostics().sceneryContinuation.pending,false);
    }finally{f.api.dispose();}
});

test('captured moving flight observations complete real bundled FPC paths under deterministic interrupted quotas',()=>{
    const fs=require('node:fs'),C=require('../../web/cesium/index.cjs'),Collision=require('../../web/features/scenery/scenery_collision.js'),Maths=require('../../web/features/scenery/scenery_editor_math.js');
    const catalog=JSON.parse(fs.readFileSync('web/assets/scenery/catalog.json','utf8')).sceneries[0];
    const bytes=fs.readFileSync('web/assets/scenery/'+catalog.collisionAsset),mesh=Collision.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    const alignment=catalog.alignment,frame=Collision.transform(alignment),geo=xyz=>{const g=Maths.geographic(C,Maths.point(C,alignment,{x:xyz[0],y:xyz[1],z:xyz[2]}));return {longitude:g.longitude,latitude:g.latitude,height:g.ellipsoidHeightM};};
    const cache=Collision.createRfTraversalCache(),timers=deterministicTimers();let firstSlices=0,continuations=0;
    function report(trace,frequency){const loss=Collision.rfPathLoss(trace.hits.map(()=>({assumed:true,lossDb:0})),frequency,trace.fresnel);return {complete:trace.complete,obstructions:trace.hits.length,fresnelIntrusion:trace.fresnel,...loss};}
    const p=setup({timers,clock:timers.clock,wallClock:()=>100000+timers.clock(),sceneryPath:(a,b,f,fraction,work)=>{
        const trace=cache.trace(mesh,frame.local(a),frame.local(b),frame.scale,f,fraction,{nodes:512,triangles:256,clock:()=>0});
        if(work){continuations++;assert.equal(trace.reused,true);}else{firstSlices++;assert.equal(trace.reused,false);}
        return {...report(trace,f),pendingTraversals:trace.pending?1:0};
    }});
    try{p.api.monitor({enabled:true,revision:1});const pilot=geo([-12,4.5,-2]);
        for(let i=0;i<3;i++){
            const ray=geo([12+i*.1,4.5,-2]),revision=2+i;
            const observe=position=>p.api.observe({active:true,paused:false,flightId:1,position,height:position.height,speed:30});
            observe(ray);p.api.set({revision,flightId:1,expiresAtMs:105000+timers.clock(),state:'noSampledObstruction',distanceMeters:400,
                observation:{quality:'valid',id:revision,ageMs:0},pilot,rays:[{...ray,state:'noSampledObstruction'}],fraction:.6,
                assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',minimumClearanceMeters:30,minimumFresnelMarginMeters:25}});
            assert.equal(p.api.assessment().scenery.control.complete,false);
            for(let slice=1;slice<=8&&p.api.diagnostics().sceneryContinuation.pending;slice++){observe(geo([12+i*.1+slice*.025,4.5,-2]));timers.advance(16);}
            const a=p.api.assessment();assert.equal(a.observation.id,revision);assert.equal(a.scenery.control.complete,true);assert.equal(a.scenery.video.complete,true);
            for(const [band,f] of [['control',868],['video',5800]]){
                const expected=report(Collision.rfTrace(mesh,frame.local(pilot),frame.local(ray),frame.scale,f,.6,{nodes:mesh.nodeCount*2+1,triangles:mesh.triangleCount*2+1,clock:()=>0}),f);
                assert.ok(expected.obstructions>0);assert.deepEqual(Object.fromEntries(Object.keys(expected).map(k=>[k,a.scenery[band][k]])),expected);
            }
            timers.advance(200);
        }
        assert.equal(firstSlices,6);assert.ok(continuations>0);assert.equal(p.api.diagnostics().sceneryContinuation.completed,3);
    }finally{p.api.dispose();}
});


test('renderer RF diagnostics distinguish monitor, optional diagnostics, current observation and cumulative work',()=>{
    let complete=true;
    const p=setup({sceneryPath:()=>({complete,obstructions:0,lossDb:0,nodes:3,triangles:2,
        pendingTraversals:0,reason:'private URL',position:{latitude:46,longitude:8}})});
    try{
        assert.equal(p.api.rendererDiagnostics().terrainSampling.workerIndexedJobs,0);
        assert.equal(p.api.rendererDiagnostics().monitorEnabled,false);
        assert.equal(p.api.rendererDiagnostics().flightActive,null);
        p.api.monitor({enabled:true,revision:1});
        assert.equal(p.api.rendererDiagnostics().monitorPoseKnown,false);
        p.api.observe({active:true,paused:false,flightId:1});
        let d=p.api.diagnostics();assert.equal(d.enabled,false);assert.equal(d.diagnosticsEnabled,false);
        assert.equal(d.monitorEnabled,true);assert.equal(d.flightActive,true);
        assert.equal(d.scenery,null);assert.equal(d.sceneryEvaluations,0);
        const send=revision=>p.api.set({revision,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',distanceMeters:48,
            observation:{quality:'valid',id:revision,ageMs:0},pilot:{latitude:47,longitude:8,height:502},
            rays:[{latitude:47,longitude:8,height:550,state:'noSampledObstruction'}],assessment:{visibility:'clear',
                source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:2,
                minimumClearanceMeters:2,minimumFresnelMarginMeters:2}});
        send(2);let r=p.api.rendererDiagnostics();assert.equal(r.observationQuality,'valid');assert.equal(r.sceneryEvaluations,1);
        assert.equal(r.sceneryIncompleteEvaluations,0);assert.equal(r.scenery.control.complete,true);
        assert.equal(r.scenery.control.nodes,3);assert.equal(r.scenery.control.reason,undefined);
        assert.equal(r.scenery.control.position,undefined);assert.equal(p.api.diagnostics().observationId,2);
        complete=false;send(3);r=p.api.rendererDiagnostics();assert.equal(r.sceneryEvaluations,2);
        assert.equal(r.sceneryIncompleteEvaluations,1);assert.equal(r.scenery.control.complete,false);
        assert.equal(r.observationQuality,'unknown');assert.equal(p.api.diagnostics().observationErrorCategory,'SCENERY_INCOMPLETE');
        p.api.setTrainingRc(.5);assert.equal(p.api.rendererDiagnostics().trainingOverride,true);
        assert.equal(p.api.rendererDiagnostics().observationQuality,'unknown','training quality is not live renderer evidence');
        p.api.setTrainingRc(null);p.api.monitor({enabled:false,revision:4});
        r=p.api.rendererDiagnostics();assert.equal(r.monitorEnabled,false);assert.equal(r.flightActive,null);
        assert.equal(r.scenery,null);assert.equal(r.sceneryEvaluations,2);
    }finally{p.api.dispose();}
});

test('native RF shadow crossing remains separate from valid terrain link authority',async()=>{
    let calls=0;const p=setup({nativeRfShadow:()=>{calls++;return {complete:false,crossing:true,buildings:{state:'crossing'}};}});
    try{
        p.api.monitor({enabled:true,revision:1,rfProfiles:{video:{eirpDbm:14},control:{eirpDbm:14}}});p.api.observe({active:true,paused:false,flightId:1});
        p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',distanceMeters:48,observation:{quality:'valid',ageMs:0},pilot:{latitude:47,longitude:8,height:502},rays:[{latitude:47,longitude:8,height:550,state:'noSampledObstruction'}],assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:3,minimumClearanceMeters:2,minimumFresnelMarginMeters:2}});
        assert.equal(calls,0);assert.equal(p.api.assessment().visibility,'clear');assert.ok(p.api.assessment().controlLink.quality>0);
        await new Promise(r=>setTimeout(r,5));assert.equal(calls,1);assert.equal(p.api.rendererDiagnostics().nativeRfCrossings,1);assert.equal(p.api.rendererDiagnostics().nativeRfEvidence.complete,false);
        p.api.set({revision:3,state:'unknown',rays:[],observation:{quality:'unknown',ageMs:0},assessment:{visibility:'unknown',source:'unavailable',confidence:'unavailable',controlLink:'unknown',videoLink:'unknown'}});assert.equal(p.api.rendererDiagnostics().nativeRfEvidence,null);
    }finally{p.api.dispose();}
});

test('actual 3D pose movement can accelerate telemetry but never exceed the 120 ms floor',()=>{
    const p=setup();p.api.monitor({enabled:true,revision:1});
    const state={active:true,paused:false,flightId:1,position:{latitude:47,longitude:8},home:{latitude:47,longitude:8},height:1100,speed:50,verticalSpeed:0};
    p.api.observe(state);p.clock(100);p.api.observe({...state,position:{latitude:47.0001,longitude:8}});assert.equal(p.events.length,1);
    p.clock(120);p.api.observe({...state,position:{latitude:47.0001,longitude:8}});assert.equal(p.events.length,2);
    // Rapid reversal is a new physical position, not a stale extrapolated ray.
    p.clock(240);p.api.observe(state);assert.equal(p.events.length,3);
    p.clock(360);p.api.observe({...state,speed:8,verticalSpeed:8,height:1104});assert.equal(p.events.length,4);assert.equal(p.events.at(-1).verticalSpeed,8);
    p.api.dispose();
});

test('unknown RF observation recovers with a fresh pose despite high terrain latency and preserves mode changes',async()=>{
    const p=setup();try{
        p.api.monitor({enabled:true,revision:1});p.defer=true;
        const pending=p.api.sample(command,new AbortController().signal);
        await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof p.resolve,'function');
        p.clock(2000);p.resolve();await pending;
        const state={active:true,paused:false,flightId:1,position:{latitude:47,longitude:8},home:{latitude:47,longitude:8},height:1100,speed:50};
        p.api.observe(state);p.clock(2120);p.api.observe({...state,position:{latitude:47.0001,longitude:8}});
        assert.equal(p.events.length,2);assert.equal(p.events.at(-1).latitude,47.0001);
        p.clock(2200);p.api.observe({...state,position:{latitude:47.0002,longitude:8}});
        assert.equal(p.events.length,2);assert.equal(p.events.at(-1).latitude,47.0001);
        p.clock(2201);p.api.observe({...state,active:false});assert.equal(p.events.at(-1).active,false);
        assert.equal(p.api.rendererDiagnostics().telemetryCoalesced,1);
        assert.equal(p.api.rendererDiagnostics().telemetrySent,3);
    }finally{p.api.dispose();}
});

test('new request within same terrain generation supersedes older ray and rejects late request',async()=>{
    const p=setup();p.defer=true;const signal=new AbortController().signal;
    const obsolete=p.api.sample({...command,generation:4,analysisRequestId:21},signal),finish=p.resolve;
    const rejected=assert.rejects(obsolete,e=>e.category==='SUPERSEDED');
    p.defer=false;
    assert.deepEqual((await p.api.sample({...command,generation:4,analysisRequestId:22},signal)).heights,[1000,1000]);
    await rejected;await assert.rejects(p.api.sample({...command,generation:4,analysisRequestId:21},signal),e=>e.category==='SUPERSEDED');
    finish();await flushMicrotasks();assert.equal(p.api.diagnostics().requestId,22);p.api.dispose();
});
test('sequential terrain batches use analysis identity rather than sample count',async()=>{
    const p=setup(),signal=new AbortController().signal;
    const positions=count=>Array.from({length:count},(_,i)=>({latitude:46.7,longitude:8.4+i*.000001}));
    const sample=(analysisRequestId,points,generation=6)=>p.api.sample({generation,analysisRequestId,positions:points},signal);
    try{
        for(const [index,count] of [13,25,511].entries()){
            const result=await sample(index+1,positions(count));
            assert.equal(result.heights.length,count);
            assert.equal(result.diagnostics.requestId,index+1);
        }
        const calls=p.calls;
        const newPoint={latitude:46.71,longitude:8.41};
        await assert.rejects(sample(2,[newPoint]),e=>e.category==='SUPERSEDED');
        assert.equal(p.calls,calls,'obsolete request must not reach provider');
        assert.deepEqual((await sample(4,[newPoint])).heights,[1000]);
        assert.deepEqual((await sample(4,[{latitude:46.72,longitude:8.42}])).heights,[1000]);
        assert.equal(p.api.diagnostics().activeRequests,0);
        assert.equal(p.api.diagnostics().errorCategory,null);
        assert.equal(p.calls,calls+2,'refinement must be allowed under the same identity');
        assert.deepEqual((await sample(1,positions(1),7)).heights,[1000]);
        await assert.rejects(sample(5,[newPoint],6),e=>e.category==='SUPERSEDED');
    }finally{p.api.dispose();}
});
test('moving terrain request has independent 3500 ms deadline and records timeout',async()=>{
    const timers=deterministicTimers(),p=setup({timers,clock:timers.clock});p.defer=true;
    const pending=p.api.sample({...command,generation:2,analysisRequestId:1,motionPriority:true},new AbortController().signal);
    const rejected=assert.rejects(pending,e=>e.category==='TIMEOUT');
    timers.advance(3500);await rejected;
    assert.equal(p.api.diagnostics().active,0);
    assert.equal(p.api.diagnostics().terrainRequestHistory.at(-1).outcome,'timeout');p.api.dispose();
});

test('fast valid observation does not delay a six-metre pose after a slow sample',async()=>{
    const p=setup();try{
        p.api.monitor({enabled:true,revision:1});p.defer=true;
        const pending=p.api.sample(command,new AbortController().signal);
        p.clock(2000);p.resolve();await pending;
        const state={active:true,paused:false,flightId:1,position:{latitude:47,longitude:8},home:{latitude:47,longitude:8},height:1100,speed:50};
        p.api.observe(state);
        p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'noSampledObstruction',distanceMeters:100,observation:{quality:'valid',ageMs:0},pilot:{latitude:47,longitude:8,height:1000},rays:[{latitude:47,longitude:8,height:1100,state:'noSampledObstruction'}],assessment:{visibility:'clear',source:'sampledTerrain',confidence:'approximate',controlLink:'unknown',videoLink:'unknown',sampleCount:2,minimumClearanceMeters:2,minimumFresnelMarginMeters:2}});
        assert.equal(p.api.assessment().observation.quality,'valid');
        p.clock(2119);p.api.observe({...state,position:{latitude:47.00006,longitude:8}});assert.equal(p.events.length,1);
        p.clock(2120);p.api.observe({...state,position:{latitude:47.00006,longitude:8}});assert.equal(p.events.length,2);
    }finally{p.api.dispose();}
});


test('fast exact poses are published at bounded cadence even below the six metre movement gate',()=>{
    const p=setup();try{
        p.api.monitor({enabled:true,revision:1});
        const state={active:true,paused:false,flightId:1,position:{latitude:47,longitude:8},home:{latitude:47,longitude:8},height:1100,speed:30};
        p.api.observe(state);p.clock(119);p.api.observe({...state,position:{latitude:47.00002,longitude:8}});assert.equal(p.events.length,1);
        p.clock(120);p.api.observe({...state,position:{latitude:47.00003,longitude:8}});assert.equal(p.events.length,2);assert.equal(p.events.at(-1).latitude,47.00003);
        p.clock(240);p.api.observe({...state,position:{latitude:47.00006,longitude:8}});assert.equal(p.events.length,3);
    }finally{p.api.dispose();}
});

test('fast exact pose can use 80 ms only with terrain headroom and real displacement',async()=>{
    const p=setup();try{
        p.api.monitor({enabled:true,revision:1});
        const pose=longitude=>p.api.observe({active:true,paused:false,flightId:1,
            position:{latitude:47,longitude},home:{latitude:47,longitude:8},height:1100,speed:50});
        pose(8);await p.api.sample(command,new AbortController().signal);
        p.clock(79);pose(8.00005);assert.equal(p.events.length,1);
        p.clock(80);pose(8.00001);assert.equal(p.events.length,1);
        pose(8.00005);assert.equal(p.events.length,2);
        assert.equal(p.api.rendererDiagnostics().fastPoseUpdates,1);
        p.clock(159);pose(8.0001);assert.equal(p.events.length,2);
        p.clock(160);pose(8.0001);assert.equal(p.events.length,3);
    }finally{p.api.dispose();}
});

test('fast 80 ms poses can warm a single future tile without emitting a predicted pose',async()=>{
    const requests=[];
    const provider={availability:{computeMaximumLevelAtPosition:()=>15},
        tilingScheme:{positionToTileXY:p=>({x:Math.floor(p.longitude*10000),y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry(x){requests.push(x);return Promise.resolve({interpolateHeight:()=>1000});}};
    const p=setup({terrain:{provider,sample:fn=>fn(provider)},canPrefetch:()=>false,canWarmMotionTile:()=>true});
    try{
        p.api.monitor({enabled:true,revision:1});
        p.api.station({revision:1,position:{latitude:46.7,longitude:8.4}});
        const pose=longitude=>p.api.observe({active:true,paused:false,flightId:1,
            position:{latitude:46.7,longitude},home:{latitude:46.7,longitude:8.4},height:1100,speed:50});
        pose(8.4);await p.api.sample(command,new AbortController().signal);
        const initial=requests.length;
        p.clock(80);pose(8.40005);p.clock(100);pose(8.40006);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(requests.length,initial+1);assert.ok(requests.at(-1)>84001);
        assert.equal(p.events.length,2);assert.equal(p.events.at(-1).longitude,8.40005);
        assert.equal(p.api.rendererDiagnostics().terrainSampling.motionPrefetchRequests,1);
        p.clock(120);pose(8.40008);await new Promise(resolve=>setImmediate(resolve));
        assert.equal(requests.length,initial+1);
    }finally{p.api.dispose();}
});

test('geometry focus uses a current flight-matched actual station and clears on station changes',()=>{
    const p=setup(),pilot={latitude:47,longitude:8,height:500},q={latitude:47.001,longitude:8};
    try{
        p.api.monitor({enabled:true,revision:1,useSpawn:false});
        p.api.station({revision:1,position:{latitude:47,longitude:8}});
        p.api.observe({active:true,paused:false,flightId:1,position:q,height:550});
        assert.deepEqual(p.api.nativeGeometryFocus(),{required:true,pilot:null});
        p.api.set({revision:2,flightId:1,expiresAtMs:105000,state:'obstructed',pilot,rays:[{state:'obstructed'}]});
        assert.deepEqual(p.api.nativeGeometryFocus(),{required:true,pilot});
        p.api.station({revision:2,position:{latitude:47,longitude:8.1}});
        assert.deepEqual(p.api.nativeGeometryFocus(),{required:true,pilot:null});
        p.api.monitor({enabled:false,revision:3});
        assert.deepEqual(p.api.nativeGeometryFocus(),{required:false,pilot:null});
    }finally{p.api.dispose();}
});
