const test = require('node:test');
const assert = require('node:assert/strict');
const {prepare, evaluate, create, distance} = require('../../web/features/flight/flight_recording.js').routePlayback;
const {createSimulator} = require('../../web/features/flight/free_flight.js');
const signal = () => new AbortController().signal;
const a = {latitude:46.7, longitude:8.4, heightMode:'agl', heightMeters:30};
const b = {latitude:46.7002, longitude:8.4002, heightMode:'agl', heightMeters:40};
const base = (points=[a,b],more={}) => ({points,defaultSpeedMetersPerSecond:10,defaultAglMeters:20,
    settings:{flightMode:'gps',cameraFovDegrees:110},...more});

function mock(){
    const poses=[],events=[];
    const simulator={active:false,async start(){this.active=true;},stop(){this.active=false;},
        playbackPose(p){assert.equal(this.active,true);poses.push(p);},
        playbackEnd(){poses.push({released:true});}};
    const playback=create({simulator,sampleGround:async points=>points.map(()=>1000),
        renderedGround:()=>1000,emit:(type,state)=>events.push({type,state})});
    return {simulator,playback,poses,events};
}

test('planned trajectory resolves AGL from terrain and preserves explicit leg speed',async()=>{
    let calls=0;
    const result=await prepare(base([a,{...b,speedMetersPerSecond:4}, {...b,latitude:46.7004}]),
        async points=>{calls++;return points.map(()=>1000);},signal());
    assert.equal(calls,1);
    assert.deepEqual(result.points.map(p=>p.height),[1030,1040,1040]);
    assert.equal(result.recorded,false);
    assert.equal(result.assumedSpeed,true);
    assert.ok(result.duration>3);
    const middle=evaluate(result,result.points[1].seconds);
    assert.ok(Math.abs(middle.height-1040)<1e-9);
    assert.ok(middle.progress>0&&middle.progress<1);
});

test('recorded timing, absolute heights and speed are unchanged by replay preparation',async()=>{
    const values=[{seconds:3,absoluteElevationMeters:1100,groundSpeedMetersPerSecond:2},
        {seconds:4.25,absoluteElevationMeters:1110,groundSpeedMetersPerSecond:18}];
    const result=await prepare(base([a,b],{recorded:values}),async()=>{throw Error('Unneeded terrain read');},signal());
    assert.deepEqual(result.points.map(p=>p.seconds),[0,1.25]);
    assert.deepEqual(result.points.map(p=>p.height),[1100,1110]);
    assert.deepEqual(result.points.map(p=>p.speed),[2,18]);
    assert.equal(evaluate(result,.625).speed,10);
    assert.equal(result.recorded,true);
});

test('missing recorded AGL does not become fabricated height',async()=>{
    const result=await prepare(base([a,b],{recorded:[
        {seconds:0,absoluteElevationMeters:1050},
        {seconds:1,absoluteElevationMeters:1060,terrainElevationMeters:1020},
    ]}),async()=>[],signal());
    assert.equal(result.points[0].ground,null);
    assert.equal(evaluate(result,.5).ground,null);
    assert.equal(result.points[1].ground,1020);
});

test('partial terrain coverage fails closed; terrain requests are batched at 64 points',async()=>{
    const points=Array.from({length:130},(_,i)=>({...a,latitude:a.latitude+i*.00001}));
    const lengths=[];
    const request=base(points);
    const result=await prepare(request,async items=>{lengths.push(items.length);return items.map(()=>1000);},signal());
    assert.deepEqual(lengths,[64,64,2]);
    assert.equal(result.points.length,130);
    await assert.rejects(()=>prepare(request,async items=>items.map(()=>null),signal()),/Terrain heights unavailable/);
    await assert.rejects(()=>prepare(base(Array.from({length:1001},()=>a)),async()=>[],signal()),/Replay needs/);
});

test('trajectory validation rejects unsupported coordinates, heights and malformed recorded samples',async()=>{
    const bad=[
        base([a,{...b,latitude:91}]),
        base([a,{...b,heightMode:'absolute',heightMeters:NaN}]),
        base([a,b],{recorded:[{seconds:0,absoluteElevationMeters:1000},{seconds:0,absoluteElevationMeters:1001}]}),
        base([a,b],{defaultSpeedMetersPerSecond:0}),
    ];
    for(const request of bad)await assert.rejects(()=>prepare(request,async()=>[1000,1000],signal()));
});

test('interpolation across antimeridian is short and heading remains finite',async()=>{
    const request=base([{latitude:0,longitude:179.9,heightMode:'absolute',heightMeters:2000},
        {latitude:0,longitude:-179.9,heightMode:'absolute',heightMeters:2020}],
        {recorded:[{seconds:0,absoluteElevationMeters:2000},{seconds:10,absoluteElevationMeters:2020}]});
    const path=await prepare(request,async()=>[],signal());
    const midpoint=evaluate(path,5);
    assert.ok(Math.abs(Math.abs(midpoint.longitude)-180)<.0001);
    assert.ok(Number.isFinite(midpoint.heading)&&Number.isFinite(midpoint.pitch));
    assert.ok(distance(path.points[0],path.points[1])<30000);
});

test('pause/resume/speed/stop/restart keep manual simulator controllable',async()=>{
    const m=mock();
    await m.playback.start(base(),signal());
    assert.equal(m.playback.status().phase,'playing');
    m.playback.tick(.5);
    const t=m.playback.status().seconds;
    m.playback.control({action:'pause'});m.playback.tick(1);
    assert.equal(m.playback.status().seconds,t);
    m.playback.control({action:'speed',speed:4});
    m.playback.control({action:'resume'});m.playback.tick(.1);
    assert.ok(m.playback.status().seconds>t+.39);
    m.playback.control({action:'stop'});
    assert.equal(m.playback.active,false);
    assert.equal(m.simulator.active,true);
    assert.ok(m.poses.at(-1).released);
    m.playback.control({action:'restart'});
    assert.equal(m.playback.status().seconds,0);
    assert.equal(m.playback.active,true);
    assert.throws(()=>m.playback.control({action:'speed',speed:999}),/Invalid replay speed/);
});

test('renderer interruption prevents stale route async completion from restarting flight',async()=>{
    let resolve;
    const m=mock();
    const pending=prepare(base(),()=>new Promise(r=>resolve=r),signal());
    resolve([1000,1000]);await pending;
    const replay=create({simulator:m.simulator,sampleGround:()=>new Promise(r=>resolve=r)});
    const waiting=replay.start(base(),signal());
    replay.interrupt('Renderer reloaded');
    resolve([1000,1000]);
    await assert.rejects(waiting,/cancelled/);
    assert.equal(replay.status().phase,'idle');
    assert.equal(m.simulator.active,false);
});

test('virtual playback input locks do not alter ordinary free-flight controls after release',async()=>{
    const poses=[];
    const simulator=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
        applyPose:p=>poses.push(p),isTerrainReady:()=>true,onState:()=>{}});
    await simulator.start({...base().settings,latitude:46.7,longitude:8.4,agl:40},signal());
    simulator.playbackPose({latitude:46.7001,longitude:8.4001,height:1040,heading:.4,pitch:0,speed:8});
    const locked=simulator.status().position;
    simulator.key('w',true);simulator.tick(.1);
    assert.deepEqual(simulator.status().position,locked);
    simulator.playbackEnd();simulator.key('w',true);simulator.tick(.1);
    assert.notDeepEqual(simulator.status().position,locked);
});

test('AGL replay follows currently rendered terrain and pauses explicitly on missing tiles',async()=>{
    const frames=[];let terrain=1000;
    const simulator={active:true,async start(){},stop(){},playbackPose:frame=>frames.push(frame),playbackEnd(){}};
    const replay=create({simulator,sampleGround:async points=>points.map(()=>1000),renderedGround:()=>terrain});
    await replay.start(base(),signal());
    terrain=1035;replay.tick(.1);
    assert.ok(frames.at(-1).height>1065);
    terrain=undefined;const before=frames.length;replay.tick(.1);
    assert.equal(replay.status().phase,'paused');
    assert.equal(frames.length,before);
    assert.match(replay.status().reason,/terrain tiles unavailable/i);
    terrain=1000;replay.control({action:'resume'});replay.tick(.1);
    assert.equal(replay.status().phase,'playing');
});

test('stop while preparing cancels late terrain data rather than launching simulation',async()=>{
    let complete;const m=mock();
    const replay=create({simulator:m.simulator,sampleGround:()=>new Promise(r=>complete=r)});
    const pending=replay.start(base(),signal());
    replay.control({action:'stop'});
    complete([1000,1000]);
    await assert.rejects(pending,/cancelled/);
    assert.equal(replay.status().phase,'idle');
    assert.equal(m.simulator.active,false);
});

test('scenery lookahead is bounded, rate-aware and inactive during pause/stop',async()=>{
 const m=mock();assert.deepEqual(m.playback.sceneryLookahead(),[]);
 await m.playback.start(base([a,{...b,latitude:a.latitude+.01}]),signal());
 const slow=m.playback.sceneryLookahead();assert.equal(slow.length,3);assert.ok(slow[0].latitude>a.latitude);assert.ok(slow[2].latitude>slow[0].latitude);
 m.playback.control({action:'speed',speed:4});assert.ok(m.playback.sceneryLookahead()[0].latitude>slow[0].latitude);
 m.playback.control({action:'pause'});assert.deepEqual(m.playback.sceneryLookahead(),[]);
 m.playback.control({action:'stop'});assert.deepEqual(m.playback.sceneryLookahead(),[]);
});

test('benchmark freezes AGL, truncates to a fixed prefix and reuses poses across warmup and measured passes',async()=>{
    let ground=1000,calls=0;const poses=[],events=[];
    const sim={active:false,async start(){this.active=true;},stop(){this.active=false;},
        playbackPose(p){poses.push(p);return true;},playbackEnd(){}};
    const replay=create({simulator:sim,sampleGround:async p=>{calls++;return p.map(()=>ground);},
        renderedGround:()=>{throw Error('Benchmark must not depend on rendered LOD heights');},emit:(_,s)=>events.push(s)});
    const route=base([a,{...b,latitude:46.705},{...b,latitude:46.71,longitude:8.42}],{benchmarkLimitSeconds:35});
    const prepared=await replay.prepareBenchmark(route,signal());
    assert.equal(prepared.duration,35);assert.ok(prepared.sourceDuration>35);
    const initialCalls=calls;ground=1050;
    await replay.start({...route,benchmark:true},signal());
    assert.throws(()=>replay.control({action:'speed',speed:2}),/Invalid replay speed/);
    const fly=()=>{const start=poses.length;for(let i=0;i<400&&replay.active;i++)replay.tick(.1);assert.equal(replay.status().phase,'finished');return poses.slice(start);};
    const first=fly();replay.control({action:'restart'});const second=fly();
    assert.deepEqual(second,first);assert.equal(calls,initialCalls);
    assert.equal(first.at(-1).seconds,35);assert.ok(first.at(-1).latitude<46.71);
    assert.equal(first.at(-1).aglTarget,null);
    replay.interrupt();replay.clearBenchmark();
    await assert.rejects(()=>replay.start({...route,benchmark:true},signal()),/not prepared/);
});

test('benchmark preparation is abortable and cannot publish a late trajectory',async()=>{
    let release;const replay=create({simulator:{stop(){}},sampleGround:()=>new Promise(resolve=>{release=resolve;})});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:60});
    const pending=replay.prepareBenchmark(route,signal());
    replay.control({action:'stop'});release([1000,1000]);
    await assert.rejects(pending,/abort/i);
    await assert.rejects(()=>replay.start({...route,benchmark:true},signal()),/not prepared/);
});

test('real simulator benchmark reuses verified spawn across variants without another terrain request',async()=>{
    let singleReads=0,routeReads=0;
    const states=[];
    const sim=createSimulator({sampleHeight:async()=>{singleReads++;throw Error('Terrain request timed out');},
        renderedHeight:()=>1000,terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
        applyPose:()=>{},isTerrainReady:()=>true,onState:s=>states.push(s)});
    const replay=create({simulator:sim,sampleGround:async points=>{routeReads++;return points.map(()=>1000);}});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35});
    await replay.prepareBenchmark(route,signal());
    const initialReads=routeReads;
    for(let variant=0;variant<6;variant++){
        await replay.start({...route,benchmark:true},signal());
        assert.equal(sim.active,true);
        assert.equal(sim.status().height,1030);
        assert.equal(sim.status().heightAboveHome,30);
        assert.equal(replay.status().phase,'playing');
        replay.interrupt();sim.stop();
    }
    assert.equal(singleReads,0);assert.equal(routeReads,initialReads);
    // Ordinary replay and a bridge-supplied field cannot bypass terrain sampling.
    replay.clearBenchmark();
    await assert.rejects(replay.start({...route,settings:{...route.settings,benchmarkGround:1000}},signal()),/Terrain request timed out/);
    assert.equal(singleReads,1);assert.equal(sim.active,false);
    assert.equal(states.at(-1).reason,'Unable to start simulated flight');
});

test('real simulator benchmark reports a safe start stage and restores the camera after graphics failure',async()=>{
    const states=[],restored=[];
    const sim=createSimulator({sampleHeight:async()=>{throw Error('Unexpected terrain read');},
        renderedHeight:()=>1000,terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:s=>restored.push(s),
        applyPose:()=>{},isTerrainReady:()=>true,onState:s=>states.push(s),
        prepareGraphics:async()=>{throw Error('private-provider-url');}});
    const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35});
    await replay.prepareBenchmark(route,signal());
    await assert.rejects(replay.start({...route,benchmark:true},signal()),e=>{
        assert.equal(e.message,'Benchmark flight start failed: graphics');
        assert.equal(e.cause.message,'private-provider-url');return true;
    });
    assert.equal(sim.active,false);assert.equal(sim.status().pending,false);
    assert.equal(restored.length,1);
    assert.equal(states.at(-1).reason,'Benchmark flight start failed: graphics');
    assert.equal(replay.status().reason,'Benchmark flight start failed: graphics');
});

test('benchmark cannot reuse a verified sample after the simulator loses terrain readiness',async()=>{
    let ready=true;
    const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
        applyPose:()=>{},isTerrainReady:()=>ready,onState:()=>{}});
    const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35});
    await replay.prepareBenchmark(route,signal());ready=false;
    await assert.rejects(replay.start({...route,benchmark:true},signal()),/Detailed terrain is required/);
    assert.equal(sim.active,false);
});

test('benchmark distinguishes camera capture from graphics profile application failures',async()=>{
    for(const failureStage of ['camera','graphics']){
        let restored=0;
        const fail=()=>{throw Error('private-provider-url');};
        const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
            terrainCollision:()=>false,captureCamera:failureStage==='camera'?fail:()=>({heading:0}),
            restoreCamera:()=>restored++,applyGraphics:failureStage==='graphics'?fail:()=>{},
            applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
        const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
        const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35});
        await replay.prepareBenchmark(route,signal());
        await assert.rejects(replay.start({...route,benchmark:true},signal()),error=>{
            assert.equal(error.message,`Benchmark flight start failed: ${failureStage}`);
            assert.equal(error.cause.message,'private-provider-url');return true;
        });
        assert.equal(sim.active,false);assert.equal(sim.status().pending,false);
        assert.equal(restored,failureStage==='graphics'?1:0);
    }
});

test('optional bounded bridge-route preparation neither blocks replay start nor survives interruption',async()=>{
    const m=mock();let called=0,prepSignal,release;
    const replay=create({simulator:m.simulator,sampleGround:async points=>points.map(()=>1000),
        prepareInfrastructure:(points,s)=>{called++;prepSignal=s;assert.ok(points.length<=13);return new Promise(r=>release=r);}});
    await replay.start(base(),signal());assert.equal(replay.active,true);assert.equal(called,1);
    assert.equal(prepSignal.aborted,false);replay.interrupt('stop');assert.equal(prepSignal.aborted,true);release();
});

test('benchmark rotation changes heading and pitch only while paused, never position or route time',async()=>{
    const m=mock(),route=base([a,{...b,latitude:a.latitude+.01}],{benchmarkLimitSeconds:35});
    await m.playback.prepareBenchmark(route,signal());await m.playback.start({...route,benchmark:true},signal());
    assert.throws(()=>m.playback.rotationPose(90,20),/paused/);m.playback.control({action:'pause'});
    const before=m.poses.at(-1);for(let h=0;h<360;h+=30){m.playback.rotationPose(h,20);m.playback.tick(.1);
        const p=m.poses.at(-1);assert.equal(p.latitude,before.latitude);assert.equal(p.longitude,before.longitude);assert.equal(p.height,before.height);assert.equal(p.seconds,before.seconds);assert.equal(p.speed,0);}
    assert.throws(()=>m.playback.rotationPose(360,0),/Invalid/);m.playback.control({action:'restart'});assert.deepEqual(m.poses.at(-1),before);
});


test('completed benchmark route can pause for rotation without rewinding the measured flight',async()=>{
    const m=mock(),route=base([a,{...b,latitude:a.latitude+.01}],{benchmarkLimitSeconds:35});
    await m.playback.prepareBenchmark(route,signal());await m.playback.start({...route,benchmark:true},signal());
    for(let i=0;i<360;i++)m.playback.tick(.1);
    assert.equal(m.playback.status().phase,'finished');const before=m.poses.at(-1);
    m.playback.control({action:'pause'});m.playback.rotationPose(90,20);
    const after=m.poses.at(-1);assert.equal(after.latitude,before.latitude);assert.equal(after.longitude,before.longitude);
    assert.equal(after.height,before.height);assert.equal(after.seconds,before.seconds);
});

test('active benchmark runs exact fixed-step inputs, not playback poses, and holds startup/endpoint',async()=>{
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35,benchmark:true,activePhysics:true,settings:{flightMode:'acro',physicsStepHz:120,physicsModel:'legacy',maxSpeed:12}});
    async function run(fps){
        let steps=0,phaseCalls=0,collisionCalls=0;
        const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
            modeledCollision:()=>{collisionCalls++;return false;},terrainCollision:()=>false,
            captureCamera:()=>({heading:2}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{},
            measurePhysicsStep:(fn,dt)=>{steps++;return fn(dt);},measurePhysicsPhase:(_,fn)=>{phaseCalls++;return fn();},profilePhysics:()=>fps===30});
        sim.playbackPose=()=>{throw Error('Active benchmark must not teleport along the route');};
        const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
        await replay.prepareBenchmark(route,signal());await replay.start(route,signal());
        assert.equal(replay.status().phase,'paused');replay.tick(2);assert.equal(steps,0);
        replay.control({action:'resume'});replay.tick(2);assert.equal(steps,0,'discard startup frame');
        for(let i=0;i<40*fps&&replay.status().phase==='playing';i++)replay.tick(1/fps);
        assert.equal(replay.status().phase,'finished');
        const state=sim.benchmarkStatus();assert.equal(state.steps,state.targetSteps);assert.equal(steps,state.targetSteps);
        assert.ok(collisionCalls>=steps);assert.ok(distance(state.position,a)>1);
        assert.equal(sim.status().physicsModel,'advanced');assert.equal(sim.status().mode,'gps');
        assert.equal(phaseCalls>0,fps===30);replay.tick(1);assert.equal(sim.benchmarkStatus().steps,steps);
        await replay.control({action:'restart'},signal());assert.equal(replay.status().phase,'paused');assert.equal(sim.benchmarkStatus().steps,0);
        replay.control({action:'stop'});assert.equal(sim.active,false);
        return state;
    }
    const a30=await run(30),a120=await run(120);
    assert.deepEqual(a30,a120,'same scripted steps yield the same state with profiling on/off and different frame cadence');
});

test('active Acro scripts are deterministic and the terrain-drop scenario observes real terrain contact',async()=>{
    async function run(fps,scenario,wall=false){
        const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35,benchmark:true,activePhysics:true,
            physicsInputScript:'acro-stick-six-phases-v1',physicsScenario:scenario,settings:{physicsStepHz:120,physicsModel:'advanced',maxSpeed:40}});
        const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:()=>1000,
            modeledCollision:(_from,to)=>wall&&distance(a,to)>1?'model':false,terrainCollision:()=>false,
            captureCamera:()=>({heading:2}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
        sim.playbackPose=()=>{throw Error('Acro must not teleport');};
        const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
        await replay.prepareBenchmark(route,signal());await replay.start(route,signal());
        assert.equal(sim.status().mode,'acro');replay.control({action:'resume'});
        for(let i=0;i<40*fps&&replay.status().phase!=='finished';i++)replay.tick(1/fps);
        assert.equal(replay.status().phase,'finished');const result=sim.benchmarkStatus();
        assert.equal(result.steps,result.targetSteps);assert.equal(result.scenario,scenario);replay.control({action:'stop'});return result;
    }
    assert.deepEqual(await run(30,'maneuvers'),await run(120,'maneuvers'));
    const drop=await run(60,'terrain-drop');assert.ok(drop.terrainContactSteps>0);assert.equal(drop.modelContactSteps,0);
    const approach=await run(60,'model-approach',true);assert.ok(approach.modelContactSteps>0);
});

test('targeted Acro climbs before performing real roll and flip, independent of rendering cadence',async()=>{
    async function run(fps,scenario='maneuvers',target=null,limit=50,options={}){
        const ground=options.ground??(()=>1000);
        const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:limit,benchmark:true,activePhysics:true,activeAcroBenchmark:true,
            physicsInputScript:'acro-targeted-v2',physicsScenario:scenario,benchmarkAntennaHeight:2,benchmarkRfDistance:options.rfDistance,settings:{physicsStepHz:120,physicsModel:'advanced',maxSpeed:40}});
        const sim=createSimulator({sampleHeight:async p=>ground(p),renderedHeight:ground,benchmarkTerrainProfile:options.profile??(async points=>points.map(ground)),
            benchmarkModelTarget:()=>target,benchmarkTargetCollision:(_from,to)=>target&&distance(to,target)<.6&&Math.abs(to.height-target.height)<.6,
            modeledCollision:(_from,to)=>target&&distance(to,target)<.6&&Math.abs(to.height-target.height)<.6?'obstacle':false,
            terrainCollision:()=>false,captureCamera:()=>({heading:2}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
        sim.playbackPose=()=>{throw Error('Active physics must not teleport');};
        const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
        await replay.prepareBenchmark(route,signal());await replay.start(route,signal());
        replay.control({action:'resume'});
        for(let i=0;i<(limit+5)*fps&&replay.status().phase!=='finished';i++)replay.tick(1/fps);
        assert.equal(replay.status().phase,'finished');const result=sim.benchmarkStatus(true);
        if(result.terminalStep!=null){assert.equal(result.steps,result.terminalStep);assert.ok(result.steps<limit*120);}else assert.equal(result.steps,limit*120);replay.control({action:'stop'});return result;
    }
    const r=await run(30);const faster=await run(120);
    assert.deepEqual(r.completedManeuvers,['roll','flip','dive','direction-change']);
    assert.ok(r.events.find(e=>e.stage==='roll').height>=1177);
    assert.ok(r.minimumAgl>=65);
    assert.deepEqual(r,faster);
    assert.ok(r.peakAgl>=177);assert.equal(r.contacts,0);
    assert.ok(r.completedManeuvers.includes('roll'));assert.ok(r.completedManeuvers.includes('flip'));
    assert.equal(r.maneuversVerified,true);
    const target={latitude:a.latitude+.00015,longitude:a.longitude,height:1015,featureId:'fixture-mast'};
    const approach=await run(60,'model-approach',target);assert.ok(approach.targetContactSteps>0);assert.equal(approach.terminalReason,'target-contact');assert.equal(approach.terminalStep,approach.steps);
    const low={...target,latitude:a.latitude+.0005,height:995};
    const lower=await run(60,'model-approach',low,50,{ground:p=>1000-Math.min(20,distance(p,a)*.36)});
    assert.equal(lower.terminalReason,'target-contact');assert.ok(lower.events.some(e=>e.stage==='target-transit'));
    const unsafe=await run(60,'model-approach',target,50,{profile:async()=>[]});assert.equal(unsafe.stage,'no-safe-approach');assert.equal(unsafe.targetContactSteps,0);
    const flatRf=await run(60,'ridge-passage');assert.equal(flatRf.stage,'no-rf-corridor');
    const ridge=await run(60,'ridge-passage',null,50,{ground:p=>1000+12*Math.max(0,1-Math.abs(distance(p,a)-30)/10)});assert.ok(ridge.geographicRfPlan);assert.ok(ridge.events.some(e=>e.stage==='rf-blocked-dwell'));
    const remoteFlat=await run(60,'ridge-passage',null,50,{rfDistance:500});assert.equal(remoteFlat.geographicRfPlan,null);
    const remote=await run(60,'ridge-passage',null,50,{rfDistance:500,ground:p=>1000+18*Math.max(0,1-Math.abs(distance(p,a)-250)/30)});
    assert.ok(remote.geographicRfPlan);assert.equal(remote.geographicRfPlan.rangeMeters,500);
    assert.ok(Math.abs(distance(remote.geographicRfPlan.pilot,a)-500)<1);
    assert.ok(remote.events.some(e=>e.stage==='rf-blocked-dwell'));assert.equal(remote.contacts,0);
    const missing=await run(60,'model-approach');assert.equal(missing.stage,'no-target');assert.equal(missing.targetContactSteps,0);
    const rf=await run(60,'rf-regression');assert.ok(rf.rfFixture.clearLink.quality>.45);assert.equal(rf.rfFixture.obstructedLink.quality,0);assert.equal(rf.controlledRfVerified,true);assert.ok(rf.failsafeSteps>0);
});


test('remote RF planner validates actual endpoint heights, exact Dart distances and bounded terrain batches up to 10 km', async()=>{
    const dartDistance=(p,q)=>distance(p,q)*6371008.8/6378137;
    async function plan(range, ground, profile, extra={}){
        const sizes=[];
        const sim=createSimulator({
            sampleHeight:async p=>ground(p),renderedHeight:ground,
            benchmarkTerrainProfile:async(points,signal)=>{
                sizes.push(points.length);return profile?profile(points,signal):points.map(ground);
            },
            terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
            applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}
        });
        const controls={script:'acro-targeted-v2',scenario:'ridge-passage',rfDistance:range,
            antennaHeight:2,heading:0,steps:6000,...extra};
        await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,
            climbSpeed:10,maxSpeed:40},signal(),{benchmarkGround:ground(a),benchmarkControls:controls});
        const result=sim.benchmarkStatus(true);
        sim.stop();
        assert.ok(sizes.every(n=>n>0&&n<=64));
        return result;
    }
    for(const range of [100,500,1000,3000,5000,10000]){
        const terrain=p=>1000+35*Math.max(0,1-Math.abs(dartDistance(p,a)-range*.5)/(range*.12));
        const result=await plan(range,terrain);
        const p=result.geographicRfPlan;
        assert.ok(p,`no candidate for ${range} m`);
        assert.ok(Math.abs(dartDistance(p.pilot,p.point)-range)<.05);
        assert.ok(Math.abs(dartDistance(p.pilot,p.clearPoint)-range)<.05);
        assert.equal(result.initial.ground,terrain(p.clearPoint));
        assert.equal(p.pilotGround,terrain(p.pilot));
        assert.ok(result.initial.height-result.initial.ground>=8);
        assert.ok(p.clearPrediction.clearance>0&&p.blockedPrediction.clearance<0);
        assert.ok(p.plannedSeconds>=50&&p.plannedSeconds<=150);
        assert.equal(result.targetSteps,p.plannedSeconds*120);
    }
    const range=1000,mid={latitude:a.latitude+500/6371008.8*180/Math.PI,longitude:a.longitude};
    const narrowRidge=p=>1000+270*Math.max(0,1-dartDistance(p,mid)/16);
    const sideways=await plan(range,narrowRidge);
    assert.ok(sideways.geographicRfPlan);
    assert.equal(sideways.geographicRfPlan.transition,'horizontal-vertical');
    assert.ok(sideways.geographicRfPlan.transitDistanceMeters>1);
    assert.ok(Math.abs(dartDistance(sideways.geographicRfPlan.pilot,sideways.geographicRfPlan.clearPoint)-range)<.05);
    const terrain=p=>1000+60*Math.max(0,1-Math.abs(dartDistance(p,a)-500)/100);
    let batches=0;
    const recovered=await plan(range,terrain,points=>++batches===1?[]:points.map(terrain));
    assert.ok(recovered.geographicRfPlan);
    assert.ok(recovered.rfPlanning.rejections['incomplete-terrain-profile']>0);
    assert.ok(recovered.rfPlanning.cacheHits>0);
    const unavailable=await plan(range,()=>1000,()=>{throw new Error('private provider URL');});
    assert.equal(unavailable.geographicRfPlan,null);
    assert.equal(unavailable.stage,'no-rf-corridor');
    assert.ok(unavailable.rfPlanning.rejections['terrain-provider-error']>0);
    assert.ok(unavailable.rfPlanning.attempted>=16);
    assert.ok(!JSON.stringify(unavailable).includes('private provider URL'));
    const failedQualification=await plan(range,()=>1000,undefined,{rfFailsafe:true});
    assert.equal(failedQualification.geographicRfPlan,null);
    const qualified=await plan(range,terrain,undefined,{rfFailsafe:true});
    assert.ok(qualified.geographicRfPlan);
    assert.ok(qualified.geographicRfPlan.clearPrediction.quality>=.45);
    assert.ok(qualified.geographicRfPlan.blockedPrediction.quality<=.2);
    const disabled=await plan(range,terrain,undefined,{rfFailsafe:true,rfProfiles:{enabled:false}});
    assert.equal(disabled.geographicRfPlan,null);
    assert.ok(disabled.rfPlanning.rejections['rf-loss-threshold-not-qualified']>0);
});

test('remote RF planning cannot continue a cancelled terrain batch',async()=>{
    const abort=new AbortController();
    let batchStarted=false, batchAborted=false;
    const sim=createSimulator({
        sampleHeight:async()=>1000,renderedHeight:()=>1000,
        benchmarkTerrainProfile:(_points,request)=>new Promise((_resolve,reject)=>{
            batchStarted=true;
            request.addEventListener('abort',()=>{batchAborted=true;reject(new Error('aborted'));},{once:true});
        }),
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
        applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}
    });
    const pending=sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120},
        abort.signal,{benchmarkGround:1000,benchmarkControls:{script:'acro-targeted-v2',
            scenario:'ridge-passage',rfDistance:10000,antennaHeight:2,heading:0,steps:6000}});
    await new Promise(resolve=>setImmediate(resolve));assert.equal(batchStarted,true);
    abort.abort();
    const result=await pending;
    assert.equal(result.cancelled,true);assert.equal(batchAborted,true);assert.equal(sim.active,false);
});


test('remote geographic replay follows its expanded fixed-step duration, without changing Acro base route',async()=>{
    const terrain=p=>1000+100*Math.max(0,1-Math.abs(distance(p,a)-500)/100);
    const sim=createSimulator({
        sampleHeight:async p=>terrain(p),renderedHeight:terrain,
        benchmarkTerrainProfile:async points=>points.map(terrain),
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},
        applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}
    });
    const replay=create({simulator:sim,sampleGround:async points=>points.map(terrain)});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:50,benchmark:true,activePhysics:true,activeAcroBenchmark:true,
        physicsInputScript:'acro-targeted-v2',physicsScenario:'ridge-passage',benchmarkAntennaHeight:2,benchmarkRfDistance:1000,
        settings:{physicsStepHz:120,physicsModel:'advanced',maxSpeed:40,climbSpeed:10}});
    const prepared=await replay.prepareBenchmark(route,signal());
    await replay.start(route,signal());
    const endpoint=sim.benchmarkStatus(true);
    assert.equal(prepared.duration,50);
    assert.ok(endpoint.geographicRfPlan);
    const duration=endpoint.geographicRfPlan.plannedSeconds;
    assert.ok(duration>50&&duration<=150);
    assert.equal(replay.status().duration,duration);
    replay.control({action:'resume'});
    for(let i=0;i<(duration+3)*60&&replay.status().phase!=='finished';i++)replay.tick(1/60);
    assert.equal(replay.status().phase,'finished');
    assert.equal(sim.benchmarkStatus().steps,endpoint.targetSteps);
    assert.equal(sim.benchmarkStatus().contacts,0);
    assert.ok(sim.benchmarkStatus(true).events.some(e=>e.stage==='rf-recover'));
    replay.control({action:'stop'});
});

test('hierarchical planning ranks coarse profiles and validates long distances; cache rechecks terrain sentinels',async()=>{
    const metric=(p,q)=>distance(p,q)*6371008.8/6378137;
    let provider={},range=5000,raise=0,queries=0;
    const terrain=p=>{const d=metric(p,a);return 1000+(35+raise)*Math.max(0,1-Math.abs(d-range*.5)/(range*.12))+(range===50000?100*Math.max(0,1-Math.abs(d-range)/2000):0);};
    const sim=createSimulator({sampleHeight:async p=>terrain(p),renderedHeight:terrain,
        benchmarkTerrainIdentity:()=>provider,benchmarkTerrainProfile:async points=>{queries++;assert.ok(points.length<=64);return points.map(terrain);},
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    async function plan(){await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:25,maxSpeed:40},signal(),{benchmarkGround:terrain(a),benchmarkControls:{script:'acro-targeted-v2',scenario:'ridge-passage',rfDistance:range,antennaHeight:2,heading:0,steps:6000}});const r=sim.benchmarkStatus(true);sim.stop();return r;}
    const first=await plan();assert.ok(first.geographicRfPlan);assert.ok(first.rfPlanning.coarseRanked>0);assert.ok(first.geographicRfPlan.profile.length>=250);const before=queries;
    const reused=await plan();assert.equal(reused.rfPlanning.cacheReused,true);assert.deepEqual(reused.geographicRfPlan,first.geographicRfPlan);assert.ok(queries-before<4);
    raise=1;const changed=await plan();assert.equal(changed.rfPlanning.cacheReused,false);assert.ok(changed.rfPlanning.rejections['cached-terrain-changed']);
    provider={};const fresh=await plan();assert.equal(fresh.rfPlanning.cacheReused,false);assert.ok(fresh.geographicRfPlan);
    sim.clearBenchmarkPlans();assert.equal((await plan()).rfPlanning.cacheReused,false);
    for(const r of [20000,50000]){range=r;const result=await plan();assert.ok(result.rfPlanning.coarseRanked>0);assert.ok(result.geographicRfPlan,`missing ${r}: ${JSON.stringify(result.rfPlanning)}`);const actual=metric(result.geographicRfPlan.pilot,result.geographicRfPlan.point);assert.ok(Math.abs(actual-r)<=5);assert.ok(actual<=50000);}
});

test('continuous RF benchmark actually flies from its fixed station and records publication coverage',async()=>{
    const terrain=()=>1000;
    const sim=createSimulator({sampleHeight:async()=>1000,renderedHeight:terrain,benchmarkTerrainProfile:async points=>points.map(terrain),
        terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:10,maxSpeed:40},signal(),{benchmarkGround:1000,benchmarkControls:{script:'acro-targeted-v2',scenario:'rf-continuous',rfDistance:1000,antennaHeight:2,heading:0,steps:6000}});
    const plan=sim.benchmarkStatus(true).geographicRfPlan;assert.ok(plan);assert.equal(plan.transition,'continuous');assert.deepEqual(plan.pilot,{latitude:a.latitude,longitude:a.longitude});
    let serial=0;
    for(let i=0;i<plan.plannedSeconds*60;i++){
        if(i%60===0){const pos=sim.status().position,ray={...pos,height:sim.status().height};const assessment={source:'sampledTerrain',visibility:'clear',confidence:'approximate',sampleCount:40,minimumClearanceMeters:10,maximumSampleGapMeters:12};
            sim.linkAssessment({...assessment,observation:{id:++serial,quality:'valid',ageMs:20}},{pilot:{...plan.pilot,height:1002},rays:[ray],assessment});}
        sim.tick(1/60);if(sim.benchmarkStatus().terminalStep!=null)break;
    }
    const result=sim.benchmarkStatus(true);assert.equal(result.terminalReason,'rf-range-reached');assert.equal(result.contacts,0);assert.ok(result.rfContinuity.maxRangeMeters>990);assert.ok(result.rfContinuity.checkpoints[500]);assert.ok(result.rfContinuity.publications>20);sim.stop();
});

test('early live Hold during descent records the exact fresh blocked observation, not a later polling sample',async()=>{
    const terrain=p=>1000+60*Math.max(0,1-Math.abs(distance(p,a)-500)/100);
    const sim=createSimulator({sampleHeight:async p=>terrain(p),renderedHeight:terrain,benchmarkTerrainProfile:async points=>points.map(terrain),terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:10,maxSpeed:40,failsafe:{enabled:true,mode:'hold',activationDelaySeconds:.6,lossThreshold:.2,recoveryThreshold:.45}},signal(),{benchmarkGround:terrain(a),benchmarkControls:{script:'acro-targeted-v2',scenario:'ridge-passage',rfDistance:1000,rfFailsafe:true,antennaHeight:2,heading:0,steps:6000}});
    const p=sim.benchmarkStatus(true).geographicRfPlan;assert.ok(p);
    const publish=(visibility,id,ageMs=0,station=p.pilot)=>{const state=sim.status(),assessment={source:'sampledTerrain',visibility,confidence:'approximate',sampleCount:200,minimumClearanceMeters:visibility==='clear'?2:-10,maximumSampleGapMeters:5};sim.linkAssessment({...assessment,controlLink:{source:'rfModel',quality:visibility==='clear'?.9:.01},observation:{id,quality:'valid',ageMs}}, {pilot:{...station,height:p.pilotGround+2},rays:[{...state.position,height:state.height}],assessment});};
    let id=0,blocked=false;
    for(let i=0;i<p.plannedSeconds*60;i++){
        const state=sim.benchmarkStatus();
        if(i%12===0){if(state.stage==='rf-clear-dwell')publish('clear',++id);else if(state.stage==='rf-descend'){if(!blocked){publish('obstructed',++id,6000);assert.equal(sim.benchmarkStatus().rfPublicationEvidence.length,1);blocked=true;}publish('obstructed',++id);}}
        sim.tick(1/60);if(sim.benchmarkStatus().terminalStep!=null)break;
    }
    const result=sim.benchmarkStatus(true);assert.equal(result.terminalReason,'rf-hold-activated');assert.equal(result.liveFailsafeHoldVerified,true);assert.equal(result.rfPublicationEvidence.length,2);assert.ok(result.rfActivationEvidence.id>=result.rfPublicationEvidence[1].id);assert.equal(result.rfActivationEvidence.stage,'rf-descend');assert.ok(result.height>p.blockedHeight+3);assert.equal(result.steps,result.terminalStep);sim.stop();
});

test('terrain-following plans cross a 10 km terrain height span exceeding the previous fixed-height ceiling and portable hints revalidate',async()=>{
    const terrain=p=>1000+1300*Math.min(1,distance(p,a)/10000);
    const sim=createSimulator({sampleHeight:async p=>terrain(p),renderedHeight:terrain,benchmarkTerrainIdentity:()=>provider,
        benchmarkTerrainProfile:async points=>points.map(terrain),terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    const provider={};
    const run=async()=>{await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:10,maxSpeed:40},signal(),{benchmarkGround:1000,benchmarkControls:{script:'acro-targeted-v2',scenario:'rf-continuous',rfDistance:10000,antennaHeight:2,heading:0,steps:6000}});const result=sim.benchmarkStatus(true);sim.stop();return result;};
    const first=await run(),plan=first.geographicRfPlan;
    assert.ok(plan);assert.ok(plan.altitudeEnvelope.at(-1)-plan.altitudeEnvelope[0]>1000);
    assert.ok(plan.altitudeEnvelope.every((v,i,arr)=>i===0||Math.abs(v-arr[i-1])<=plan.sampleSpacingMeters*10*.45/plan.speed+.0001));
    assert.ok(first.portableRfHint);assert.deepEqual(Object.keys(first.portableRfHint).sort(),['center','clearPoint','configuration','heading','pilot','point','schema','source','transition']);assert.ok(['pilot','point','clearPoint'].every(k=>!('height' in first.portableRfHint[k])));
    sim.clearBenchmarkPlans();assert.throws(()=>sim.setPortableRfHints([{...first.portableRfHint,heading:16}]));
    sim.setPortableRfHints([first.portableRfHint]);const imported=await run();
    assert.equal(imported.rfPlanning.portableHintMatched,true);assert.equal(imported.rfPlanning.portablePlanReproduced,true);assert.equal(imported.rfPlanning.cacheReused,false);assert.deepEqual(imported.geographicRfPlan,plan);
});

test('Fresnel loss activation uses authoritative fresh observation even without geometric blockage',async()=>{
    const terrain=p=>1000+60*Math.max(0,1-Math.abs(distance(p,a)-500)/100);
    const sim=createSimulator({sampleHeight:async p=>terrain(p),renderedHeight:terrain,benchmarkTerrainProfile:async points=>points.map(terrain),terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:10,maxSpeed:40,failsafe:{enabled:true,mode:'hold',activationDelaySeconds:.6,lossThreshold:.2,recoveryThreshold:.45}},signal(),{benchmarkGround:terrain(a),benchmarkControls:{script:'acro-targeted-v2',scenario:'ridge-passage',rfDistance:1000,rfFailsafe:true,antennaHeight:2,heading:0,steps:6000}});
    const p=sim.benchmarkStatus(true).geographicRfPlan;assert.ok(p);
    let id=0;
    for(let i=0;i<p.plannedSeconds*60;i++){
        const state=sim.benchmarkStatus();
        if(i%12===0&&['rf-clear-dwell','rf-descend'].includes(state.stage)){
            const clear=state.stage==='rf-clear-dwell',assessment={source:'sampledTerrain',visibility:clear?'clear':'fresnelIntrusion',confidence:'approximate',sampleCount:200,minimumClearanceMeters:.2,minimumFresnelMarginMeters:clear?2:-4,maximumSampleGapMeters:5};
            sim.linkAssessment({...assessment,controlLink:{source:'rfModel',quality:clear?.9:.02},observation:{id:++id,quality:'valid',ageMs:0}},{pilot:{...p.pilot,height:p.pilotGround+2},rays:[{...state.position,height:state.height}],assessment});
        }
        sim.tick(1/60);if(sim.benchmarkStatus().terminalStep!=null)break;
    }
    const result=sim.benchmarkStatus(true);assert.equal(result.terminalReason,'rf-hold-activated');assert.equal(result.rfActivationEvidence.authoritative,true);assert.equal(result.rfActivationEvidence.visibility,'fresnelIntrusion');assert.ok(result.rfActivationEvidence.lossTimeSeconds>=.6);sim.stop();
});

test('continuous terrain-following flight traverses a sloping 10 km synthetic corridor without teleporting',async()=>{
    const terrain=p=>1000+1300*Math.min(1,distance(p,a)/10000);
    const sim=createSimulator({sampleHeight:async p=>terrain(p),renderedHeight:terrain,benchmarkTerrainProfile:async points=>points.map(terrain),terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera:()=>{},applyPose:()=>{},isTerrainReady:()=>true,onState:()=>{}});
    await sim.start({...a,agl:35,flightMode:'acro',physicsModel:'advanced',physicsStepHz:120,climbSpeed:10,maxSpeed:40},signal(),{benchmarkGround:1000,benchmarkControls:{script:'acro-targeted-v2',scenario:'rf-continuous',rfDistance:10000,antennaHeight:2,heading:0,steps:6000}});
    const plan=sim.benchmarkStatus(true).geographicRfPlan;assert.ok(plan);let serial=0;
    for(let i=0;i<plan.plannedSeconds*60;i++){
        if(i%60===0){const state=sim.status(),ray={...state.position,height:state.height},assessment={source:'sampledTerrain',visibility:'clear',confidence:'approximate',sampleCount:40,minimumClearanceMeters:10,maximumSampleGapMeters:12};sim.linkAssessment({...assessment,observation:{id:++serial,quality:'valid',ageMs:20}},{pilot:{...plan.pilot,height:1002},rays:[ray],assessment});}
        sim.tick(1/60);if(sim.benchmarkStatus().terminalStep!=null)break;
    }
    const result=sim.benchmarkStatus(true);assert.equal(result.terminalReason,'rf-range-reached');assert.equal(result.contacts,0);assert.ok(result.minimumAgl>10);assert.ok(result.height>2300);assert.ok(result.rfContinuity.maxRangeMeters>9990);assert.equal(result.rfContinuity.validSteps+result.rfContinuity.invalidSteps,result.steps);assert.ok(Object.keys(result.rfContinuity.distanceBands).length>=10);sim.stop();
});

test('thermal comparison explicitly permits adaptive rendering only for continuous active physics cases',async()=>{
    const starts=[];
    const simulator={active:false,async start(settings){starts.push(settings);this.active=true;},stop(){this.active=false;},benchmarkStatus:()=>({targetSteps:12000})};
    const replay=create({simulator,sampleGround:async points=>points.map(()=>1000)});
    const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:35,benchmark:true,activePhysics:true,
        physicsInputScript:'acro-targeted-v2',physicsScenario:'rf-continuous',benchmarkRfDistance:3000,
        settings:{physicsModel:'advanced',physicsStepHz:120,adaptiveRendering:true,adaptiveTargetFps:90}});
    await replay.prepareBenchmark(route,signal());
    await replay.start(route,signal());assert.equal(starts.at(-1).adaptiveRendering,false);
    await replay.start({...route,benchmarkThermalAdaptive:true},signal());
    assert.equal(starts.at(-1).adaptiveRendering,true);assert.equal(starts.at(-1).adaptiveTargetFps,90);
    assert.equal(starts.at(-1).physicsStepHz,120);
    await replay.start({...route,benchmarkThermalAdaptive:true,settings:{...route.settings,adaptiveRendering:false}},signal());
    assert.equal(starts.at(-1).adaptiveRendering,false);
    replay.interrupt();
});

test('speed Acro matrix executes physical turns and native contact runs; no target is explicitly not exercised',async()=>{
    const wallTarget={latitude:a.latitude+80/6378137*180/Math.PI,longitude:a.longitude,height:1015,kind:'building',key:'https://test/wall.b3dm',triangle:0,signature:'fixture',world:{x:1,y:2,z:3},normal:{x:-Math.sin(a.latitude*Math.PI/180)*Math.cos(a.longitude*Math.PI/180),y:-Math.sin(a.latitude*Math.PI/180)*Math.sin(a.longitude*Math.PI/180),z:Math.cos(a.latitude*Math.PI/180)}};
    async function run(scenario,fps,available=true,wrongTriangle=false,promote=false,budgetMode=null){
        let budgetAttempts=0,profileCalls=0,groundChecks=0,planningPicks=0;
        const vertical=['native-roof-contact','native-deck-contact'].includes(scenario),kind=scenario==='bridge-pier-contact'?'bridge':scenario.includes('structure')||scenario==='native-deck-contact'?'structure':'building';
        const target={...wallTarget,kind};
        if(budgetMode==='long-transfer')target.latitude=a.latitude+305/6378137*180/Math.PI;
        if(promote)target.signature=JSON.stringify([[0,0,200],[1000,0,200],[0,1000,200]]);
        const hiddenFace={...target,triangle:1,height:target.height-.2,signature:JSON.stringify([[0,0,0],[1000,0,0],[0,1000,0]])};
        if(vertical)target.normal={x:Math.cos(a.latitude*Math.PI/180)*Math.cos(a.longitude*Math.PI/180),y:Math.cos(a.latitude*Math.PI/180)*Math.sin(a.longitude*Math.PI/180),z:Math.sin(a.latitude*Math.PI/180)};
        const route=base([a,{...b,latitude:46.705}],{benchmarkLimitSeconds:60,benchmark:true,activePhysics:true,activeAcroBenchmark:true,physicsInputScript:'acro-targeted-v2',physicsScenario:scenario,settings:{physicsStepHz:120,physicsModel:'advanced',modelProbes:budgetMode==='limited'?'limited':'standard'}});
        const wall=(from,to)=>!scenario.startsWith('speed-')&&available&&!vertical&&Math.min(from.latitude,to.latitude)<=target.latitude+.25/6378137*180/Math.PI&&Math.max(from.latitude,to.latitude)>=target.latitude-.25/6378137*180/Math.PI&&Math.abs(to.height-target.height)<2&&Math.abs(to.longitude-target.longitude)<.00015;
        const horizontalSurface=(from,to)=>vertical&&available&&Math.min(from.height,to.height)<=target.height+.25&&Math.max(from.height,to.height)>=target.height-.25&&Math.abs(to.latitude-target.latitude)<.000015&&Math.abs(to.longitude-target.longitude)<.00002;
        const contact=(from,to)=>wall(from,to)||horizontalSurface(from,to);
        const sim=createSimulator({sampleHeight:async()=>1000,
            prepareGraphics:budgetMode==='coarse'?async()=>{}:null,
            renderedHeight:()=>budgetMode==='coarse'&&groundChecks++<2?1215:1000,
            benchmarkRayBlocked:budgetMode==='veto'?()=>planningPicks++===0:null,
            benchmarkTerrainProfile:async points=>{
            if(budgetMode==='busy'&&profileCalls++<2)throw Error('provider busy');
            if(budgetMode==='retry'&&profileCalls++===0)return [];
            if(budgetMode==='missing')return points.map(()=>NaN);
            if(budgetMode==='retry')assert.ok(points.length<=48);
            return points.map(()=>1000);
        },benchmarkNativeTargets:(_p,options)=>{assert.equal(options.kind,kind);assert.equal(options.orientation,vertical?'horizontal':'wall');return available?[promote?{...hiddenFace,normal:target.normal}:target]:[];},benchmarkNativeFirstSurface:promote?()=>({state:"sampled",contact:target}):null,benchmarkNativeCorridorReport:()=>{const revalidate=sim.benchmarkStatus()?.stage==='native-revalidate';if(revalidate&&budgetMode&&(budgetMode==='always'||budgetMode==='blocked'||budgetAttempts===0)){budgetAttempts++;return {blocked:budgetMode==='blocked',partial:true,budget:budgetMode!=='blocked',missing:0,tested:0};}return {blocked:false,partial:true,budget:false,missing:1,tested:1};},benchmarkNativeContact:(from,to)=>({verified:contact(from,to)}),modeledCollision:(from,to)=>contact(from,to)?{kind,contactEvidence:{...target,triangle:wrongTriangle?1:target.triangle,signature:wrongTriangle===true?'different':target.signature,source:kind==='bridge'?'generated-bridge-support':'native-cpu'}}:false,terrainCollision:()=>false,captureCamera:()=>({heading:0}),restoreCamera(){},applyPose(){},isTerrainReady:()=>true,onState(){}});
        sim.playbackPose=()=>{throw Error('Speed test must not teleport');};
        const replay=create({simulator:sim,sampleGround:async points=>points.map(()=>1000)});
        await replay.prepareBenchmark(route,signal());await replay.start(route,signal());assert.equal(replay.status().duration,150);
        if(budgetMode!=='rf-off')sim.linkAssessment({observation:{id:42,quality:'valid',ageMs:0},controlLink:{quality:1}},{pilot:{...a,height:1002},rays:[{...a,height:1100}],assessment:{source:'sampledTerrain',sampleCount:2,visibility:'clear'}});
        replay.control({action:'resume'});
        const policies=new Set(),scopePolicies=new Set();
        for(let i=0;i<151*fps&&replay.status().phase!=='finished';i++){
            replay.tick(1/fps);policies.add(sim.modelProbePolicy);scopePolicies.add(sim.modelProbeScopeEnabled);
        }
        if(budgetMode==='limited'){
            assert.equal(policies.has('limited'),scenario!=='speed-slow-course');
            assert.ok(policies.has('standard'));
            assert.ok(scopePolicies.has(true),'high clearance scope remains eligible even at slow course speed');
        }else{
            assert.deepEqual([...policies],[scenario==='speed-probe-control'?'disabled':'standard']);
            assert.deepEqual([...scopePolicies],[false],'default/diagnostic modes do not enable scope');
        }
        assert.equal(replay.status().phase,'finished');const report=sim.benchmarkStatus(true);replay.control({action:'stop'});
        assert.equal(sim.modelProbePolicy,'standard');
        assert.equal(sim.modelProbeScopeEnabled,false);
        if(scenario==='speed-terrain-course'){
            await replay.start(route,signal());
            const reused=sim.benchmarkStatus(true);
            assert.equal(reused.speedTest.terrainCoursePlanReused,true);
            assert.deepEqual(reused.speedPlan,report.speedPlan);
            replay.control({action:'stop'});
        }
        return report;
    }
    const course=await run('speed-course',60);assert.equal(course.terminalReason,'speed-course-completed');assert.ok(course.speedTest.peakHorizontalMs>=49,JSON.stringify(course.speedTest));assert.equal(course.speedScenarioVerified,true,JSON.stringify(course.speedTest));
    const fastLimited=await run('speed-course',60,true,false,false,'limited');
    assert.equal(fastLimited.probeMode,'limited');
    assert.deepEqual(fastLimited.position,course.position);
    const slowCourse=await run('speed-slow-course',60,true,false,false,'limited');
    assert.equal(slowCourse.speedScenarioVerified,true,JSON.stringify(slowCourse.speedTest));
    assert.equal(slowCourse.speedTest.requestedSpeedMs,20);
    assert.ok(slowCourse.speedTest.peakHorizontalMs>=19&&slowCourse.speedTest.peakHorizontalMs<22);
    assert.deepEqual(slowCourse.speedPlan,course.speedPlan);
    for(const scenario of ['speed-course','speed-probe-control']){
        const clean=await run(scenario,60,true,false,false,'rf-off');
        assert.equal(clean.courseMotionVerified,true);
        assert.equal(clean.speedTest.rfPublications,0);
        assert.equal(clean.speedScenarioVerified,false,'production RF gate remains strict');
        assert.deepEqual(clean.speedPlan,course.speedPlan);
    }
    const control=await run('speed-probe-control',60);
    assert.equal(control.speedScenarioVerified,true);
    assert.equal(control.probeMode,'disabled');
    assert.equal(course.probeMode,'standard');
    assert.deepEqual(control.speedPlan,course.speedPlan);
    assert.deepEqual(control.position,course.position);
    const retry=await run('speed-course',60,true,false,false,'retry');
    assert.equal(retry.speedTest.courseRetryBatches,5);
    assert.equal(retry.speedTest.courseProfileRecovered,true);
    assert.deepEqual(retry.speedPlan,course.speedPlan);
    const busy=await run('speed-course',60,true,false,false,'busy');
    assert.equal(busy.speedTest.providerRetries,1);assert.deepEqual(busy.speedPlan,course.speedPlan);
    const settled=await run('speed-course',60,true,false,false,'coarse');
    assert.equal(settled.speedTest.spawnInitialGroundDeltaM,215);
    assert.equal(settled.speedTest.spawnGroundChecks,5);assert.equal(settled.speedTest.spawnGroundStable,true);
    assert.equal(settled.terminalReason,'speed-course-completed');assert.equal(settled.contacts,0);
    const transfer=await run('native-slow-contact',60,true,false,false,'long-transfer');
    assert.equal(transfer.approachPlan.transitMargin,90);
    assert.ok(transfer.approachPlan.cruise>=transfer.approachPlan.maximumTerrain+90);
    assert.equal(transfer.terminalReason,'native-target-contact');
    assert.equal(transfer.speedScenarioVerified,true);
    const screened=await run('native-slow-contact',60,true,false,false,'veto');
    assert.equal(screened.speedTest.rejectionReasons['rendered-obstruction'],1);
    assert.ok(screened.speedTest.planningRays>1&&screened.speedTest.planningRays<=16);
    const missingCourse=await run('speed-course',60,true,false,false,'missing');
    assert.equal(missingCourse.terminalReason,'no-safe-course');
    assert.equal(missingCourse.speedScenarioVerified,false);assert.equal(missingCourse.courseMotionVerified,false);
    const repeat=await run('speed-course',30);assert.deepEqual(course,repeat);
    const slow=await run('native-slow-contact',60);assert.equal(slow.terminalReason,'native-target-contact');assert.equal(slow.speedScenarioVerified,true,JSON.stringify(slow.speedTest));
    const fast=await run('native-fast-contact',60);assert.equal(fast.terminalReason,'native-target-contact',JSON.stringify({stage:fast.stage,steps:fast.steps,events:fast.events,speed:fast.speedTest}));assert.equal(fast.speedScenarioVerified,true,JSON.stringify(fast.speedTest));assert.ok(fast.speedTest.corridorChecks>0);assert.equal(fast.speedTest.corridorChecks,fast.speedTest.corridorPartialChecks);assert.equal(fast.speedTest.corridorBudgetChecks,0);const finalStage=fast.events.find(x=>x.stage==='native-final');assert.ok(Math.abs(Math.atan2(Math.sin(finalStage.heading-fast.approachPlan.direction),Math.cos(finalStage.heading-fast.approachPlan.direction)))<=8*Math.PI/180);
    const recovered=await run('native-fast-contact',60,true,false,false,'once');assert.equal(recovered.speedScenarioVerified,true);assert.equal(recovered.speedTest.finalCorridorBudgetRetries,1);
    const exhausted=await run('native-fast-contact',60,true,false,false,'always');assert.equal(exhausted.terminalReason,'final-geometry-budget');assert.equal(exhausted.speedTest.finalCorridorBudgetRetries,8);assert.equal(exhausted.contacts,0);assert.equal(exhausted.events.some(e=>e.stage==='native-final'),false);
    const blocked=await run('native-fast-contact',60,true,false,false,'blocked');assert.equal(blocked.terminalReason,'final-geometry-blocked');assert.equal(blocked.contacts,0);assert.equal(blocked.speedTest.finalCorridorBudgetRetries,undefined);
    const terrain=await run('speed-terrain-course',60);assert.equal(terrain.speedScenarioVerified,true,JSON.stringify(terrain.speedTest));assert.ok(terrain.speedTest.maximumCourseAglM<=180);assert.equal(terrain.speedTest.terrainCourseCandidates,6);assert.equal(terrain.speedTest.rfEndpointOnlyPublications,1);
    assert.equal(terrain.speedPlan.probeHeights.length,138);assert.equal(terrain.speedPlan.probes,undefined);assert.equal(terrain.speedPlan.probeSchema,1);
    assert.ok(JSON.stringify(terrain.speedPlan).length<2500);
    for(const scenario of ['native-structure-slow-contact','native-structure-fast-contact','native-roof-contact','native-deck-contact','bridge-pier-contact']){const result=await run(scenario,60);assert.equal(result.speedScenarioVerified,true,JSON.stringify({scenario,reason:result.terminalReason,stats:result.speedTest,events:result.events}));assert.equal(result.targetContactEvidence.actual.source,scenario==='bridge-pier-contact'?'generated-bridge-support':'native-cpu');}
    const promoted=await run('native-roof-contact',60,true,false,true);assert.equal(promoted.speedScenarioVerified,true);assert.equal(promoted.speedTest.surfacePromotions,1);
    assert.ok(slow.speedTest.descentOffsetMeters<.4);
    assert.ok(slow.speedTest.descentHorizontalMs<.35);
    assert.ok(fast.speedTest.coarseApproachCandidates>0);
    assert.ok(fast.speedTest.coarseApproachCandidates<=192);
    const wrong=await run('native-slow-contact',60,true,true);assert.equal(wrong.terminalReason,'unexpected-contact');assert.equal(wrong.speedScenarioVerified,false);assert.equal(wrong.targetContactEvidence.sameTile,true);assert.equal(wrong.targetContactEvidence.sameTriangle,false);
    const duplicate=await run('native-slow-contact',60,true,'duplicate');assert.equal(duplicate.speedScenarioVerified,true);assert.equal(duplicate.targetContactEvidence.sameTriangle,false);assert.equal(duplicate.targetContactEvidence.identity,'equivalent-geometry');
    const missing=await run('native-fast-contact',60,false);assert.equal(missing.terminalReason,'no-target');assert.equal(missing.speedScenarioVerified,false);assert.equal(missing.contacts,0);
});

test('BKG experiment admits terrain-relative routes, refuses absolute and recorded tracks',async()=>{
    const {validateRegionalRoute}=require('../../web/features/flight/flight_recording.js').routePlayback;
    const points=[a,{...b,latitude:b.latitude+.002,heightMode:'unspecified'}];
    validateRegionalRoute(base(points));
    assert.throws(()=>validateRegionalRoute(base(points,{benchmarkRfDistance:1000})),/Geographic RF qualification/);
    assert.throws(()=>validateRegionalRoute(base([a,{...b,heightMode:'absolute'}])),/terrain-relative AGL/);
    assert.throws(()=>validateRegionalRoute(base([a,b],{recorded:[
        {seconds:0,absoluteElevationMeters:1000},{seconds:1,absoluteElevationMeters:1001},
    ]})),/terrain-relative AGL/);
    let sampled=0;
    const simulator={active:false,async start(settings,_signal,options){
        assert.equal(settings.agl,30);assert.equal(options.benchmarkGround,42);this.active=true;
    },stop(){this.active=false;},playbackPose(p){assert.equal(p.height,72);},playbackEnd(){}};
    const replay=create({simulator,sampleGround:async points=>{sampled+=points.length;return points.map(()=>42);}});
    await replay.prepareBenchmark({...base(points),benchmarkLimitSeconds:35},signal());
    await replay.start({...base(points),benchmark:true},signal());
    assert.equal(sampled,2,'native terrain snapshot is shared by all benchmark passes');
    assert.equal(replay.active,true);
});

test('recorded benchmark spawn still checks the current provider rather than old terrain metadata',async()=>{
    const m=mock();
    await assert.rejects(()=>m.playback.prepareBenchmark(base([a,b],{
        benchmarkLimitSeconds:35,
        recorded:[
            {seconds:0,absoluteElevationMeters:950,terrainElevationMeters:920},
            {seconds:15,absoluteElevationMeters:950,terrainElevationMeters:920},
        ],
    }),signal()),/Invalid benchmark spawn height/);
});
