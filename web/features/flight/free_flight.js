(function(root,factory){
    const isNode=typeof module==='object'&&module.exports;
    const api=factory(isNode?require('../navigation/controller_input.js'):root.FPVControllerInput,
        isNode?require('./physics/battery_simulation.js'):root.FPVBatterySimulation,
        isNode?require('./hud/signal_hud.js'):root.FPVSignalHud,
        isNode?require('../signal/simulated_failsafe.js'):root.FPVSimulatedFailsafe,
        isNode?require('./physics/rescue_velocity.js'):root.FPVRescueVelocity,
        isNode?require('./physics/flight_physics.js'):root.FPVFlightPhysics,
        isNode?require('./physics/motor_propeller.js'):root.FPVMotorPropeller,
        isNode?require('./physics/electrical_propulsion.js'):root.FPVElectricalPropulsion,
        isNode?require('./physics/body_axis_aerodynamics.js'):root.FPVBodyAxisAerodynamics,
        isNode?require('./physics/rotational_dynamics.js'):root.FPVRotationalDynamics,
        isNode?require('./autonomous_flight_control.js'):root.FPVAutonomousFlightControl,
        isNode?require('./physics/descent_aerodynamics.js'):root.FPVDescentAerodynamics,
        isNode?require('./physics/collision_response.js'):root.FPVCollisionResponse,
        isNode?require('../signal/rf_estimation.js'):root.FPVRfEstimation);
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVFreeFlight=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(controller,batterySimulation,signalHud,failsafeModule,rescueVelocity,flightPhysics,motorPropeller,electricalPropulsion,bodyAxisAerodynamics,rotationalDynamics,autonomousControl,descentAerodynamics,collisionResponse,rfEstimation){
    'use strict';
    const R=6378137,rad=Math.PI/180,g=9.80665;
    // throttle, yaw, pitch, roll; scripted by physics time, not render time.
    const acroBenchmarkInputs=[[.65,0,.15,0],[.55,.25,0,.8],[.5,0,.85,0],[.12,0,.4,0],[.6,-.4,-.45,0],[.35,0,0,-.7]];
    const benchmarkInputs=[[.7,0,.25],[.5,.6,0],[0,.8,-.15],[-.5,0,0],[0,-.8,.2],[.65,0,0]];
    const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
    const valid=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&Math.abs(p.latitude)<89.9&&Math.abs(p.longitude)<=180;
    const wrap=a=>((a%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
    const rateCommand=(stick,maximum,expo)=>maximum*stick*((1-expo)+expo*stick*stick);
    function move(p,north,east){return {latitude:p.latitude+north/R/rad,
        longitude:((p.longitude+east/(R*Math.cos(p.latitude*rad))/rad+540)%360)-180};}
    function distance(a,b){
        const x=(a.latitude-b.latitude)*rad,y=(a.longitude-b.longitude)*rad;
        const h=Math.sin(x/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(y/2)**2;
        return 2*R*Math.asin(Math.sqrt(clamp(h,0,1)));
    }
    function bearing(a,b){
        const lat1=a.latitude*rad,lat2=b.latitude*rad,dl=(b.longitude-a.longitude)*rad;
        return wrap(Math.atan2(Math.sin(dl)*Math.cos(lat2),
            Math.cos(lat1)*Math.sin(lat2)-Math.sin(lat1)*Math.cos(lat2)*Math.cos(dl)));
    }
    function validateMsaa(value){
        if(value==='off')return 'x1'; // Legacy Build 183 commands.
        if(!['profile','x1','x2','x4'].includes(value))throw Error('Invalid flight MSAA mode');
        return value;
    }
    function streamingOptions({terrainHorizon='standard',flightStreaming='standard',modelProbes='standard'}){
        if(!['standard','reduced','near'].includes(terrainHorizon)||
            !['standard','paced','sprint'].includes(flightStreaming)||
            !['standard','limited'].includes(modelProbes))throw Error('Invalid flight streaming preference');
        return {terrainHorizon,flightStreaming,modelProbes};
    }
    function parameters(c){
        const p={...streamingOptions(c),agl:c.agl??20,maxSpeed:c.maxSpeed??15,climbSpeed:c.climbSpeed??5,
            acceleration:c.acceleration??6,deceleration:c.deceleration??4,flightMode:c.flightMode??'angle',cameraTiltDegrees:c.cameraTiltDegrees??0,cameraFovDegrees:c.cameraFovDegrees??90,graphicsProfile:c.graphicsProfile??'balanced',msaaMode:validateMsaa(c.msaaMode===undefined?'profile':c.msaaMode),renderScale:c.renderScale??null,hdFlightResolution:c.hdFlightResolution===true,hudStyle:c.hudStyle??'goggles',physicsModel:c.physicsModel??'advanced',physicsStepHz:c.physicsStepHz??120,showCoordinates:c.showCoordinates??false,
            adaptiveRendering:c.adaptiveRendering??false,adaptiveTargetFps:c.adaptiveTargetFps??60,adaptiveMaxStructuresSse:c.adaptiveMaxStructuresSse??48,adaptiveMinRenderScale:c.adaptiveMinRenderScale??null,
            showBatteryVoltage:c.showBatteryVoltage??false,showBatteryCellVoltage:c.showBatteryCellVoltage??false,
            signalHud:signalHud.settings(c.signalHud??{}),failsafe:failsafeModule.configuration(c.failsafe??{}),
            lowBatteryCellVoltage:c.lowBatteryCellVoltage??3.5,criticalBatteryCellVoltage:c.criticalBatteryCellVoltage??3.3,
            batteryUseChemistryThresholds:c.batteryUseChemistryThresholds??true,
            batterySagResistanceOhmsPerCell:c.batterySagResistanceOhmsPerCell??0,batteryProfile:c.batteryProfile??null,propulsionProfile:c.propulsionProfile??null,
            acroThrustToWeight:c.acroThrustToWeight??4,acroThrustCurve:c.acroThrustCurve??1,
            acroMotorTimeConstant:c.acroMotorTimeConstant??.04,acroTerminalVelocity:c.acroTerminalVelocity??22.5,
            aerodynamics:bodyAxisAerodynamics.configuration(c.aerodynamics??{},c.acroTerminalVelocity??22.5),
            rotation:rotationalDynamics.configuration(c.rotation??{}),
            descentAerodynamics:descentAerodynamics.configuration(c.descentAerodynamics??{}),
            collisionResponse:collisionResponse.configuration(c.collisionResponse??{}),
            acroRollRate:c.acroRollRate??180,acroPitchRate:c.acroPitchRate??180,
            acroYawRate:c.acroYawRate??180,acroRateExpo:c.acroRateExpo??0,controller:controller.configuration(c.controller)};
        for(const [key,min,max] of [['agl',1,1000],['maxSpeed',.5,100],['climbSpeed',.2,30],
            ['acceleration',.2,50],['deceleration',.2,50],['cameraTiltDegrees',0,80],['cameraFovDegrees',50,140],['acroThrustToWeight',1.1,12],
            ['acroThrustCurve',0,1],['acroMotorTimeConstant',0,.5],['acroTerminalVelocity',5,120],
            ['acroRollRate',10,1500],['acroPitchRate',10,1500],['acroYawRate',10,1500],['acroRateExpo',0,1]]){
            if(!Number.isFinite(p[key])||p[key]<min||p[key]>max)throw new Error(`Invalid flight ${key}`);
        }
        if(!['gps','angle','acro'].includes(p.flightMode))throw new Error('Unknown flight mode');
        flightPhysics.configuration({mode:p.physicsModel,hz:p.physicsStepHz});
        if(!['quality','balanced','performance','compatibility'].includes(p.graphicsProfile))throw new Error('Unknown flight graphics profile');
        if(p.renderScale!==null&&(!Number.isFinite(p.renderScale)||p.renderScale<.4||p.renderScale>1))throw Error('Invalid render scale');
        if(typeof p.adaptiveRendering!=='boolean'||![30,60,90,120].includes(p.adaptiveTargetFps)||![24,32,40,48,64].includes(p.adaptiveMaxStructuresSse)||(p.adaptiveMinRenderScale!==null&&(!Number.isFinite(p.adaptiveMinRenderScale)||p.adaptiveMinRenderScale<.4||p.adaptiveMinRenderScale>1)))throw Error('Invalid adaptive rendering settings');
        if(!['goggles','betaflight'].includes(p.hudStyle))throw new Error('Unknown flight HUD style');
        if(typeof p.showCoordinates!=='boolean')throw new Error('Invalid HUD coordinate visibility');
        if(typeof p.showBatteryVoltage!=='boolean'||typeof p.showBatteryCellVoltage!=='boolean')throw new Error('Invalid battery HUD visibility');
        if(!Number.isFinite(p.lowBatteryCellVoltage)||!Number.isFinite(p.criticalBatteryCellVoltage)||
            p.criticalBatteryCellVoltage<.5||p.criticalBatteryCellVoltage>4.4||p.lowBatteryCellVoltage<.6||p.lowBatteryCellVoltage>4.5||p.lowBatteryCellVoltage<=p.criticalBatteryCellVoltage)
            throw new Error('Invalid estimated battery voltage thresholds');
        if(typeof p.batteryUseChemistryThresholds!=='boolean')throw new Error('Invalid chemistry threshold mode');
        if(!Number.isFinite(p.batterySagResistanceOhmsPerCell)||p.batterySagResistanceOhmsPerCell<0||p.batterySagResistanceOhmsPerCell>.1)
            throw new Error('Invalid estimated battery sag');
        return p;
    }
    // Body forward/right/down -> local north/east/down, a right-handed frame.
    // Quaternions keep Acro attitude continuous through inverted flight/loops.
    const multiply=(a,b)=>({w:a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z,
        x:a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y,y:a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,
        z:a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w});
    function normalized(q){const n=Math.hypot(q.w,q.x,q.y,q.z);return {w:q.w/n,x:q.x/n,y:q.y/n,z:q.z/n};}
    function rotate(q,v){const p=multiply(multiply(q,{w:0,...v}),{w:q.w,x:-q.x,y:-q.y,z:-q.z});return {x:p.x,y:p.y,z:p.z};}
    function euler(yaw,pitch,roll){
        const axis=(angle,x,y,z)=>({w:Math.cos(angle/2),x:x*Math.sin(angle/2),y:y*Math.sin(angle/2),z:z*Math.sin(angle/2)});
        return multiply(multiply(axis(yaw,0,0,1),axis(pitch,0,1,0)),axis(roll,1,0,0));
    }
    function createSimulator({sampleHeight,renderedHeight:rawRenderedHeight,terrainCollision:rawTerrainCollision,modeledCollision:rawModeledCollision=()=>false,collisionAvailability:rawCollisionAvailability=()=>({ready:true}),
        onSurfaceDiscontinuity=()=>false,benchmarkTerrainProfile=null,benchmarkTerrainIdentity=()=>null,benchmarkModelTarget=()=>null,benchmarkModelTargets=null,benchmarkNativeFocus=()=>{},benchmarkNativeTargets=()=>[],benchmarkNativeContact=()=>null,benchmarkRevalidateBridgeTarget=()=>null,benchmarkNativeFirstSurface=null,benchmarkRayBlocked=null,benchmarkNativeCorridorBlocked=null,benchmarkNativeCorridorReport=null,benchmarkContactCounters=()=>null,benchmarkCorridorBlocked=null,benchmarkTargetCollision=()=>false,benchmarkTargetContact=null,captureCamera,restoreCamera,applyPose,applyGraphics,applyMsaa,prepareGraphics,
        isTerrainReady,onState,sampleWind:rawSampleWind=()=>null,measurePhysicsStep=null,measurePhysicsPhase=null,profilePhysics=()=>false,beginPhysicsFrame=()=>{},endPhysicsFrame=()=>{}}){
        let detailedPhysics=false;
        const profileCall=(name,fn)=>fn&&((a,b)=>detailedPhysics?measurePhysicsPhase(name,()=>fn(a,b)):fn(a,b));
        const renderedHeight=profileCall('terrainHeight',rawRenderedHeight),terrainCollision=profileCall('terrainSweep',rawTerrainCollision),
            modeledCollision=profileCall('modelCollision',rawModeledCollision),collisionAvailability=profileCall('collisionAvailability',rawCollisionAvailability),sampleWind=profileCall('wind',rawSampleWind);
        let active=false,pending=false,paused=false,playback=false,operation=0,abort=null,saved=null,spawn=null,position=null;
        let height=0,heading=0,pitch=0,roll=0,ground=null,homeHeight=null,reason=null,config=parameters({}),q=euler(0,0,0),gpsHeadingTarget=0;
        let velocity={north:0,east:0,up:0},rates={x:0,y:0,z:0},rotationTorque=rotationalDynamics.initialState(),input={throttle:0,yaw:0,pitch:0,roll:0};
        let forward=0,right=0,vertical=0,throttle=0,motorThrust=0;
        let deferPose=false;
        let wind={north:0,east:0,up:0},windInfo=null,flightElapsedSeconds=0;
        let battery=null,propulsion=null,propulsionState=null,propulsionElectrical=null,propulsionHoverCommand=0,lastReplaySeconds=null,linkAssessment=null,wasFailsafeControlled=false;
        let flightControl=null; // Latest advanced autonomous guidance/actuator targets.
        let aeroFloor=null,descentEffects=null,lastCollision=null,groundContact=false;
        // A Cesium globe tile can be absent even when the terrain provider is ready.
        // Unknown heights must not be converted to a contact or a fabricated floor.
        let terrainVerification={state:'complete',samples:0,missingSamples:0,unverifiedDistanceMeters:0};
        const failsafe=failsafeModule.create();
        const keys=new Set();
        // Self-centring sticks: Acro uses only the upper half for motor command.
        function motorCommand(){return config.flightMode==='acro'?Math.max(0,throttle):(throttle+1)/2;}
        function clearKeys(){keys.clear();input.throttle=input.yaw=input.pitch=input.roll=0;forward=right=vertical=throttle=0;}
        function brake(){velocity={north:0,east:0,up:0};rates={x:0,y:0,z:0};rotationTorque=rotationalDynamics.initialState();}
        function orientation(attitude=q){
            const tilt=config.cameraTiltDegrees*rad,c=Math.cos(tilt),s=Math.sin(tilt);
            const f=rotate(attitude,{x:c,y:0,z:-s}),u=rotate(attitude,{x:-s,y:0,z:-c});
            return {direction:{north:f.x,east:f.y,up:-f.z},up:{north:u.x,east:u.y,up:-u.z}};
        }
        function status(){return {active,pending,paused,playback,flightId:operation,mode:config.flightMode,cameraTiltDegrees:config.cameraTiltDegrees,cameraFovDegrees:config.cameraFovDegrees,graphicsProfile:config.graphicsProfile,msaaMode:config.msaaMode,terrainHorizon:config.terrainHorizon,flightStreaming:config.flightStreaming,modelProbes:config.modelProbes,renderScale:config.renderScale,hdFlightResolution:config.hdFlightResolution,hudStyle:config.hudStyle,physicsModel:config.physicsModel,physicsStepHz:config.physicsStepHz,aerodynamics:config.aerodynamics,rotation:config.rotation,
            descentAerodynamics:config.descentAerodynamics,descentEffects,
            collisionResponse:config.collisionResponse,lastCollision,physicsDiagnostics:runtime?.diagnostics()??null,showCoordinates:config.showCoordinates,showBatteryVoltage:config.showBatteryVoltage,
            showBatteryCellVoltage:config.showBatteryCellVoltage,signalHud:{...config.signalHud},
            failsafeSettings:{...config.failsafe},failsafe:failsafe.status(),lowBatteryCellVoltage:config.lowBatteryCellVoltage,
            criticalBatteryCellVoltage:config.criticalBatteryCellVoltage,
            batteryUseChemistryThresholds:config.batteryUseChemistryThresholds,
            battery:config.showBatteryVoltage?(battery?.snapshot(config.batteryUseChemistryThresholds?{}:{lowVoltagePerCell:config.lowBatteryCellVoltage,criticalVoltagePerCell:config.criticalBatteryCellVoltage})??{available:false,estimated:true}):null,
            propulsion:propulsionState&&{...propulsionState},
            controller:config.controller,flightControl:flightControl&&{...flightControl},position:position&&{...position},height,heading,pitch,roll,
            throttle:motorCommand(),thrustAcceleration:motorThrust,verticalSpeed:velocity.up,wind:windInfo,
            attitude:{...q},angularVelocity:{...rates},controlTorque:config.physicsModel==='advanced'?{...rotationTorque}:null,agl:Number.isFinite(ground)?height-ground:null,
            terrainVerification:{...terrainVerification},
            speed:Math.hypot(velocity.north,velocity.east,velocity.up),horizontalSpeed:Math.hypot(velocity.north,velocity.east),
            // Simulator-modelled 3D air-relative speed. Never a measured sensor
            // reading; wind is the current simulated wind vector, not a forecast.
            airspeedMetersPerSecond:Math.hypot(velocity.north-wind.north,velocity.east-wind.east,velocity.up-wind.up),
            home:spawn&&{...spawn},heightAboveHome:Number.isFinite(homeHeight)?height-homeHeight:null,
            distance:spawn&&position?distance(spawn,position):0,reason};}
        function publish(){onState(status());}
        function pose(){if(!deferPose)applyPose({...position,...status(),...(config.flightMode==='gps'&&config.physicsModel==='legacy'?{}:orientation())});}
        function physicsSnapshot(){return {position:position&&{...position},height,heading,pitch,roll,
            attitude:{...q},velocity:{...velocity},angularVelocity:{...rates},
            propulsionAcceleration:motorThrust,
            environment:{gravityAcceleration:{north:0,east:0,up:-g},
                windVelocity:{north:wind.north,east:wind.east,up:wind.up},
                // Collision queries are resolved by the shared swept-path layer.
                collisionSource:'terrain-and-supported-models'}};}
        function renderPhysics(previous,current,alpha){
            if(!active)return;
            if(!previous||!current||!previous.position||!current.position){pose();return;}
            const interpolated=flightPhysics.interpolateState(previous,current,alpha);
            const output={...status(),...interpolated};
            applyPose({...interpolated.position,...output,...(config.flightMode==='gps'&&config.physicsModel==='legacy'?{}:orientation(interpolated.attitude))});
        }
        let runtime=null,benchmarkScript=null,benchmarkSteps=0,benchmarkContacts=0,benchmarkBlocked=0,benchmarkFailsafe=0,benchmarkTerrainContacts=0,benchmarkModelContacts=0;
        let benchmarkV2=null,benchmarkGuidance=null;
        const rfPlanCache=new Map(),nativePlanCache=new Map(),coursePlanCache=new Map();
        let rfPlanProvider=null,portableHints=[];
        // Portable packages deliberately contain candidate coordinates/indices only,
        // never provider elevations, raw profiles, tiles or credentials.
        function setPortableRfHints(value){
            if(!Array.isArray(value)||value.length>32)throw Error('Invalid portable RF package');
            const checked=value.map(h=>{
                if(h?.schema!==1||h.source!=='standard-swiss-terrain'||typeof h.configuration!=='string'||h.configuration.length>24000||!Number.isInteger(h.center)||h.center<0||h.center>4||!Number.isInteger(h.heading)||h.heading<0||h.heading>15)throw Error('Invalid portable RF candidate');
                if(!['continuous','vertical','horizontal-vertical'].includes(h.transition)||![h.point,h.clearPoint,h.pilot].every(valid))throw Error('Invalid portable RF geometry');
                const coordinate=p=>({latitude:p.latitude,longitude:p.longitude});
                return {schema:1,source:h.source,configuration:h.configuration,center:h.center,heading:h.heading,transition:h.transition,point:coordinate(h.point),clearPoint:coordinate(h.clearPoint),pilot:coordinate(h.pilot)};
            });portableHints=checked;return {count:checked.length};
        }
        function clearBenchmarkPlans(){rfPlanCache.clear();nativePlanCache.clear();coursePlanCache.clear();rfPlanProvider=null;}
        const targetedBenchmark=()=>benchmarkScript?.script==='acro-targeted-v2';
        const speedBenchmark=()=>targetedBenchmark()&&['speed-course','speed-slow-course','speed-probe-control','speed-terrain-course','native-slow-contact','native-fast-contact','native-structure-slow-contact','native-structure-fast-contact','native-roof-contact','native-deck-contact','bridge-pier-contact'].includes(benchmarkScript.scenario);
        const courseBenchmark=()=>speedBenchmark()&&benchmarkScript.scenario.startsWith('speed-');
        // A diagnostic RF-off lap must still prove the same speed, turns,
        // completion, and uninterrupted motion as the RF-enabled course.
        const courseMotionVerified=()=>courseBenchmark()&&benchmarkBlocked===0&&benchmarkFailsafe===0&&
            benchmarkV2.terminalReason==='speed-course-completed'&&(benchmarkScript.scenario==='speed-slow-course'?benchmarkV2.speedTest.peakHorizontalMs>=19&&benchmarkV2.speedTest.peakHorizontalMs<=22:benchmarkV2.speedTest.peakHorizontalMs>=49)&&(benchmarkV2.speedTest.curveCombinedRadians??0)>=Math.PI/3&&benchmarkV2.speedTest.turns.some(t=>t.stage==='speed-reverse'&&t.maxChangeRadians>=Math.PI*2/3);
        const nativeContactBenchmark=()=>speedBenchmark()&&!courseBenchmark();
        const fastContactBenchmark=()=>nativeContactBenchmark()&&benchmarkScript.scenario.includes('fast');
        const verticalContactBenchmark=()=>nativeContactBenchmark()&&['native-roof-contact','native-deck-contact'].includes(benchmarkScript.scenario);
        function event(type,detail={}){
            if(!benchmarkV2||benchmarkV2.events.length>=128)return;
            benchmarkV2.events.push({step:benchmarkSteps,type,position:{...position},height,heading,pitch,roll,...detail});
        }
        function benchmarkStage(next){
            if(benchmarkV2.stage===next)return;
            benchmarkV2.stage=next;benchmarkV2.stageStep=benchmarkSteps;benchmarkV2.rotation=0;
            event('stage',{stage:next});
        }
        function nativeApproachClear(a,z){
            const length=Math.hypot(distance(a,z),z.height-a.height),n=Math.max(1,Math.ceil(length/10));let last=a;
            const gap=distance(a,z),h=bearing(a,z),scope={from:a,to:z};
            const stats=benchmarkV2?.speedTest;if(stats)stats.corridorLastFailure=null;
            for(let i=1;i<=n;i++){const f=i/n,next=i===n?z:{...move(a,Math.cos(h)*gap*f,Math.sin(h)*gap*f),height:a.height+(z.height-a.height)*f};
                if(benchmarkCorridorBlocked?.(last,next,null)){if(stats)stats.corridorLastFailure='physical-contact';return false;}
                const report=benchmarkNativeCorridorReport?.(last,next,scope);
                if(report){
                    if(stats){stats.corridorChecks=(stats.corridorChecks??0)+1;stats.corridorPartialChecks=(stats.corridorPartialChecks??0)+(report.partial?1:0);stats.corridorBudgetChecks=(stats.corridorBudgetChecks??0)+(report.budget?1:0);stats.corridorMissingMeshes=(stats.corridorMissingMeshes??0)+(report.missing??0);}
                    if(report.blocked||report.budget){if(stats)stats.corridorLastFailure=report.blocked?'native-contact':'budget';return false;}
                }else if(benchmarkNativeCorridorBlocked?.(last,next)){if(stats)stats.corridorLastFailure='native-contact';return false;}
                last=next;}
            return true;
        }
        function nativeLaunchClear(start,direction){
            const forward=(p,meters)=>({...move(p,Math.cos(direction)*meters,Math.sin(direction)*meters),height:p.height});
            // The first twelve metres include acceleration/attitude settling.
            // Screen the centre and two parallel offsets, not just a nominal
            // ray from stand-off to target. This is a conservative planning
            // envelope, not a change to the aircraft's collision radius.
            for(const offset of [0,-1.25,1.25]){
                const a={...move(start,-Math.sin(direction)*offset,Math.cos(direction)*offset),height:start.height};
                if(!nativeApproachClear(a,forward(a,12)))return false;
            }
            return true;
        }
        function nativeApproachEnd(t,plan){return plan.vertical?{...t,height:t.height+1.5}:{...move(t,-Math.cos(plan.direction)*1.5,-Math.sin(plan.direction)*1.5),height:t.height};}
        async function initTargetedBenchmark(signal){
            if(!targetedBenchmark())return;
            const scenario=benchmarkScript.scenario;
            const targets=scenario==='model-approach'?(benchmarkModelTargets?.({...position,height})??[benchmarkModelTarget({...position,height})]).filter(Boolean).slice(0,4):[];
            const target=targets[0]??null;
            const initial={position:{...position},height,ground,heading,pitch,roll,attitude:{...q},velocity:{...velocity},rates:{...rates},motorThrust};
            benchmarkV2={stage:'initial',stageStep:0,rotation:0,completed:[],events:[],target,
                targetContactSteps:0,terminalStep:null,terminalReason:null,approachPlan:null,geographicRfPlan:null,minimumAgl:null,peakAgl:height-homeHeight,maneuverSteps:0,interruptedManeuvers:0,
                rfActivated:false,rfPremature:false,rfRecovered:false,lastFailsafePhase:'normal',lastContact:null,
                initial,configuration:JSON.parse(JSON.stringify(config)),climbTarget:Math.max(homeHeight+180,height+30)};
            if(scenario==='rf-regression'){
                const from={latitude:46,longitude:8,height:1000},to={latitude:46.045,longitude:8,height:1000};
                const clear={source:'sampledTerrain',confidence:'approximate',visibility:'clear',minimumClearanceMeters:20,minimumFresnelMarginMeters:15};
                const obstructed={...clear,visibility:'obstructed',minimumClearanceMeters:-100,minimumFresnelMarginMeters:-110};
                benchmarkV2.rfFixture={from,to,clear,obstructed,settings:rfEstimation.defaults,
                    clearLink:rfEstimation.assess(clear,from,to).controlLink,obstructedLink:rfEstimation.assess(obstructed,from,to).controlLink};
            }
            // Planning samples provider heights, not an assumed flat spawn datum.
            const profile=async(points,requestSignal=signal,onFailure=null)=>{
                try{
                    const values=benchmarkTerrainProfile?await benchmarkTerrainProfile(points,requestSignal):await Promise.all(points.map(p=>sampleHeight(p,requestSignal)));
                    requestSignal?.throwIfAborted();
                    if(!Array.isArray(values)||values.length!==points.length||!values.every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)){
                        onFailure?.('incomplete-terrain-profile');return null;
                    }
                    return values;
                }catch(error){
                    requestSignal?.throwIfAborted();
                    onFailure?.(error instanceof TypeError?'terrain-type-error':error instanceof RangeError?'terrain-range-error':'terrain-provider-error');
                    return null;
                }
            };
            if(speedBenchmark()){
                const b=benchmarkV2,fast=fastContactBenchmark(),vertical=verticalContactBenchmark(),kind=scenario==='bridge-pier-contact'?'bridge':scenario.includes('structure')||scenario==='native-deck-contact'?'structure':'building';
                b.speedTest={requestedSpeedMs:scenario==='speed-slow-course'?20:nativeContactBenchmark()&&!fast?3:50,peakHorizontalMs:0,peakApproachMs:0,impactSpeedMs:null,impactHorizontalMs:null,rfValidSteps:0,rfInvalidSteps:0,rfMaxInvalidSteps:0,rfInvalidStreak:0,rfPublications:0,rfLastId:null,rfMaxAgeMs:0,rfMaxRangeMeters:0,rfVisibility:{},rfStages:{},rfEvidence:[],turns:[],planVersion:5};
                if(courseBenchmark()){
                    // Retry a failed full profile in smaller ordered batches.
                    // Never substitute warmup heights or relax corridor checks.
                    const courseProfile=async points=>{
                        const provider=benchmarkTerrainIdentity();
                        const failed=reason=>{b.speedTest.courseProfileFailure=reason;};
                        const values=await profile(points,signal,failed);
                        signal?.throwIfAborted();
                        if(provider!==benchmarkTerrainIdentity()){failed('provider-changed');return null;}
                        if(values)return values;
                        const retry=[];
                        b.speedTest.courseRetryBatches=0;
                        for(let i=0;i<points.length;i+=48){
                            signal?.throwIfAborted();
                            b.speedTest.courseRetryBatches++;
                            const chunk=points.slice(i,i+48);
                            let batch=await profile(chunk,signal,failed);
                            // A busy provider can still reject the first small
                            // request. Bound the total backoff for this course.
                            while(!batch&&b.speedTest.courseProfileFailure==='terrain-provider-error'&&
                                (b.speedTest.providerRetries??0)<2&&provider===benchmarkTerrainIdentity()){
                                signal?.throwIfAborted();
                                const attempt=b.speedTest.providerRetries=(b.speedTest.providerRetries??0)+1;
                                await new Promise(resolve=>setTimeout(resolve,150*attempt));
                                signal?.throwIfAborted();
                                if(provider!==benchmarkTerrainIdentity()){failed('provider-changed');return null;}
                                batch=await profile(chunk,signal,failed);
                            }
                            signal?.throwIfAborted();
                            if(provider!==benchmarkTerrainIdentity()){failed('provider-changed');return null;}
                            if(!batch)return null;
                            retry.push(...batch);
                        }
                        b.speedTest.courseProfileRecovered=true;
                        return retry;
                    };
                    if(scenario==='speed-terrain-course'){
                        // Plan six deterministic orientations of the same speed
                        // schedule. A nominal kinematic corridor selects the
                        // lowest-relief candidate, NOT a teleported trajectory.
                        const headings=[0,Math.PI/4,-Math.PI/4,Math.PI/2,-Math.PI/2,Math.PI].map(h=>wrap(benchmarkScript.heading+h));
                        const phases=[ [10,0,50],[6,Math.PI/2,50],[6,Math.PI/2,50],[10,-Math.PI/2,50],[5,-Math.PI/2,50],[8,-Math.PI/2,0] ];
                        const paths=headings.map(course=>{
                            let p={...spawn},vn=0,ve=0;const points=[p];
                            for(const [index,[seconds,angle,speed]] of phases.entries())for(let j=0;j<seconds;j++){
                                const h=course+(index===1?angle*Math.min(1,(j+.5)/4):angle),dn=Math.cos(h)*speed-vn,de=Math.sin(h)*speed-ve,scale=Math.min(1,6.4/Math.max(.001,Math.hypot(dn,de)));
                                const nextN=vn+dn*scale,nextE=ve+de*scale;p=move(p,(vn+nextN)/2,(ve+nextE)/2);vn=nextN;ve=nextE;
                                points.push(p);
                            }
                            // Cross-track probes cover some trajectory tracking
                            // error. The actual flight still checks terrain and
                            // collision at its own position in every step.
                            return {course,points:points.flatMap((p,i)=>{const h=i+1<points.length?bearing(p,points[i+1]):course;return [p,move(p,Math.cos(h+Math.PI/2)*45,Math.sin(h+Math.PI/2)*45),move(p,Math.cos(h-Math.PI/2)*45,Math.sin(h-Math.PI/2)*45)];})};
                        });
                        const points=paths.flatMap(p=>p.points),heights=await courseProfile(points);
                        if(heights){let offset=0;const plans=[];
                            for(const path of paths){const values=heights.slice(offset,offset+path.points.length);offset+=values.length;
                                const floors=Array.from({length:values.length/3},(_,i)=>Math.max(...values.slice(i*3,i*3+3)));
                                const localRise=Math.max(...floors.map((v,i)=>Math.max(...floors.slice(i,i+5))-v));
                                const startHeight=Math.max(height,Math.max(...floors.slice(0,5))+55);
                                if(startHeight-ground>180||localRise>125)continue;
                                const relief=Math.max(...floors)-Math.min(...floors),variation=floors.reduce((sum,v,i)=>sum+(i?Math.abs(v-floors[i-1]):0),0);
                                plans.push({cruise:startHeight,heading:path.course,sampleCount:path.points.length,terrainFollowing:true,probes:path.points.map((p,i)=>({...p,height:values[i]})),planningScore:localRise*2+relief+variation*.1});
                            }
                            plans.sort((a,b)=>a.planningScore-b.planningScore);
                            const key=JSON.stringify([spawn.latitude,spawn.longitude,benchmarkScript.heading,height,ground,config.physicsStepHz,config.propulsionProfile,config.batteryProfile,config.aerodynamics]);
                            const saved=coursePlanCache.get(key),provider=benchmarkTerrainIdentity();
                            // Re-sample current terrain before reusing a course; never fly stale cached heights.
                            const reusable=saved&&saved.provider===provider&&plans.find(p=>p.heading===saved.plan.heading&&p.cruise===saved.plan.cruise&&p.probes.every((v,i)=>v.height===saved.plan.probes[i]?.height));
                            b.speedPlan=reusable||plans[0]||null;b.speedTest.terrainCoursePlanReused=!!reusable;
                            if(b.speedPlan){coursePlanCache.set(key,{provider,plan:b.speedPlan});while(coursePlanCache.size>16)coursePlanCache.delete(coursePlanCache.keys().next().value);}
                            b.speedTest.terrainCourseCandidates=paths.length;b.speedTest.terrainCourseFeasible=plans.length;
                        }
                    }else{
                        // Fixed radial terrain probes cover the elevated course.
                        const points=[spawn,...Array.from({length:16},(_,i)=>Array.from({length:12},(_,j)=>move(spawn,Math.cos(i*Math.PI/8)*100*(j+1),Math.sin(i*Math.PI/8)*100*(j+1)))).flat()];
                        const heights=await courseProfile(points);
                        if(heights)b.speedPlan={cruise:Math.max(height,Math.max(...heights)+90),heading:benchmarkScript.heading,sampleCount:points.length};
                    }
                    benchmarkStage(b.speedPlan?'speed-climb':'no-safe-course');return;
                }
                const cacheKey=JSON.stringify([scenario,spawn.latitude,spawn.longitude,benchmarkScript.heading,config.propulsionProfile,config.batteryProfile,config.aerodynamics,config.acceleration,config.climbSpeed]);
                const saved=nativePlanCache.get(cacheKey);
                if(saved&&saved.provider===benchmarkTerrainIdentity())benchmarkNativeFocus(saved);
                let list=(await benchmarkNativeTargets({...position,height},{kind,orientation:vertical?'horizontal':'wall'},signal)??[]).filter(t=>t.kind===kind&&valid(t)&&Number.isFinite(t.height)&&t.normal&&[t.normal.x,t.normal.y,t.normal.z].every(Number.isFinite)).slice(0,48);
                // Reject low faces against actual terrain before spending the
                // corridor budget. Distribute viable faces by clearance instead
                // of repeatedly searching the same valley-floor retaining wall.
                if((kind==='structure'||kind==='building'&&!vertical)&&list.length){
                    const heights=await profile(list);
                    if(heights){
                        b.speedTest.initialCandidateCount=list.length;
                        const ranked=list.map((t,i)=>({t,clearance:t.height-heights[i],i}));
                        const above=ranked.filter(x=>x.clearance>=2);
                        b.speedTest.terrainRejectedCandidates=ranked.length-above.length;
                        if(above.length)list=above.sort((a,b)=>Math.min(25,b.clearance)-Math.min(25,a.clearance)||a.i-b.i).map(x=>x.t);
                        else list=[];
                    }
                }
                // For a vertical approach the selected face can lie underneath
                // another layer of the roof/deck. Promote only a known first
                // horizontal face on the same tile, then recompute the plan.
                // No change to impact acceptance or triangle equivalence.
                const firstSurface=t=>benchmarkNativeFirstSurface?.({...t,height:t.height+12},{...t,height:t.height-.5},t);
                const sameSurface=(a,z)=>!!a&&a.key===z.key&&a.kind===z.kind&&a.signature===z.signature;
                if(vertical&&benchmarkNativeFirstSurface){
                    const unique=new Map();b.speedTest.surfaceChecks=0;b.speedTest.surfacePromotions=0;b.speedTest.surfaceRejected=0;b.speedTest.surfacePartial=0;
                    for(const t of list){
                        signal?.throwIfAborted();b.speedTest.surfaceChecks++;
                        const report=firstSurface(t),hit=report?.contact;
                        if(report?.state==='partial')b.speedTest.surfacePartial++;
                        if(!hit||hit.key!==t.key||hit.kind!==t.kind){b.speedTest.surfaceRejected++;continue;}
                        let face=t;
                        if(!sameSurface(hit,t)){
                            // Derive orientation from the actual quantized ENU
                            // triangle, not just the centroid displacement.
                            let v;try{v=JSON.parse(hit.signature);}catch(_){}
                            if(!Array.isArray(v)||v.length!==3||!v.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite))){b.speedTest.surfaceRejected++;continue;}
                            const u=v[1].map((x,i)=>x-v[0][i]),w=v[2].map((x,i)=>x-v[0][i]),n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]];
                            if(Math.hypot(...n)<=0||Math.abs(n[2])/Math.hypot(...n)<.85){b.speedTest.surfaceRejected++;continue;}
                            face={...t,...hit,originalTriangle:t.triangle};
                            const confirmed=firstSurface(face);if(!sameSurface(confirmed?.contact,face)){b.speedTest.surfaceRejected++;continue;}
                            b.speedTest.surfacePromotions++;
                        }
                        unique.set(`${face.key}:${face.signature}`,face);
                    }
                    list=[...unique.values()];
                }
                // Prefer the prior validated plan, but never invent a target
                // when its exact geometry identity is no longer available.
                if(saved&&saved.provider===benchmarkTerrainIdentity()&&benchmarkNativeContact(saved.target,saved.target,saved.target)?.verified&&(!vertical||!benchmarkNativeFirstSurface||sameSurface(firstSurface(saved.target)?.contact,saved.target))){
                    const i=list.findIndex(t=>t.key===saved.target.key&&t.triangle===saved.target.triangle&&t.side===saved.target.side&&t.signature===saved.target.signature);if(i>=0)list.splice(i,1);list.unshift(saved.target);list.length=Math.min(48,list.length);
                }
                b.speedTest.candidateCount=list.length;b.speedTest.rejected=0;b.speedTest.rejectionReasons={};
                const reject=reason=>{b.speedTest.rejected++;b.speedTest.rejectionReasons[reason]=(b.speedTest.rejectionReasons[reason]??0)+1;};
                const path=(a,z,spacing=5)=>{const length=distance(a,z),direction=bearing(a,z),n=Math.max(1,Math.ceil(length/spacing));return Array.from({length:n+1},(_,i)=>i===n?{latitude:z.latitude,longitude:z.longitude}:move(a,Math.cos(direction)*length*i/n,Math.sin(direction)*length*i/n));};
                const clear=nativeApproachClear;
                // Nominal physics acceleration limit, reduced for attitude,
                // drag and thrust settling. Actual speed remains the acceptance
                // criterion, not this estimated distance or the requested speed.
                const maxThrust=availableThrust().maximum,nominalHorizontal=Math.min(config.acceleration,g,Math.sqrt(Math.max(0,maxThrust**2-g**2)));
                const estimatedAcceleration=Math.max(1,nominalHorizontal*.65),minimumRunway=Math.ceil(49**2/(2*estimatedAcceleration)+50);
                const runways=vertical?[12]:fast?[minimumRunway,Math.ceil(minimumRunway*1.25),Math.ceil(minimumRunway*1.5)].filter(v=>v<=600):[12,20];
                b.speedTest.runwayEstimate={maxThrustMs2:maxThrust,accelerationMs2:estimatedAcceleration,minimumRunwayMeters:minimumRunway,runways};
                // Bound expensive provider work, interleave candidate faces
                // before trying longer/oblique alternatives. Distinct outcomes
                // for missing geometry, unsafe terrain and search exhaustion.
                const variants=[];
                for(const runway of runways)for(const offset of vertical?[0]:[0,Math.PI/6,-Math.PI/6,Math.PI/3,-Math.PI/3])for(const t of list){
                    const lon=t.longitude*rad,lat=t.latitude*rad,n=t.normal;
                    const east=-Math.sin(lon)*n.x+Math.cos(lon)*n.y,north=-Math.sin(lat)*Math.cos(lon)*n.x-Math.sin(lat)*Math.sin(lon)*n.y+Math.cos(lat)*n.z;
                    if(!vertical&&Math.hypot(north,east)<.5)continue;
                    const face=Math.atan2(east,north);
                    const sides=vertical?[{latitude:t.latitude,longitude:t.longitude,height:t.height+runway}]:[face+offset,face+Math.PI+offset].map(h=>({...move(t,Math.cos(h)*runway,Math.sin(h)*runway),height:t.height})).sort((a,z)=>distance(spawn,a)-distance(spawn,z)||a.latitude-z.latitude||a.longitude-z.longitude);
                    for(const standOff of sides)variants.push({t,standOff,runway,offset,order:list.indexOf(t)+3*(runways.indexOf(runway)*5+[0,Math.PI/6,-Math.PI/6,Math.PI/3,-Math.PI/3].indexOf(offset))});
                }
                variants.sort((a,b)=>kind==='structure'?(Math.abs(a.offset)-Math.abs(b.offset)||runways.indexOf(a.runway)-runways.indexOf(b.runway)||list.indexOf(a.t)-list.indexOf(b.t)):a.order-b.order);
                // Try cached exact approach first, even if its ranking changed.
                if(saved&&list[0]===saved.target)variants.unshift({t:saved.target,standOff:saved.standOff,runway:saved.runway,offset:saved.offset});
                const limit=96, planningStart=performance.now();
                let finalists=variants.slice(0,limit);
                if((kind==='structure'||kind==='building'&&fast&&!vertical)&&variants.length){
                    // Up to 192 batched endpoint/midpoint screens, interleaved
                    // across face, approach side and runway. Invalid endpoints
                    // no longer consume the 96 detailed five-metre corridors.
                    const early=variants.slice(0,192),probes=early.flatMap(v=>{
                        const direction=bearing(v.standOff,v.t),length=distance(v.standOff,v.t);
                        return [v.t,v.standOff,...[.25,.5,.75].map(f=>move(v.standOff,Math.cos(direction)*length*f,Math.sin(direction)*length*f))];
                    });
                    const unique=new Map(),index=probes.map(p=>{const key=`${p.latitude.toFixed(9)},${p.longitude.toFixed(9)}`;if(!unique.has(key))unique.set(key,{point:p,index:unique.size});return unique.get(key).index;});
                    const heights=await profile([...unique.values()].map(v=>v.point));
                    b.speedTest.coarseApproachCandidates=early.length;b.speedTest.coarseApproachSamples=unique.size;
                    if(heights){const viable=early.filter((v,i)=>{
                        const clear=v.t.height>=Math.max(...index.slice(i*5,i*5+5).map(j=>heights[j]))+2;
                        if(!clear)reject('terrain-coarse-clearance');return clear;
                    });finalists=viable.slice(0,limit);b.speedTest.coarseApproachAccepted=viable.length;}
                }
                b.speedTest.variantCount=variants.length;b.speedTest.attempted=0;
                for(const {t,standOff,runway,offset} of finalists){
                    signal?.throwIfAborted();if(performance.now()-planningStart>45000){b.speedTest.searchLimited=true;break;}b.speedTest.attempted++;
                    const p1=path(spawn,standOff),p2=path(standOff,t),heights=await profile([...p1,...p2]);
                    if(!heights){reject('terrain-unavailable');continue;}
                    if(t.height<Math.max(...heights.slice(p1.length))+2||standOff.height<heights[p1.length-1]+2){reject('terrain-clearance');continue;}
                    // A long transfer to a slow facade test crosses areas whose
                    // obstacle meshes may stream in after planning. Use the same
                    // terrain margin as the high course, then recheck every leg.
                    const transitMargin=kind==='building'&&!vertical&&!fast&&distance(spawn,standOff)>=120?90:25;
                    const cruise=Math.max(height,t.height+25,standOff.height+8,Math.max(...heights)+transitMargin),direction=vertical?benchmarkScript.heading:bearing(standOff,t);
                    const approachEnd=vertical?{...t,height:t.height+1.5}:{...move(t,-Math.cos(direction)*1.5,-Math.sin(direction)*1.5),height:t.height};
                    const partialBefore=b.speedTest.corridorPartialChecks??0;
                    if(!clear({...spawn,height},{...spawn,height:cruise})||!clear({...spawn,height:cruise},{...standOff,height:cruise})||!clear({...standOff,height:cruise},standOff)||!clear(standOff,approachEnd)){reject('known-geometry');continue;}
                    if(benchmarkRayBlocked&&b.speedTest.corridorPartialChecks>partialBefore){
                        // Screen the descent and approach, never the intended
                        // contact itself. Limit synchronous picks during setup.
                        const veto=(a,z)=>{
                            if((b.speedTest.planningRays??0)>=16)return false;
                            b.speedTest.planningRays=(b.speedTest.planningRays??0)+1;
                            return benchmarkRayBlocked(a,z);
                        };
                        if(veto({...standOff,height:cruise},standOff)||veto(standOff,approachEnd)){
                            reject('rendered-obstruction');continue;
                        }
                    }
                    if(fast&&!vertical&&benchmarkNativeCorridorReport&&!nativeLaunchClear(standOff,direction)){reject('launch-envelope');continue;}
                    // Provider/LOD may have changed during async terrain sampling.
                    if(!benchmarkNativeContact(t,t,t)?.verified){reject('target-not-resident');continue;}
                    if(vertical&&benchmarkNativeFirstSurface&&!sameSurface(firstSurface(t)?.contact,t)){reject('target-not-first-surface');continue;}
                    b.target=t;b.approachPlan={cruise,transitMargin,standOff,runway,direction,offset,vertical,sampleCount:heights.length,maximumTerrain:Math.max(...heights),knownPhysicalCorridorChecked:true,terrainSampleSpacingMeters:5};break;
                }
                if(!b.approachPlan){benchmarkNativeFocus(null);if(variants.length>limit)b.speedTest.searchLimited=true;}
                if(fast&&!runways.length)b.speedTest.rejectionReasons['runway-exceeds-limit']=1;
                if(b.approachPlan){const p=b.approachPlan,corridor=[{...spawn,height},{...spawn,height:p.cruise},{...p.standOff,height:p.cruise}];benchmarkNativeFocus({target:b.target,standOff:p.standOff,corridor});nativePlanCache.set(cacheKey,{provider:benchmarkTerrainIdentity(),target:b.target,standOff:p.standOff,corridor,runway:p.runway,offset:p.offset});while(nativePlanCache.size>16)nativePlanCache.delete(nativePlanCache.keys().next().value);}
                benchmarkStage(b.approachPlan?'native-climb':!list.length?(b.speedTest.initialCandidateCount?'no-safe-approach':'no-target'):!runways.length?'no-feasible-runway':b.speedTest.searchLimited?'no-search-budget':'no-safe-approach');return;
            }
            if(scenario==='model-approach'&&target){
                const paths=targets.filter(t=>valid(t)&&Number.isFinite(t.height)&&distance(spawn,t)>=8&&distance(spawn,t)<=180).map(t=>{
                    const gap=distance(spawn,t),direction=bearing(spawn,t),count=Math.ceil(gap/2);
                    const points=Array.from({length:count+1},(_,i)=>i===count?{latitude:t.latitude,longitude:t.longitude}:move(spawn,Math.cos(direction)*gap*i/count,Math.sin(direction)*gap*i/count));
                    return {target:t,gap,points};
                });
                const terrain=await profile(paths.flatMap(p=>p.points));let offset=0;
                const sweptClear=(from,to,allowed=null)=>{
                    if(!benchmarkCorridorBlocked)return true;
                    const gap=distance(from,to),direction=gap>0?bearing(from,to):0,count=Math.max(1,Math.ceil(Math.hypot(gap,to.height-from.height)/5));
                    let previous=from;
                    for(let i=1;i<=count;i++){
                        const f=i/count,next=i===count?to:{...move(from,Math.cos(direction)*gap*f,Math.sin(direction)*gap*f),height:from.height+(to.height-from.height)*f};
                        if(benchmarkCorridorBlocked(previous,next,allowed))return false;
                        previous=next;
                    }
                    return true;
                };
                if(terrain)for(const path of paths){
                    const {target:t,gap,points}=path,heights=terrain.slice(offset,offset+points.length);offset+=points.length;
                    const clearance=8,standOff=Math.min(8,gap*.4),index=Math.max(0,Math.floor((gap-standOff)/gap*(points.length-1)));
                    if(t.height<Math.max(...heights.slice(index))+2)continue;
                    const cruise=Math.max(height,t.height+clearance,Math.max(...heights)+clearance);
                    const estimatedSeconds=(cruise-height)/config.climbSpeed+gap/Math.min(config.maxSpeed,8)+(cruise-t.height)/config.climbSpeed;
                    if(estimatedSeconds>=benchmarkScript.steps/config.physicsStepHz-5)continue;
                    const start={...spawn,height},high={...spawn,height:cruise},standHigh={...points[index],height:cruise},standLow={...points[index],height:t.height};
                    if(!sweptClear(start,high)||!sweptClear(high,standHigh)||!sweptClear(standHigh,standLow)||!sweptClear(standLow,t,t))continue;
                    benchmarkV2.target=t;
                    benchmarkV2.approachPlan={cruise,standOff:points[index],sampleCount:points.length,maximumTerrain:Math.max(...heights),estimatedSeconds,
                        knownPhysicalCorridorChecked:!!benchmarkCorridorBlocked,terrainSampleSpacingMeters:2};
                    break;
                }
            }
            if(['ridge-passage','rf-continuous'].includes(scenario)&&benchmarkScript.rfDistance){
                // Preflight only: every candidate is terrain sampled. Never use
                // an ellipsoid/default height as a substitute for missing data.
                const dist=benchmarkScript.rfDistance,antenna=benchmarkScript.antennaHeight,continuous=scenario==='rf-continuous';
                const diagnostics={attempted:0,accepted:0,terrainBatches:0,cacheHits:0,rejections:{},budgetExhausted:false,coarseAttempted:0,coarseBatches:0,coarseRanked:0,cacheReused:false};
                benchmarkV2.rfPlanning=diagnostics;
                const reject=reason=>{diagnostics.rejections[reason]=(diagnostics.rejections[reason]??0)+1;};
                if([100,500,1000,3000,5000,10000,20000,50000].includes(dist)&&Number.isFinite(antenna)&&antenna>=0){
                    const anchor={...spawn},cache=new Map(),started=Date.now();
                    const provider=benchmarkTerrainIdentity();
                    if(provider!==rfPlanProvider){clearBenchmarkPlans();rfPlanProvider=provider;}
                    const key=JSON.stringify([4,anchor,homeHeight,benchmarkScript.heading,dist,antenna,continuous,benchmarkScript.rfFailsafe,benchmarkScript.rfRescue,benchmarkScript.rfProfiles,benchmarkScript.signalGeometry,benchmarkScript.steps,config.physicsStepHz,config.climbSpeed,config.maxSpeed,config.failsafe]);
                    const portableConfiguration=JSON.stringify([4,anchor,benchmarkScript.heading,dist,antenna,continuous,benchmarkScript.rfFailsafe,benchmarkScript.rfRescue,benchmarkScript.rfProfiles,benchmarkScript.signalGeometry,benchmarkScript.steps,config.physicsStepHz,config.climbSpeed,config.maxSpeed,config.failsafe]);
                    const imported=portableHints.find(h=>h.configuration===portableConfiguration);
                    const matchesPortable=p=>!!imported&&p.transition===imported.transition&&['pilot','point','clearPoint'].every(k=>distance(p[k],imported[k])<.2);
                    const savedPlan=provider!=null?rfPlanCache.get(key):null;
                    diagnostics.portableHintMatched=!!imported;
                    // Bounded planner sampling, independent of live RF accuracy.
                    // At the production 50 km ceiling leave a small margin for
                    // floating point and position hold drift; report the real distance.
                    const plannedRange=dist===50000?dist-4:dist;
                    const count=Math.ceil(plannedRange/Math.max(5,plannedRange/256)),spacing=plannedRange/count;
                    const planningBudget=benchmarkScript.rfFailsafe?65000:55000;
                    let deadline=started+planningBudget;
                    const withinBudget=()=>Date.now()<deadline;
                    async function cachedProfile(points){
                        const keys=points.map(p=>`${p.latitude.toFixed(9)},${p.longitude.toFixed(9)}`);
                        const missing=new Map();
                        for(let i=0;i<keys.length;i++){
                            if(cache.has(keys[i]))diagnostics.cacheHits++;
                            else missing.set(keys[i],points[i]);
                        }
                        const entries=[...missing.entries()];
                        for(let i=0;i<entries.length;i+=64){
                            signal?.throwIfAborted();
                            if(!withinBudget()){diagnostics.budgetExhausted=true;return null;}
                            const batch=entries.slice(i,i+64);diagnostics.terrainBatches++;
                            const request=new AbortController();
                            const cancel=()=>request.abort();
                            signal?.addEventListener('abort',cancel,{once:true});
                            let timer,abortListener;
                            let values;
                            try{
                                values=await Promise.race([
                                    profile(batch.map(e=>e[1]),request.signal,reject),
                                    new Promise(resolve=>{
                                        abortListener=()=>resolve(null);
                                        request.signal.addEventListener('abort',abortListener,{once:true});
                                        timer=setTimeout(()=>{
                                            reject('terrain-batch-timeout');request.abort();resolve(null);
                                        },Math.max(1,Math.min(7000,deadline-Date.now())));
                                    })
                                ]);
                            }catch(error){signal?.throwIfAborted();reject('terrain-batch-interrupted');return null;}
                            finally{clearTimeout(timer);if(abortListener)request.signal.removeEventListener('abort',abortListener);signal?.removeEventListener('abort',cancel);}
                            signal?.throwIfAborted();
                            if(!values)return null;
                            for(let j=0;j<batch.length;j++)cache.set(batch[j][0],values[j]);
                        }
                        return keys.map(k=>cache.get(k));
                    }
                    const settings=benchmarkScript.rfProfiles??rfEstimation.defaults;
                    rfEstimation.configuration(settings);
                    const needFailsafe=benchmarkScript.rfFailsafe===true;
                    const signalGeometry=benchmarkScript.signalGeometry??{};
                    const wavelength=299792458/((signalGeometry.frequencyMhz??5800)*1e6);
                    const fresnelFraction=signalGeometry.clearanceFraction??.6;
                    // Match the distance convention used by Dart routeDistance,
                    // not the simulator's WGS84 equatorial-radius approximation.
                    const routeRadius=6371008.8;
                    function destination(from,direction,meters){
                        const step=meters/routeRadius,lat=from.latitude*rad,lon=from.longitude*rad;
                        const nextLat=Math.asin(clamp(Math.sin(lat)*Math.cos(step)+Math.cos(lat)*Math.sin(step)*Math.cos(direction),-1,1));
                        const nextLon=lon+Math.atan2(Math.sin(direction)*Math.sin(step)*Math.cos(lat),Math.cos(step)-Math.sin(lat)*Math.sin(nextLat));
                        return {latitude:nextLat/rad,longitude:((nextLon/rad+540)%360)-180};
                    }
                    function rayBetween(from,to,n=count){
                        const direction=bearing(from,to);
                        return Array.from({length:n+1},(_,i)=>i===n?{...to}:destination(from,direction,plannedRange*i/n));
                    }
                    const clearDwell=dist>=5000?12:dist>=1000?8:5;
                    const dwell=Math.max(dist>=5000?12:dist>=1000?8:6,(config.failsafe.activationDelaySeconds??.6)+5);
                    const recoveryDwell=dist>=5000?18:dist>=1000?12:8;
                    const estimateLink=(heights,pilot,alt,from,to)=>{
                        let min=Infinity,fresnel=Infinity;
                        for(let k=1;k<count;k++){
                            const f=k/count,bulge=dist*dist*f*(1-f)/(2*R);
                            const c=pilot+(alt-pilot)*f-heights[k]-bulge;
                            min=Math.min(min,c);
                            fresnel=Math.min(fresnel,c-fresnelFraction*Math.sqrt(wavelength*dist*f*(1-f)));
                        }
                        const visibility=min<0?'obstructed':fresnel<0?'fresnelIntrusion':'clear';
                        const link=rfEstimation.assess({source:'sampledTerrain',confidence:'approximate',visibility,
                            minimumClearanceMeters:min,minimumFresnelMarginMeters:fresnel}, {...from,height:pilot},{...to,height:alt},settings).controlLink;
                        return {clearance:min,fresnelMargin:fresnel,quality:typeof link==='object'?link.quality:null,terrainLossDb:typeof link==='object'?link.estimatedTerrainLossDb:null};
                    };
                    function clearRequirement(heights,pilot){
                        let required=-Infinity;
                        for(let k=1;k<count;k++){
                            const f=k/count,bulge=dist*dist*f*(1-f)/(2*R);
                            const margin=fresnelFraction*Math.sqrt(wavelength*dist*f*(1-f))+2;
                            required=Math.max(required,pilot+(heights[k]+bulge+margin-pilot)/f);
                        }
                        return required;
                    }
                    // Prefer the existing location and cardinal directions.
                    // If vertical passage is not executable, test a nearby
                    // clear endpoint on the same station-distance circle.
                    const headings=[0,4,8,12,1,2,3,5,6,7,9,10,11,13,14,15];
                    const centers=[anchor,...[0,1,2,3].map(i=>destination(anchor,benchmarkScript.heading+i*Math.PI/2,Math.min(dist>=5000?2000:250,dist*.2)))];
                    let best=null,bestProbes=null;
                    const sentinels=(points,heights)=>[0,.25,.5,.75,1].map(f=>{const i=Math.round(f*(points.length-1));return {point:points[i],height:heights[i]};});
                    if(savedPlan){
                        const p=savedPlan.plan, probes=savedPlan.probes;
                        const values=await cachedProfile(probes.map(x=>x.point));
                        if(values&&values.every((v,i)=>Math.abs(v-probes[i].height)<=.01)&&benchmarkTerrainIdentity()===provider){
                            best=JSON.parse(JSON.stringify(p));bestProbes=probes;diagnostics.cacheReused=true;diagnostics.accepted=1;
                        }else {rfPlanCache.delete(key);reject('cached-terrain-changed');}
                    }
                    if(!best&&continuous){
                        for(const index of (imported?[imported.heading,...headings.filter(i=>i!==imported.heading)]:headings)){
                            if(!withinBudget())break;
                            const target=destination(anchor,benchmarkScript.heading+index*Math.PI/8,dist);
                            const n=Math.ceil(dist/25),points=rayBetween(anchor,target,n);
                            diagnostics.attempted++;
                            const heights=await cachedProfile(points);if(!heights)continue;
                            // Construct a conservative altitude envelope with lookahead and
                            // bounded gradients; no physical-state teleportation.
                            const speed=Math.min(config.maxSpeed,15),step=dist/n;
                            const slope=Math.max(.01,config.climbSpeed*.45/speed);
                            const altitudes=heights.map((h,i)=>Math.max(h,heights[Math.max(0,i-1)],heights[Math.min(n,i+1)])+35);
                            for(let i=n-1;i>=0;i--)altitudes[i]=Math.max(altitudes[i],altitudes[i+1]-step*slope);
                            for(let i=1;i<=n;i++)altitudes[i]=Math.max(altitudes[i],altitudes[i-1]-step*slope);
                            if(altitudes.some((h,i)=>h-heights[i]>1000)){reject('terrain-following-envelope-limit');continue;}
                            const plannedSeconds=Math.max(benchmarkScript.steps/config.physicsStepHz,Math.ceil((dist/speed+20)*1.5));
                            if(plannedSeconds>1800){reject('duration-limit');continue;}
                            const startPoint=destination(anchor,benchmarkScript.heading+index*Math.PI/8,Math.min(20,dist*.1));
                            const startGround=await cachedProfile([startPoint]);if(!startGround)continue;
                            const startHeight=Math.max(startGround[0]+35,altitudes[0],altitudes[1]);
                            best={pilot:anchor,point:target,clearPoint:startPoint,rangeMeters:dist,pilotGround:heights[0],aircraftGround:heights.at(-1),clearGround:startGround[0],clearHeight:startHeight,blockedHeight:altitudes[n],antennaHeight:antenna,plannedSeconds,transition:'continuous',speed,planningVersion:4,sampleSpacingMeters:step,altitudeEnvelope:altitudes,portableCandidate:{center:0,heading:index}};
                            bestProbes=[...sentinels(points,heights),{point:startPoint,height:startGround[0]}];diagnostics.accepted++;break;
                        }
                    }
                    // Coarse terrain ranks candidates; final acceptance still
                    // requires the original full-resolution profile.
                    let candidates=centers.flatMap(center=>headings.map(index=>({center,index,station:destination(center,benchmarkScript.heading+index*Math.PI/8,plannedRange)})));
                    if(!best&&!continuous&&dist>=5000&&!imported){
                        deadline=started+15000;
                        const ranked=[], coarseN=8;
                        for(let i=0;i<candidates.length&&withinBudget();i+=7){
                            const group=candidates.slice(i,i+7),before=diagnostics.terrainBatches;
                            const values=await cachedProfile(group.flatMap(c=>rayBetween(c.station,c.center,coarseN)));
                            diagnostics.coarseBatches+=diagnostics.terrainBatches-before;diagnostics.coarseAttempted+=group.length;
                            if(!values)continue;
                            for(let j=0;j<group.length;j++){
                                const h=values.slice(j*(coarseN+1),(j+1)*(coarseN+1)),pilot=h[0]+antenna,ground=h.at(-1);
                                let required=-Infinity;
                                for(let k=1;k<coarseN;k++){const f=k/coarseN;required=Math.max(required,pilot+(h[k]+dist*dist*f*(1-f)/(2*R)+fresnelFraction*Math.sqrt(wavelength*dist*f*(1-f))+2-pilot)/f);}
                                const rise=required-ground;
                                ranked.push({...group[j],score:Math.abs(rise-65)+Math.max(0,rise-350)*2});
                            }
                        }
                        diagnostics.coarseRanked=ranked.length;
                        ranked.sort((a,b)=>a.score-b.score);
                        const rankedKeys=new Set(ranked.map(c=>`${c.center.latitude},${c.center.longitude},${c.index}`));
                        candidates=[...ranked,...candidates.filter(c=>!rankedKeys.has(`${c.center.latitude},${c.center.longitude},${c.index}`))];
                        deadline=started+planningBudget;diagnostics.budgetExhausted=false;
                    }
                    if(imported&&!continuous){const match=candidates.find(c=>centers.indexOf(c.center)===imported.center&&c.index===imported.heading);if(match)candidates=[match,...candidates.filter(c=>c!==match)];}
                    if(!best&&!continuous)for(const {center,index,station} of candidates){
                            if(!withinBudget()){diagnostics.budgetExhausted=true;break;}
                            const ray=rayBetween(station,center);
                            diagnostics.attempted++;
                            // Refine the existing full-resolution grid in a nested
                            // order. Cached points are reused by the final query.
                            if(dist>=5000){const scout=ray.filter((_,i)=>i===count||i%16===0);const rough=await cachedProfile(scout);if(!rough)continue;
                                const pilot=rough[0]+antenna,ground=rough.at(-1);
                                let lower=-Infinity;
                                for(let j=1;j<rough.length-1;j++){const f=j*16/count;lower=Math.max(lower,pilot+(rough[j]+dist*dist*f*(1-f)/(2*R)-pilot)/f);}
                                // An extreme lower bound cannot be made feasible by
                                // the small nearby arc; do not spend a full profile.
                                if(lower-ground>1800){reject('coarse-extreme-altitude');continue;}}
                            const heights=await cachedProfile(ray);if(!heights)continue;
                            const stationGround=heights[0],aircraftGround=heights.at(-1),pilot=stationGround+antenna;
                            let blocked=aircraftGround+12,closed=estimateLink(heights,pilot,blocked,station,center);
                            if(needFailsafe&&(closed.quality===null||closed.quality>config.failsafe.lossThreshold)){
                                blocked=aircraftGround+8;
                                closed=estimateLink(heights,pilot,blocked,station,center);
                            }
                            if(closed.clearance>=-1){reject('insufficient-occlusion');continue;}
                            if(needFailsafe&&(closed.quality===null||closed.quality>config.failsafe.lossThreshold)){
                                reject('rf-loss-threshold-not-qualified');continue;
                            }
                            function candidateFor(clearPoint,clearGround,clearProfile,clear,transitDistance=0){
                                const altitudeLimit=dist>=5000?1000:350;
                                if(clear-clearGround>altitudeLimit||clear-aircraftGround>altitudeLimit){reject('clear-altitude-limit');return null;}
                                const open=estimateLink(clearProfile,pilot,clear,station,clearPoint);
                                if(open.clearance<=0||open.fresnelMargin<=0){reject('insufficient-sampled-clearance');return null;}
                                if(needFailsafe&&(open.quality===null||open.quality<config.failsafe.recoveryThreshold)){
                                    reject('rf-recovery-threshold-not-qualified');return null;
                                }
                                const traversals=needFailsafe?1:2;
                                const estimate=traversals*(clear-blocked)/config.climbSpeed+traversals*transitDistance/Math.min(config.maxSpeed,8)+clearDwell+dwell+(needFailsafe?0:recoveryDwell)+4+(benchmarkScript.rfRescue?15:0);
                                const plannedSeconds=Math.max(benchmarkScript.steps/config.physicsStepHz,Math.ceil(estimate*1.25));
                                if(plannedSeconds>150){reject('duration-limit');return null;}
                                diagnostics.accepted++;
                                return {point:{...center},clearPoint:{...clearPoint},pilot:station,clearHeight:clear,blockedHeight:blocked,rangeMeters:dist,
                                    estimatedSeconds:estimate,plannedSeconds,clearDwellSeconds:clearDwell,blockedDwellSeconds:dwell,recoveryDwellSeconds:recoveryDwell,antennaHeight:antenna,
                                    sampledOcclusionMeters:-closed.clearance,sampleSpacingMeters:spacing,profile:heights,plannedRangeMeters:plannedRange,remoteStation:true,
                                    pilotGround:stationGround,aircraftGround,clearGround,clearPrediction:open,blockedPrediction:closed,
                                    planningVersion:4,portableCandidate:{center:centers.indexOf(center),heading:index},transition:transitDistance>1?'horizontal-vertical':'vertical',transitDistanceMeters:transitDistance,
                                    spawnOffsetMeters:distance(anchor,clearPoint)};
                            }
                            const clear=Math.max(aircraftGround+35,blocked+10,clearRequirement(heights,pilot)+8);
                            let candidate=candidateFor(center,aircraftGround,heights,clear),probes=sentinels(ray,heights);
                            // Adjacent points on a station-centred arc retain
                            // the requested range. The direct chord is terrain
                            // sampled separately before accepting a transition.
                            if(!candidate&&dist>=500&&withinBudget()){
                                const stationBearing=bearing(station,center),angle=Math.min(.055,80/dist);
                                for(const sign of [-1,1]){
                                    if(!withinBudget())break;
                                    const alternate=destination(station,stationBearing+sign*angle,plannedRange);
                                    const openProfile=await cachedProfile(rayBetween(station,alternate));if(!openProfile)continue;
                                    const gap=distance(alternate,center),steps=Math.max(1,Math.ceil(gap/5));
                                    const pathDirection=bearing(alternate,center);
                                    const path=Array.from({length:steps+1},(_,i)=>i===steps?center:destination(alternate,pathDirection,gap*i/steps*routeRadius/R));
                                    const transit=await cachedProfile(path);if(!transit)continue;
                                    const clearAlt=Math.max(openProfile.at(-1)+35,blocked+10,Math.max(...transit)+12,clearRequirement(openProfile,pilot)+8);
                                    candidate=candidateFor(alternate,openProfile.at(-1),openProfile,clearAlt,gap);
                                    if(candidate){probes=[...probes,...sentinels(rayBetween(station,alternate),openProfile),...sentinels(path,transit)];break;}
                                }
                            }
                            if(candidate&&(!best||candidate.estimatedSeconds<best.estimatedSeconds)){best=candidate;bestProbes=probes;}
                            if(best&&(matchesPortable(best)||dist>=5000||index===15||(best.estimatedSeconds<=benchmarkScript.steps/config.physicsStepHz-3&&index===12)))break;
                    }
                    if(best&&bestProbes&&provider!=null&&benchmarkTerrainIdentity()===provider){
                        rfPlanCache.set(key,{plan:JSON.parse(JSON.stringify(best)),probes:bestProbes});
                        while(rfPlanCache.size>32)rfPlanCache.delete(rfPlanCache.keys().next().value);
                    }
                    if(provider!=null&&benchmarkTerrainIdentity()!==provider){best=null;reject('terrain-source-changed');}
                    benchmarkV2.geographicRfPlan=best;
                    if(best?.portableCandidate){
                        const coordinate=p=>({latitude:p.latitude,longitude:p.longitude});
                        benchmarkV2.portableRfHint={schema:1,source:'standard-swiss-terrain',configuration:portableConfiguration,...best.portableCandidate,transition:best.transition,point:coordinate(best.point),clearPoint:coordinate(best.clearPoint),pilot:coordinate(best.pilot)};
                        diagnostics.portablePlanReproduced=imported?matchesPortable(best):null;
                    }
                    if(best){
                        // Air-start at the verified clear endpoint. This avoids
                        // triggering a real failsafe during the initial climb.
                        position={...best.clearPoint};height=best.clearHeight;ground=best.clearGround;
                        spawn=benchmarkScript.rfRescue||continuous?{...best.pilot}:{...best.clearPoint};
                        homeHeight=benchmarkScript.rfRescue||continuous?best.pilotGround:best.clearGround;
                        benchmarkScript.steps=Math.ceil(best.plannedSeconds*config.physicsStepHz);
                        benchmarkV2.initial={...benchmarkV2.initial,position:{...position},height,ground};
                        benchmarkV2.peakAgl=height-ground;
                    }
                }else reject('invalid-distance-or-antenna');
            }else if(scenario==='ridge-passage'){
                // Search a bounded radial terrain profile about the actual benchmark
                // spawn station. Geometry preflight is only a candidate, never RF evidence.
                const speed=Math.min(config.maxSpeed,12),climb=config.climbSpeed,seconds=benchmarkScript.steps/config.physicsStepHz;
                const range=Math.min(300,Math.floor(speed*seconds*.55/10)*10),count=Math.floor(range/10);
                const antenna=benchmarkScript.antennaHeight;
                if(count>=5&&Number.isFinite(antenna)&&antenna>=0){
                    const rays=Array.from({length:8},(_,i)=>{const direction=benchmarkScript.heading+i*Math.PI/4;
                        return Array.from({length:count},(_,j)=>move(spawn,Math.cos(direction)*(j+1)*10,Math.sin(direction)*(j+1)*10));});
                    const terrain=await profile(rays.flat());
                    let best=null;
                    if(terrain)for(let i=0;i<rays.length;i++){
                        const heights=terrain.slice(i*count,(i+1)*count),pilot=homeHeight+antenna;
                        for(let j=4;j<count;j++){
                            const end=heights[j]+12,dist=(j+1)*10;
                            let required=-Infinity;
                            for(let k=0;k<j;k++){
                                const f=(k+1)/(j+1),bulge=dist*dist*f*(1-f)/(2*R);
                                required=Math.max(required,pilot+(heights[k]+bulge-pilot)/f);
                            }
                            const clear=Math.max(height,Math.max(...heights.slice(0,j+1))+12,required+10),blocked=end;
                            if(required-blocked<5||clear-homeHeight>350)continue;
                            const estimate=(clear-height)/climb+dist/speed+(clear-blocked)*2/climb+10;
                            if(estimate>=seconds-3)continue;
                            if(!best||estimate<best.estimatedSeconds)best={point:rays[i][j],clearHeight:clear,blockedHeight:blocked,rangeMeters:dist,
                                estimatedSeconds:estimate,antennaHeight:antenna,sampledOcclusionMeters:required-blocked,sampleSpacingMeters:10,profile:heights.slice(0,j+1)};
                        }
                    }
                    benchmarkV2.geographicRfPlan=best;
                }
            }
            benchmarkStage(scenario==='maneuvers'?'climb':scenario==='model-approach'?(benchmarkV2.approachPlan?'target-climb':target?'no-safe-approach':'no-target'):scenario==='rf-continuous'?(benchmarkV2.geographicRfPlan?'rf-transit':'no-rf-corridor'):scenario==='ridge-passage'?(benchmarkV2.geographicRfPlan?'rf-climb':'no-rf-corridor'):scenario==='rf-regression'?'rf-hold':scenario);
        }
        function guidanceAt(target,targetHeight,speed=8){
            const gap=distance(position,target),direction=gap>.05?bearing(position,target):heading;
            const h=Math.min(config.maxSpeed,speed,gap*.65);
            benchmarkGuidance={north:Math.cos(direction)*h,east:Math.sin(direction)*h,
                up:clamp((targetHeight-height)*.85,-config.climbSpeed,config.climbSpeed),heading:gap>1?direction:heading};
        }
        function benchmarkInputsV2(t,dt){
            const b=benchmarkV2;benchmarkGuidance=null;
            const agl=Number.isFinite(ground)?height-ground:null;
            if(agl!==null){b.minimumAgl=b.minimumAgl===null?agl:Math.min(b.minimumAgl,agl);b.peakAgl=Math.max(b.peakAgl,agl);}
            const set=(throttle=0,yaw=0,pitch=0,roll=0)=>{Object.assign(input,{throttle,yaw,pitch,roll});forward=right=vertical=0;};
            set();
            if(benchmarkScript.scenario==='terrain-drop')return;
            if(speedBenchmark()){
                const stats=b.speedTest,elapsed=(benchmarkSteps-b.stageStep)/config.physicsStepHz;
                const finish=reason=>{b.terminalStep=benchmarkSteps;b.terminalReason=reason;event('speed-test-ended',{reason});};
                const horizontal=Math.hypot(velocity.north,velocity.east),course=Math.atan2(velocity.east,velocity.north);
                stats.peakHorizontalMs=Math.max(stats.peakHorizontalMs,horizontal);
                const o=linkAssessment?.observation,validRf=o?.quality==='valid'&&!o.manual&&Number.isFinite(o.ageMs)&&o.ageMs>=0&&o.ageMs<5000;
                if(validRf){stats.rfValidSteps++;stats.rfInvalidStreak=0;}
                else{stats.rfInvalidSteps++;stats.rfInvalidStreak++;stats.rfMaxInvalidSteps=Math.max(stats.rfMaxInvalidSteps,stats.rfInvalidStreak);}
                const stageStats=stats.rfStages[b.stage]??={validSteps:0,invalidSteps:0,publications:0};stageStats[validRf?'validSteps':'invalidSteps']++;
                if(b.stage.startsWith('no-')){finish(b.stage);return;}
                if(courseBenchmark()){
                    const plan=b.speedPlan;
                    if(b.stage==='speed-climb'){
                        guidanceAt(spawn,plan.cruise,10);
                        if(height>=plan.cruise-2&&Math.abs(velocity.up)<2&&horizontal<3)benchmarkStage('speed-straight');return;
                    }
                    if(agl===null||agl<30){finish('insufficient-terrain-clearance');return;}
                    if(plan.terrainFollowing){stats.minimumCourseAglM=Math.min(stats.minimumCourseAglM??Infinity,agl);stats.maximumCourseAglM=Math.max(stats.maximumCourseAglM??0,agl);if(agl>180){finish('terrain-course-altitude-limit');return;}}
                    const phases=[['speed-straight',10,0],['speed-curve',6,Math.PI/2],['speed-east',6,Math.PI/2],['speed-reverse',10,-Math.PI/2],['speed-west',5,-Math.PI/2],['speed-brake',8,-Math.PI/2]];
                    const index=phases.findIndex(p=>p[0]===b.stage),phase=phases[index];
                    if(!phase){finish('invalid-speed-stage');return;}
                    if(elapsed>=phase[1]){b.completed.push(b.stage);if(index===phases.length-1){finish('speed-course-completed');return;}benchmarkStage(phases[index+1][0]);return;}
                    const direction=plan.heading+(b.stage==='speed-curve'?phase[2]*clamp(elapsed/(plan.terrainFollowing?4:phase[1]),0,1):phase[2]),speed=b.stage==='speed-brake'?0:stats.requestedSpeedMs;
                    let desiredHeight=plan.cruise;
                    if(plan.terrainFollowing&&(!Number.isFinite(b.terrainDesiredHeight)||benchmarkSteps%Math.max(1,Math.floor(config.physicsStepHz/4))===0)){
                        const look=move(position,Math.cos(direction)*Math.max(100,horizontal*4),Math.sin(direction)*Math.max(100,horizontal*4));
                        // Only the pre-sampled terrain and current rendered floor
                        // are used here; no asynchronous provider queries in physics.
                        const local=plan.probes.filter(p=>distance(p,look)<=150||distance(p,position)<=100);
                        b.terrainDesiredHeight=Math.max(ground+55,...local.map(p=>p.height+55));
                    }
                    if(plan.terrainFollowing){desiredHeight=Math.max(ground+55,b.terrainDesiredHeight??plan.cruise);if(desiredHeight-ground>180){finish('terrain-course-envelope-unreachable');return;}}
                    benchmarkGuidance={north:Math.cos(direction)*speed,east:Math.sin(direction)*speed,up:clamp((desiredHeight-height)*.85,-config.climbSpeed,config.climbSpeed),heading:direction};
                    if(horizontal>=15){if(b.stage==='speed-curve'||b.stage==='speed-east'){stats.curveStartCourse??=course;stats.curveCombinedRadians=Math.max(stats.curveCombinedRadians??0,Math.abs(Math.atan2(Math.sin(course-stats.curveStartCourse),Math.cos(course-stats.curveStartCourse))));}const entry=stats.turns.find(x=>x.stage===b.stage);if(!entry)stats.turns.push({stage:b.stage,startCourse:course,maxChangeRadians:0,peakSpeedMs:horizontal});else{entry.maxChangeRadians=Math.max(entry.maxChangeRadians,Math.abs(Math.atan2(Math.sin(course-entry.startCourse),Math.cos(course-entry.startCourse))));entry.peakSpeedMs=Math.max(entry.peakSpeedMs,horizontal);}}
                    return;
                }
                const plan=b.approachPlan;let target=b.target;
                if(agl===null){finish('terrain-unavailable');return;}
                if(b.stage==='native-climb'){
                    guidanceAt(spawn,plan.cruise,8);if(height>=plan.cruise-1.5&&Math.abs(velocity.up)<2&&horizontal<2){if(!nativeApproachClear({...position,height},{...plan.standOff,height:plan.cruise})){finish('transit-geometry-blocked');return;}benchmarkStage('native-transit');}
                }else if(b.stage==='native-transit'){
                    guidanceAt(plan.standOff,Math.max(plan.cruise,ground+8),20);
                    // Enter a building descent only after braking over the checked
                    // column. A two-metre overshoot can reach a neighbouring roof.
                    const precise=target.kind==='building'&&!plan.vertical;
                    const gap=distance(position,plan.standOff);
                    if(gap<(precise ? .4 : 2)&&horizontal<(precise ? .35 : 2)){
                        b.speedTest.descentOffsetMeters=gap;
                        b.speedTest.descentHorizontalMs=horizontal;
                        if(!nativeApproachClear({...position,height},plan.standOff)){finish('descent-geometry-blocked');return;}
                        benchmarkStage('native-descend');
                    }
                }else if(b.stage==='native-descend'){
                    guidanceAt(plan.standOff,plan.standOff.height,4);if(Math.abs(height-plan.standOff.height)<.3&&Math.abs(velocity.up)<.8&&distance(position,plan.standOff)<1&&horizontal<1){b.nativeValidationStart=benchmarkSteps;benchmarkStage('native-revalidate');}
                }else if(b.stage==='native-revalidate'){
                    guidanceAt(plan.standOff,plan.standOff.height,2);
                    if(!plan.vertical&&fastContactBenchmark()){
                        benchmarkGuidance.heading=plan.direction;
                        const yawError=Math.abs(Math.atan2(Math.sin(heading-plan.direction),Math.cos(heading-plan.direction)));
                        if(distance(position,plan.standOff)>.45||Math.abs(height-plan.standOff.height)>.2||horizontal>.35||Math.abs(velocity.up)>.35||yawError>8*rad){
                            if(elapsed>=8)finish('launch-alignment-timeout');return;
                        }
                    }
                    if((benchmarkSteps-b.nativeValidationStart)%Math.max(1,Math.floor(config.physicsStepHz/4))!==0)return;
                    if(!benchmarkNativeContact(target,target,target)?.verified){
                        const refreshed=target.kind==='bridge'?benchmarkRevalidateBridgeTarget(target):null;
                        if(!refreshed||!benchmarkNativeContact(refreshed,refreshed,refreshed)?.verified){
                            if(elapsed>=3)finish('target-not-resident-before-approach');return;
                        }
                        stats.bridgeTargetRevalidations=(stats.bridgeTargetRevalidations??0)+1;
                        stats.bridgeOriginalSignature??=target.signature;
                        target=b.target=refreshed;
                    }
                    // A wall-clock budget stop is not a contact. Hold position and
                    // repeat on a later physics interval, never fly an untested runway.
                    const retryBudget=reason=>{
                        if(stats.corridorLastFailure!=='budget'){finish(reason+'-blocked');return;}
                        stats.finalCorridorBudgetRetries=(stats.finalCorridorBudgetRetries??0)+1;
                        if(stats.finalCorridorBudgetRetries>=8)finish(reason+'-budget');
                    };
                    if(!nativeApproachClear({...position,height},nativeApproachEnd(target,plan))){retryBudget('final-geometry');return;}
                    if(!plan.vertical&&fastContactBenchmark()&&benchmarkNativeCorridorReport&&!nativeLaunchClear({...position,height},plan.direction)){retryBudget('launch-envelope');return;}
                    if(plan.vertical&&benchmarkNativeFirstSurface){
                        const first=benchmarkNativeFirstSurface({...target,height:plan.standOff.height},{...target,height:target.height-.5},target),hit=first?.contact;
                        if(!hit||hit.key!==target.key||hit.kind!==target.kind||hit.signature!==target.signature){if(elapsed>=3)finish('target-not-first-surface-before-approach');return;}
                        stats.finalSurfaceState=first.state;
                    }
                    stats.finalTargetRevalidated=true;benchmarkStage('native-final');
                }else if(b.stage==='native-final'){
                    if(plan.vertical){if(height<target.height-1){finish('target-missed');return;}guidanceAt(target,target.height-2,2);benchmarkGuidance.up=-3;stats.peakApproachMs=Math.max(stats.peakApproachMs,Math.abs(velocity.up));return;}
                    const gap=distance(position,target),direction=bearing(position,target),along=gap*Math.cos(direction-plan.direction),cross=gap*Math.sin(direction-plan.direction);
                    if(along< -2||gap<.05){finish('target-missed');return;}
                    // Steer gently back to the planned line, but do not slow
                    // down near the face: actual collision code must stop us.
                    const steering=plan.direction+clamp(Math.atan2(cross,Math.max(4,along)),-.25,.25),speed=stats.requestedSpeedMs;
                    benchmarkGuidance={north:Math.cos(steering)*speed,east:Math.sin(steering)*speed,up:clamp((target.height-height)*1.5,-config.climbSpeed,config.climbSpeed),heading:steering};
                    stats.peakApproachMs=Math.max(stats.peakApproachMs,horizontal);
                }return;
            }

            if(benchmarkScript.scenario==='rf-continuous'){
                const plan=b.geographicRfPlan;
                if(!plan){guidanceAt(spawn,b.initial.height);return;}
                const envelope=plan.altitudeEnvelope;
                const fraction=clamp(distance(plan.pilot,position)*6371008.8/R/plan.rangeMeters,0,1);
                const index=fraction*((envelope?.length??1)-1);
                const ahead=Math.min((envelope?.length??1)-1,index+Math.max(1,plan.speed*2/(plan.sampleSpacingMeters??25)));
                const altitude=envelope?envelope[Math.floor(ahead)]+(envelope[Math.ceil(ahead)]-envelope[Math.floor(ahead)])*(ahead-Math.floor(ahead)):plan.clearHeight;
                const targetAltitude=Math.max(altitude,Number.isFinite(ground)?ground+20:altitude);
                const horizontalSpeed=Math.max(0,plan.speed*Math.max(.15,1-Math.max(0,targetAltitude-height-8)/35));
                guidanceAt(plan.point,targetAltitude,horizontalSpeed);
                if(distance(position,plan.point)<5&&Math.hypot(velocity.north,velocity.east)<2){
                    if(b.stage!=='rf-arrival')benchmarkStage('rf-arrival');
                    if((benchmarkSteps-b.stageStep)/config.physicsStepHz>=5){b.terminalStep=benchmarkSteps;b.terminalReason='rf-range-reached';}
                }else if(b.stage==='rf-arrival')benchmarkStage('rf-transit');
                return;
            }
            if(benchmarkScript.scenario==='ridge-passage'){
                const plan=b.geographicRfPlan;
                if(!plan){guidanceAt(spawn,b.initial.height);return;}
                if(agl===null){guidanceAt(position,Math.max(height,plan.clearHeight),0);return;}
                const safeHeight=Math.max(plan.clearHeight,ground+8);
                const clearPoint=plan.clearPoint??plan.point;
                const horizontal=plan.transition==='horizontal-vertical';
                const elapsed=(benchmarkSteps-b.stageStep)/config.physicsStepHz;
                if(benchmarkScript.rfFailsafe&&b.liveHold){guidanceAt(b.holdPosition,b.holdPosition.height,4);return;}
                if(b.stage==='rf-climb'){
                    guidanceAt(plan.remoteStation?clearPoint:spawn,plan.clearHeight);
                    if(height>=plan.clearHeight-1&&Math.abs(velocity.up)<2)benchmarkStage(plan.remoteStation?'rf-clear-dwell':'rf-outbound');
                }else if(b.stage==='rf-outbound'){
                    guidanceAt(plan.point,safeHeight,12);
                    if(distance(position,plan.point)<3&&Math.hypot(velocity.north,velocity.east)<2)benchmarkStage('rf-clear-dwell');
                }else if(b.stage==='rf-clear-dwell'){
                    guidanceAt(clearPoint,plan.clearHeight);if(elapsed>=(plan.clearDwellSeconds??(plan.remoteStation?5:3)))benchmarkStage('rf-descend');
                }else if(b.stage==='rf-descend'){
                    if(horizontal&&distance(position,plan.point)>2.5){
                        guidanceAt(plan.point,safeHeight,8);
                    }else{
                        guidanceAt(plan.point,Math.max(plan.blockedHeight,ground+8));
                        if(Math.abs(height-plan.blockedHeight)<1.5&&distance(position,plan.point)<3)benchmarkStage('rf-blocked-dwell');
                    }
                }else if(b.stage==='rf-blocked-dwell'){
                    guidanceAt(plan.point,Math.max(plan.blockedHeight,ground+8));if(elapsed>=(plan.blockedDwellSeconds??(plan.remoteStation?6:4)))benchmarkStage('rf-recover');
                }else if(horizontal&&height<plan.clearHeight-2&&distance(position,clearPoint)>3){
                    guidanceAt(plan.point,safeHeight,4);
                }else guidanceAt(clearPoint,safeHeight,8);
                return;
            }
            if(benchmarkScript.scenario==='rf-regression'){guidanceAt(spawn,b.initial.height,4);return;}
            if(benchmarkScript.scenario==='model-approach'){
                const target=b.target,plan=b.approachPlan;
                if(!target||!plan){guidanceAt(spawn,b.initial.height);return;}
                const floor=Number.isFinite(ground)?ground:null;
                if(floor===null){guidanceAt(position,Math.max(height,plan.cruise),0);return;}
                if(b.stage==='target-climb'){
                    guidanceAt(spawn,plan.cruise,4);
                    if(height>=plan.cruise-1.5&&Math.abs(velocity.up)<2)benchmarkStage('target-transit');
                }else if(b.stage==='target-transit'){
                    guidanceAt(plan.standOff,Math.max(plan.cruise,floor+8),8);
                    if(distance(position,plan.standOff)<2&&Math.hypot(velocity.north,velocity.east)<2)benchmarkStage('target-descend');
                }else if(b.stage==='target-descend'){
                    guidanceAt(plan.standOff,Math.max(target.height,floor+2),3);
                    if(Math.abs(height-target.height)<.8&&Math.abs(velocity.up)<1.5)benchmarkStage('target-final');
                }else if(b.stage==='target-final'){
                    const gap=distance(position,target),direction=bearing(position,target);
                    const speed=Math.min(config.maxSpeed,3,Math.max(.8,gap*.65));
                    benchmarkGuidance={north:Math.cos(direction)*speed,east:Math.sin(direction)*speed,
                        up:clamp((Math.max(target.height,floor+1.5)-height)*1.4,-config.climbSpeed,config.climbSpeed),heading:direction};
                }
                return;
            }
            const plan=['roll','flip','dive','direction-change'];
            const upright=rotate(q,{x:0,y:0,z:-1}).z<-.95;
            const reserve=agl!==null&&agl>=130;
            if(b.stage==='climb'||b.stage==='recover'||b.stage==='complete'){
                // Genuine advanced assisted control, with the same actuators,
                // thrust, battery and swept collision path as manual GPS.
                const targetHeight=Math.max(b.climbTarget,Number.isFinite(ground)?ground+155:b.climbTarget);
                guidanceAt(spawn,targetHeight,8);
                if(b.stage!=='complete'&&reserve&&height>=targetHeight-3&&upright&&Math.abs(velocity.up)<3&&Math.hypot(velocity.north,velocity.east)<3){
                    benchmarkStage(plan[b.completed.length]??'complete');
                }
                return;
            }
            if(agl===null||agl<65){b.interruptedManeuvers++;benchmarkStage('recover');guidanceAt(spawn,Math.max(b.climbTarget,(ground??homeHeight)+155));return;}
            b.maneuverSteps++;
            const elapsed=(benchmarkSteps-b.stageStep)/config.physicsStepHz;
            const hover=propulsion?propulsionHoverCommand:commandForThrust(g,{maximum:g*config.acroThrustToWeight});
            const up= -rotate(q,{x:0,y:0,z:-1}).z;
            const power=clamp(hover+(up>0?.10: -.15)-velocity.up*.006,0,1);
            const complete=()=>{b.completed.push(b.stage);event('maneuver-completed',{maneuver:b.stage,rotationRadians:b.rotation});benchmarkStage('recover');};
            if(b.stage==='roll'||b.stage==='flip'){
                b.rotation+=Math.abs(b.stage==='roll'?rates.x:rates.y)*dt;
                if(b.rotation>=Math.PI*2-.15){complete();return;}
                // Set an upper bound on failed rotations without pretending
                // that a power-limited aircraft has completed a maneuver.
                if(elapsed>12){b.interruptedManeuvers++;benchmarkStage('recover');return;}
                set(up<0?Math.max(.08,power*.5):power,0,b.stage==='flip'?.85:0,b.stage==='roll'?.85:0);
            }else if(b.stage==='dive'){
                if(elapsed>=2.4){complete();return;}
                const pitchTarget=elapsed<1.3?-.58:0;
                set(elapsed<1.3?hover*.7:power,0,clamp(-(pitchTarget-pitch)*2,-1,1),clamp(-roll*2,-1,1));
            }else{
                b.rotation+=Math.abs(rates.z)*dt;
                if(b.rotation>=Math.PI/2){complete();return;}
                if(elapsed>8){b.interruptedManeuvers++;benchmarkStage('recover');return;}
                set(power,.65,0,clamp(-roll*2,-1,1));
            }
        }
        function continuity(b){return b.rfContinuity??={publications:0,maxRangeMeters:0,maxAgeMs:0,maxSampleGapMeters:0,limitedPublications:0,checkpoints:{},validSteps:0,invalidSteps:0,maxInvalidSteps:0,invalidStreak:0,maxInvalidWallMs:0,invalidSinceWallMs:null,maxPublicationIntervalMs:0,lastPublicationWallMs:null,distanceBands:{},maxPublicationIntervalSimulatedSteps:0,lastPublicationStep:null};}
        // Consume only an accepted live-radio publication, not HUD samples or
        // synthetic training inputs. Keep the exact ID used by the failsafe.
        function recordBenchmarkRadio(value,publication){
            const b=benchmarkV2,p=b?.geographicRfPlan,o=value?.observation;
            if(active&&speedBenchmark()&&b?.speedTest&&publication&&o?.quality==='valid'&&!o.manual&&o.id!=null&&Number.isFinite(o.ageMs)&&o.ageMs>=0&&o.ageMs<5000){
                const ray=publication.rays?.[0],pilot=publication.pilot,a=publication.assessment,stats=b.speedTest;
                if(valid(ray)&&valid(pilot)&&Number.isFinite(ray.height)&&Number.isFinite(pilot.height)&&a?.source==='sampledTerrain'&&a.sampleCount>=2&&stats.rfLastId!==o.id){
                    const horizontalRange=distance(pilot,ray),range=Math.hypot(horizontalRange,ray.height-pilot.height);stats.rfMaxHorizontalRangeMeters=Math.max(stats.rfMaxHorizontalRangeMeters??0,horizontalRange);stats.rfMaxHeightDeltaMeters=Math.max(stats.rfMaxHeightDeltaMeters??0,Math.abs(ray.height-pilot.height));stats.rfLastId=o.id;stats.rfPublications++;if(a.sampleCount===2)stats.rfEndpointOnlyPublications=(stats.rfEndpointOnlyPublications??0)+1;stats.rfMaxAgeMs=Math.max(stats.rfMaxAgeMs,o.ageMs);stats.rfMaxRangeMeters=Math.max(stats.rfMaxRangeMeters,range);
                    const visibility=['clear','obstructed','unknown'].includes(a.visibility)?a.visibility:'other';stats.rfVisibility[visibility]=(stats.rfVisibility[visibility]??0)+1;
                    const stage=stats.rfStages[b.stage]??={validSteps:0,invalidSteps:0,publications:0};stage.publications++;if(a.sampleCount===2)stage.endpointOnlyPublications=(stage.endpointOnlyPublications??0)+1;
                    if(stats.rfEvidence.length<128)stats.rfEvidence.push({step:benchmarkSteps,stage:b.stage,id:o.id,visibility,rangeMeters:range,horizontalRangeMeters:horizontalRange,sampleCount:a.sampleCount,height:ray.height,ageMs:o.ageMs,controlQuality:value.controlLink?.quality??null,videoQuality:value.videoLink?.quality??null,clearanceMeters:a.minimumClearanceMeters??null});
                }
                return;
            }
            if(!active||!p||!benchmarkScript.rfDistance||!publication||!o||o.manual||o.quality!=='valid'||!Number.isFinite(o.ageMs)||o.ageMs<0||o.ageMs>=5000||o.id==null)return;
            const ray=publication.rays?.[0],pilot=publication.pilot,a=publication.assessment;
            if(!valid(ray)||!valid(pilot)||!Number.isFinite(ray.height)||!Number.isFinite(pilot.height)||distance(pilot,p.pilot)>.2||Math.abs(pilot.height-p.pilotGround-p.antennaHeight)>3||a?.source!=='sampledTerrain'||!(a.sampleCount>=3))return;
            const range=distance(pilot,ray)*6371008.8/R;
            const record={id:o.id,step:benchmarkSteps,stage:b.stage,visibility:a.visibility,confidence:a.confidence,rangeMeters:range,height:ray.height,latitude:ray.latitude,longitude:ray.longitude,clearanceMeters:a.minimumClearanceMeters,fresnelMarginMeters:a.minimumFresnelMarginMeters??null,terrainLossDb:value.controlLink?.estimatedTerrainLossDb??null,linkMarginDb:value.controlLink?.linkMarginDb??null,ageMs:o.ageMs,samples:a.sampleCount,maximumSampleGapMeters:a.maximumSampleGapMeters,rcQuality:value.controlLink?.quality??null};
            if(benchmarkScript.scenario==='rf-continuous'){
                const stats=continuity(b);
                if(stats.lastId===o.id)return;stats.lastId=o.id;stats.lastPublicationAgeMs=o.ageMs;
                const wall=performance.now();if(stats.lastPublicationWallMs!==null)stats.maxPublicationIntervalMs=Math.max(stats.maxPublicationIntervalMs,wall-stats.lastPublicationWallMs);stats.lastPublicationWallMs=wall;
                if(stats.lastPublicationStep!==null)stats.maxPublicationIntervalSimulatedSteps=Math.max(stats.maxPublicationIntervalSimulatedSteps,benchmarkSteps-stats.lastPublicationStep);stats.lastPublicationStep=benchmarkSteps;
                stats.publications++;stats.maxRangeMeters=Math.max(stats.maxRangeMeters,range);stats.maxAgeMs=Math.max(stats.maxAgeMs,o.ageMs);stats.maxSampleGapMeters=Math.max(stats.maxSampleGapMeters,a.maximumSampleGapMeters??0);if(a.confidence==='limited')stats.limitedPublications++;const band=Math.min(9,Math.floor(range/1000)),bucket=stats.distanceBands[band]??={validSteps:0,invalidSteps:0,maxAgeMs:0};bucket.publications=(bucket.publications??0)+1;if(a.confidence==='limited')bucket.limitedPublications=(bucket.limitedPublications??0)+1;
                for(const checkpoint of [100,500,1000,3000,5000,10000])if(range>=checkpoint-5&&range<=checkpoint+100&&!stats.checkpoints[checkpoint])stats.checkpoints[checkpoint]=record;
                return;
            }
            if(Math.abs(range-p.rangeMeters)>5)return;
            const clear=a.visibility==='clear'&&a.confidence==='approximate'&&a.minimumClearanceMeters>0;
            const blocked=a.visibility==='obstructed'&&a.minimumClearanceMeters < -1;
            const loss=benchmarkScript.rfFailsafe&&Number.isFinite(record.rcQuality)&&record.rcQuality<=config.failsafe.lossThreshold;
            b.rfObservationRecords??=new Map();b.rfObservationRecords.set(o.id,record);while(b.rfObservationRecords.size>64)b.rfObservationRecords.delete(b.rfObservationRecords.keys().next().value);
            const e=b.rfEvidence??=[];
            if(!e.length&&clear&&['rf-climb','rf-clear-dwell'].includes(b.stage)&&distance(ray,p.clearPoint)<5&&Math.abs(ray.height-p.clearHeight)<=3)e.push(record);
            if(e.length===1&&(blocked||loss)&&['rf-descend','rf-blocked-dwell'].includes(b.stage)){
                if(benchmarkScript.rfFailsafe||distance(ray,p.point)<5&&Math.abs(ray.height-p.blockedHeight)<=3)e.push(record);
            }
            if(e.length>=2&&blocked&&['rf-descend','rf-blocked-dwell'].includes(b.stage))b.latestBlockedEvidence=record;
            if(e.length===2&&!benchmarkScript.rfFailsafe&&clear&&b.stage==='rf-recover'&&distance(ray,p.clearPoint)<5&&Math.abs(ray.height-p.clearHeight)<=3)e.push(record);
        }
        function controlledRf(t){
            if(!targetedBenchmark()||benchmarkScript.scenario!=='rf-regression')return linkAssessment;
            // Deliberately injected, benchmark-only RC test input. Never
            // overwrites the real RF/LoS provider or claims terrain obstruction.
            const stale=t>=2&&t<4,lost=t>=5&&t<9;
            return {controlLink:lost?benchmarkV2.rfFixture.obstructedLink:benchmarkV2.rfFixture.clearLink,
                observation:{id:benchmarkSteps,quality:stale?'stale':'valid',ageMs:stale?6000:0}};
        }
        function buildRuntime(){return flightPhysics.createRuntime({mode:config.physicsModel,hz:config.physicsStepHz,
            integrate:measurePhysicsStep?dt=>measurePhysicsStep(stepCore,dt):stepCore,snapshot:physicsSnapshot,present:renderPhysics,isActive:()=>active});}
        function stop(message=null){
            const running=active||pending;
            if(benchmarkScript)benchmarkNativeFocus(null);
            ++operation;abort?.abort();abort=null;benchmarkScript=null;benchmarkV2=null;benchmarkGuidance=null;benchmarkSteps=benchmarkContacts=benchmarkBlocked=benchmarkFailsafe=benchmarkTerrainContacts=benchmarkModelContacts=0;clearKeys();brake();motorThrust=0;runtime?.reset();active=pending=paused=playback=false;reason=message;
            windInfo=null;wind={north:0,east:0,up:0};flightElapsedSeconds=0;battery=null;propulsion=null;propulsionState=null;propulsionElectrical=null;propulsionHoverCommand=0;lastReplaySeconds=null;failsafe.reset();linkAssessment=null;wasFailsafeControlled=false;flightControl=null;aeroFloor=null;descentEffects=null;lastCollision=null;groundContact=false;
            terrainVerification={state:'complete',samples:0,missingSamples:0,unverifiedDistanceMeters:0};
            if(saved)restoreCamera(saved);saved=null;
            if(running)publish();
        }
        // Only the in-process replay controller may pass a previously verified
        // terrain sample. Never read it from the externally supplied command.
        async function start(command,signal,{benchmarkGround,benchmarkControls}={}){
            if(!valid(command))throw new Error('Invalid simulation spawn position');
            const next=parameters(command);
            if(!isTerrainReady())throw new Error('Detailed terrain is required for simulated flight');
            stop();const token=++operation;abort=new AbortController();const request=abort;
            const cancel=()=>{if(token===operation)stop();};
            signal.addEventListener('abort',cancel,{once:true});pending=true;reason=null;publish();
            let stage='terrain';
            try{
                signal.throwIfAborted();
                const sampled=benchmarkGround===undefined?await sampleHeight(command,request.signal):benchmarkGround;
                signal.throwIfAborted();request.signal.throwIfAborted();
                if(token!==operation||!isTerrainReady())throw new Error('Simulation cancelled');
                if(!Number.isFinite(sampled))throw new Error('No terrain height at spawn');
                stage='initialization';
                config=next;benchmarkScript=benchmarkControls??null;benchmarkSteps=benchmarkContacts=benchmarkBlocked=benchmarkFailsafe=benchmarkTerrainContacts=benchmarkModelContacts=0;runtime=buildRuntime();failsafe.setConfiguration(next.failsafe);lastReplaySeconds=null;battery=batterySimulation.create(config.batteryProfile,
                    {resistanceOhmsPerCell:config.batterySagResistanceOhmsPerCell});
                stage='camera';
                saved=captureCamera();
                stage='graphics';
                applyGraphics?.(config.graphicsProfile,config.renderScale,config);
                stage='initialization';
                spawn={latitude:command.latitude,longitude:command.longitude};
                position={...spawn};height=sampled+config.agl;ground=homeHeight=sampled;heading=benchmarkScript?.heading??saved.heading??0;gpsHeadingTarget=heading;pitch=roll=0;q=euler(heading,0,0);
                // Hardware is optional and independent of battery-HUD enablement.
                // A battery profile can supply the voltage if the drone has none.
                const p=config.propulsionProfile;
                const pack=config.batteryProfile;
                const cell=pack?batterySimulation.chemistry(pack.chemistry):null;
                const referenceVoltage=pack?.nominalVoltageVolts??
                    (Number.isFinite(pack?.cellCount)&&cell?pack.cellCount*cell.nominalVolts:null)??
                    p?.referenceVoltageVolts;
                propulsion=config.physicsModel==='advanced'&&p?
                    motorPropeller.create({...p,referenceVoltageVolts:referenceVoltage}):null;
                propulsionHoverCommand=propulsion?.hoverCommand()??0;
                const initialCommand=config.flightMode!=='acro'&&propulsion?propulsionHoverCommand:motorCommand();
                propulsionState=propulsion?.reset(initialCommand)??null;
                propulsionElectrical=null;
                motorThrust=propulsionState?propulsionState.totalThrustNewtons/propulsion.configuration.massKg:
                    acroThrust(motorCommand());flightControl=null;descentEffects=null;aeroFloor=null;lastCollision=null;groundContact=false;
                const remoteRf=targetedBenchmark()&&['ridge-passage','rf-continuous'].includes(benchmarkScript.scenario)&&benchmarkScript.rfDistance;
                if(remoteRf){stage='rf-planning';await initTargetedBenchmark(request.signal);request.signal.throwIfAborted();signal.throwIfAborted();}
                if(prepareGraphics){
                    stage='graphics';
                    pose();await prepareGraphics(request.signal);
                    signal.throwIfAborted();request.signal.throwIfAborted();
                    if(token!==operation||!isTerrainReady())throw new Error('Simulation cancelled');
                }
                stage='activation';
                if(!remoteRf)await initTargetedBenchmark(request.signal);
                if(speedBenchmark()&&prepareGraphics){
                    // The rendered globe can briefly report a coarse parent
                    // hundreds of metres above the validated reference ground.
                    // Give Cesium time to refine before measured integration.
                    const stats=benchmarkV2.speedTest;
                    let stable=0;
                    for(let i=0;i<32;i++){
                        request.signal.throwIfAborted();signal.throwIfAborted();
                        if(token!==operation||!isTerrainReady())throw new Error('Simulation cancelled');
                        const floor=renderedHeight({...spawn,height});
                        const delta=Number.isFinite(floor)?Math.abs(floor-sampled):null;
                        if(i===0)stats.spawnInitialGroundDeltaM=delta;
                        stats.spawnGroundDeltaM=delta;stats.spawnGroundChecks=i+1;
                        stable=delta!==null&&delta<=8?stable+1:0;
                        if(stable>=3||i===31)break;
                        pose();await new Promise(resolve=>setTimeout(resolve,80));
                    }
                    // Timeout keeps normal terrain collision authoritative.
                    stats.spawnGroundStable=stable>=3;
                }
                signal.throwIfAborted();request.signal.throwIfAborted();
                if(token!==operation||!isTerrainReady())throw new Error('Simulation cancelled');
                active=true;pending=false;pose();publish();return {};
            }catch(error){
                if(token!==operation)return {cancelled:true};
                // A fixed stage, not raw provider messages/URLs, is safe to
                // display and retain with a developer benchmark report.
                const message=benchmarkGround===undefined?'Unable to start simulated flight':`Benchmark flight start failed: ${stage}`;
                stop(message);
                if(benchmarkGround!==undefined)throw new Error(message,{cause:error});
                throw error;
            }
            finally{signal.removeEventListener('abort',cancel);}
        }
        function gpsStep(seconds){
            let f=forward+Number(keys.has('ArrowUp')||keys.has('w'))-Number(keys.has('ArrowDown')||keys.has('s'));
            let r=right+Number(keys.has('ArrowRight')||keys.has('d'))-Number(keys.has('ArrowLeft')||keys.has('a'));
            const length=Math.max(1,Math.hypot(f,r));f/=length;r/=length;
            const up=clamp(vertical+Number(keys.has('e'))-Number(keys.has('q')),-1,1);
            function response(v,target){
                const rate=(target===0?config.deceleration:config.acceleration)/Math.max(config.maxSpeed,config.climbSpeed);
                const decay=Math.exp(-rate*seconds);
                return {v:target+(v-target)*decay,d:target*seconds+(v-target)*(1-decay)/rate};
            }
            let airN=(Math.cos(heading)*f-Math.sin(heading)*r)*config.maxSpeed-wind.north;
            let airE=(Math.sin(heading)*f+Math.cos(heading)*r)*config.maxSpeed-wind.east;
            const norm=Math.max(1,Math.hypot(airN,airE)/config.maxSpeed);airN/=norm;airE/=norm;
            const n=response(velocity.north,airN+wind.north);
            const e=response(velocity.east,airE+wind.east);
            const z=response(velocity.up,up*config.climbSpeed);
            velocity={north:n.v,east:e.v,up:z.v};return {north:n.d,east:e.d,up:z.d};
        }
        // LEGACY GPS Rescue controller only. Advanced guidance uses physical
        // attitude, thrust and aerodynamics instead of assigning velocity.
        function legacyAutomatedStep(seconds,state){
            const fs=config.failsafe;
            let targetNorth=0,targetEast=0,targetUp=0;
            if(['rescueHold','climb','turn','return','landing','landed'].includes(state.phase)&&position&&spawn&&Number.isFinite(homeHeight)){
                const meters=distance(position,spawn),altitude=state.targetAltitudeMeters??height;
                if(state.phase==='climb'){
                    targetUp=clamp((altitude-height)*.6,0,Math.min(fs.climbSpeedMetersPerSecond,config.climbSpeed));
                }else if(state.phase==='turn'){
                    const direction=bearing(position,spawn);
                    const angle=Math.atan2(Math.sin(direction-heading),Math.cos(direction-heading));
                    heading=wrap(heading+clamp(angle,-1.5*seconds,1.5*seconds));
                    targetUp=clamp((altitude-height)*.5,-config.climbSpeed,config.climbSpeed);
                }else if(state.phase==='return'&&meters>3){
                    const speed=rescueVelocity.approachSpeed(meters,
                        Math.min(fs.returnSpeedMetersPerSecond,config.maxSpeed),config.deceleration);
                    const direction=bearing(position,spawn);
                    targetNorth=Math.cos(direction)*speed;targetEast=Math.sin(direction)*speed;
                    // Return at the attained rescue altitude, without a continuous yaw turn.
                    targetUp=clamp((altitude-height)*.5,-config.climbSpeed,config.climbSpeed);
                }else if(state.phase==='landing'){
                    // Complete horizontal braking near home, then descend slowly.
                    if(meters>1){const direction=bearing(position,spawn);
                        const speed=Math.min(2,rescueVelocity.approachSpeed(meters,2,config.deceleration));
                        targetNorth=Math.cos(direction)*speed;targetEast=Math.sin(direction)*speed;}
                    if(meters<=3)targetUp=-Math.min(1.5,config.climbSpeed);
                }
            }else if(state.phase==='descend')targetUp=-Math.min(1,config.climbSpeed);
            // Use normal deceleration/acceleration and the current wind model,
            // with no unbounded jump when entering or leaving rescue.
            // Coupled vector controller reaches the feasible commanded speed without
            // applying the manual-stick smoothing twice. Braking distance limits
            // the approach speed; all travel still uses the normal collision sweep.
            const planar=rescueVelocity.advance(velocity,{north:targetNorth,east:targetEast},seconds,
                config.acceleration,config.deceleration,config.maxSpeed);
            velocity.north=planar.next.north;velocity.east=planar.next.east;
            const upChange=clamp(targetUp-velocity.up,-config.deceleration*seconds,config.acceleration*seconds);
            const nextUp=clamp(velocity.up+upChange,-config.climbSpeed,config.climbSpeed);
            const travel={...planar.travel,up:(velocity.up+nextUp)*.5*seconds};
            velocity.up=nextUp;
            pitch+=(0-pitch)*Math.min(1,seconds*4);roll+=(0-roll)*Math.min(1,seconds*4);
            q=euler(heading,pitch,roll);
            return travel;
        }
        // Advanced manual GPS and automatic failsafe share a flight-command
        // contract (target ground velocity, climb rate, desired heading). The
        // output goes through the SAME actuator, propulsion, aerodynamics and
        // collision sweep as advanced manual flight. Never assign velocity.
        function advancedFlightTarget(state){
            if(!state){
                if(benchmarkGuidance)return benchmarkGuidance;
                const f=forward+Number(keys.has('ArrowUp')||keys.has('w'))-Number(keys.has('ArrowDown')||keys.has('s'));
                const r=right+Number(keys.has('ArrowRight')||keys.has('d'))-Number(keys.has('ArrowLeft')||keys.has('a'));
                const up=vertical+Number(keys.has('e'))-Number(keys.has('q'));
                return autonomousControl.manualTargets(f,r,up,gpsHeadingTarget,config);
            }
            const meters=spawn&&position?distance(position,spawn):0;
            const direction=meters>.01?bearing(position,spawn):heading;
            return autonomousControl.rescueTargets(state.phase,position,spawn,meters,direction,height,
                state.targetAltitudeMeters??height,heading,config,rescueVelocity.approachSpeed);
        }
        function availableThrust(){
            if(!propulsion)return {maximum:g*config.acroThrustToWeight,voltage:null,powerLimit:null};
            let voltage=propulsionElectrical?.packVoltageVolts??propulsion.configuration.referenceVoltageVolts;
            let powerLimit=null;
            if(config.batteryProfile&&battery&&typeof battery.electricalState==='function'){
                const pack=battery.electricalState();
                if(!pack.available)return {maximum:0,voltage,powerLimit:0};
                voltage=clamp(voltage,pack.minimumCellVoltageVolts*pack.cellCount,pack.openCircuitPackVoltageVolts);
                powerLimit=Math.max(0,pack.dischargeCurrentLimitAmps*voltage-pack.auxiliaryPowerWatts);
            }
            const available=motorPropeller.output(propulsion.configuration,1,voltage,powerLimit);
            return {maximum:available.totalThrustNewtons/propulsion.configuration.massKg,voltage,powerLimit};
        }
        function commandForThrust(acceleration,cap){
            if(cap.maximum<=0)return 0;
            if(!propulsion){
                // Invert the configured Acro thrust curve without assuming a
                // fixed hover throttle or violating the selected TWR envelope.
                const fraction=clamp(acceleration/(g*config.acroThrustToWeight),0,1);
                const curve=config.acroThrustCurve;
                return curve===0?fraction:
                    clamp((-(1-curve)+Math.sqrt((1-curve)**2+4*curve*fraction))/(2*curve),0,1);
            }
            let low=0,high=1;
            for(let i=0;i<15;i++){
                const mid=(low+high)/2;
                const thrust=motorPropeller.output(propulsion.configuration,mid,cap.voltage,cap.powerLimit).totalThrustNewtons/
                    propulsion.configuration.massKg;
                if(thrust<acceleration)low=mid;else high=mid;
            }
            return (low+high)/2;
        }
        // The identical rate/inertia torque state as advanced Acro is used for
        // autonomous attitude requests; no direct Euler/heading assignment.
        function integrateBodyRates(commandedRates,dt,authority){
            const result=rotationalDynamics.stepTargetRates(rates,rotationTorque,commandedRates,
                authority,dt,config.rotation);
            rates=result.rates;rotationTorque=result.torques;
            const angular=result.averageRates;
            const speed=Math.hypot(angular.x,angular.y,angular.z),angle=speed*dt;
            const scale=speed>1e-12?Math.sin(angle/2)/speed:0;
            q=normalized(multiply(q,{w:Math.cos(angle/2),x:angular.x*scale,
                y:angular.y*scale,z:angular.z*scale}));
            const f=rotate(q,{x:1,y:0,z:0}),r=rotate(q,{x:0,y:1,z:0});
            heading=wrap(Math.atan2(f.y,f.x));pitch=Math.asin(clamp(-f.z,-1,1));
            roll=Math.atan2(r.z,1-2*(q.x*q.x+q.y*q.y));
        }
        // Airflow modifiers are advanced-only. A ground height is trustworthy
        // at the sampled centre; beyond 0.5 m horizontally it is deliberately
        // not extrapolated to an unsampled slope or a new rendered tile.
        function descentForces(thrust,command,travel,elapsed){
            if(config.physicsModel!=='advanced'||!(config.descentAerodynamics.groundEffectEnabled||
                config.descentAerodynamics.propwashEnabled||config.descentAerodynamics.vortexRingEnabled)){
                descentEffects=null;
                return {thrust,disturbance:{north:0,east:0,up:0}};
            }
            const clearance=Number.isFinite(aeroFloor)&&
                Math.hypot(travel.north,travel.east)<=.5 ?
                (height+travel.up-aeroFloor):null;
            const result=descentAerodynamics.evaluate({
                thrustAcceleration:Math.max(0,thrust),motorCommand:clamp(command,0,1),
                orientation:q,airVelocity:{north:velocity.north-wind.north,
                    east:velocity.east-wind.east,up:velocity.up-wind.up},
                clearanceMeters:clearance,
                rotorDiameterMeters:propulsion?.configuration.diameterMeters??null,
                motorCount:propulsion?.configuration.motorCount??4,
                aircraftMassKg:propulsion?.configuration.massKg??1.3,
                timeSeconds:elapsed},config.descentAerodynamics);
            descentEffects={groundBoost:result.groundBoost,propwashLoss:result.propwashLoss,
                vortexLoss:result.vortexLoss,clearanceKnown:result.clearanceKnown,
                estimated:true};
            return {thrust:result.effectiveThrustAcceleration,
                disturbance:result.disturbance};
        }
        function advancedAssistedStep(seconds,state){
            const steps=Math.max(1,Math.ceil(seconds*240-1e-8)),dt=seconds/steps;
            let travel={north:0,east:0,up:0};
            for(let i=0;i<steps;i++){
                const target=advancedFlightTarget(state);
                const cap=availableThrust();
                const requested=autonomousControl.command(velocity,target,q,wind,config,config.aerodynamics,
                    bodyAxisAerodynamics,cap.maximum,motorCommand());
                const motorTarget=commandForThrust(requested.thrustAcceleration,cap);
                const authority=cap.maximum>0?Math.sqrt(clamp(motorThrust/cap.maximum,0,1)):0;
                integrateBodyRates(requested.rates,dt,authority);
                // Same motor delay and battery/ESC/motor-limited thrust path as
                // Advanced Acro and Angle (including power-starved aircraft).
                if(propulsion){
                    if(battery&&typeof battery.electricalState==='function'){
                        const coupled=electricalPropulsion.step(propulsion,battery,motorTarget,dt);
                        propulsionState=coupled.propulsion;propulsionElectrical=coupled.electrical;
                    }else{
                        propulsionState=propulsion.tick(motorTarget,dt);
                        propulsionElectrical=null;
                    }
                    motorThrust=propulsionState.totalThrustNewtons/propulsion.configuration.massKg;
                }else{
                    const targetThrust=acroThrust(motorTarget),tau=config.acroMotorTimeConstant;
                    motorThrust=targetThrust+(motorThrust-targetThrust)*(tau>0?Math.exp(-dt/tau):0);
                    propulsionElectrical=null;
                }
                throttle=config.flightMode==='acro'?motorTarget:2*motorTarget-1;
                const thrustDirection=rotate(q,{x:0,y:0,z:-1});
                const airflow=descentForces(motorThrust,motorTarget,travel,
                    flightElapsedSeconds-seconds+(i+.5)*dt);
                const acceleration={north:thrustDirection.x*airflow.thrust+airflow.disturbance.north,
                    east:thrustDirection.y*airflow.thrust+airflow.disturbance.east,
                    up:-thrustDirection.z*airflow.thrust-g+airflow.disturbance.up};
                const physical=bodyAxisAerodynamics.integrate(velocity,wind,q,acceleration,dt,
                    motorTarget,config.aerodynamics);
                velocity=physical.velocity;
                travel.north+=physical.travel.north;travel.east+=physical.travel.east;travel.up+=physical.travel.up;
                flightControl={source:state?'failsafe':'manual-gps',phase:state?.phase??null,
                    targetVelocity:requested.targetVelocity,targetTiltRadians:requested.targetTiltRadians,
                    targetRates:requested.rates,requestedThrustAcceleration:requested.thrustAcceleration,
                    deliveredThrustAcceleration:motorThrust,motorCommand:motorTarget,
                    maximumThrustAcceleration:cap.maximum};
            }
            return travel;
        }
        function insufficientRescueBattery(){
            if(!battery||!config.batteryProfile)return false; // unknown is not proof of shortage
            const p=config.batteryProfile,s=battery.snapshot(),capacity=s.remainingEnergyWh;
            if(!Number.isFinite(capacity)||!Number.isFinite(s.remainingPercent))return false;
            const neededSeconds=(spawn&&position?distance(spawn,position)/Math.max(.5,Math.min(config.maxSpeed,config.failsafe.returnSpeedMetersPerSecond)):0)+
                config.failsafe.rescueAltitudeMeters/Math.max(.2,config.failsafe.climbSpeedMetersPerSecond);
            const watts=Math.max(p.hoverPowerWatts??0,p.cruisePowerWatts??0);
            return s.remainingPercent<=3||watts>0&&capacity < 1.3*watts*neededSeconds/3600;
        }
        // Angle: 50° tilt limit/self-level. Acro: configurable body rates, no leveling.
        // Angle retains its centred hover aid. Acro throttle is a motor command
        // over 0..1; its hover point depends on thrust/weight and the thrust curve.
        function acroThrust(command){
            const curve=config.acroThrustCurve;
            return g*config.acroThrustToWeight*((1-curve)*command+curve*command*command);
        }
        function acroTranslation(u,dt,advancedOutput=null,previousTravel=null,elapsed=0,command=motorCommand()){
            const target=acroThrust(command),tau=config.acroMotorTimeConstant;
            const decay=tau>0?Math.exp(-dt/tau):0,previous=motorThrust;
            if(!advancedOutput)motorThrust=target+(previous-target)*decay;
            const thrust=advancedOutput?advancedOutput.totalThrustNewtons/propulsion.configuration.massKg:
                tau>0?target+(previous-target)*tau*(-Math.expm1(-dt/tau))/dt:target;
            const airflow=config.physicsModel==='advanced'?
                descentForces(thrust,command,previousTravel??{north:0,east:0,up:0},elapsed):null;
            const acceleration=airflow?
                {north:u.x*airflow.thrust+airflow.disturbance.north,
                    east:u.y*airflow.thrust+airflow.disturbance.east,
                    up:-u.z*airflow.thrust-g+airflow.disturbance.up}:
                {north:u.x*thrust,east:u.y*thrust,up:-u.z*thrust-g};
            // The advanced model resolves drag in body coordinates; the legacy
            // isotropic free-fall approximation is kept bit-for-bit unchanged.
            if(config.physicsModel==='advanced'){
                const result=bodyAxisAerodynamics.integrate(velocity,wind,q,acceleration,
                    dt,command,config.aerodynamics);
                velocity=result.velocity;
                return result.travel;
            }
            // Kick / exact quadratic-drag drift / kick (Strang splitting).
            // Drag opposes air-relative velocity; attitude does not rotate
            // momentum. No GPS-style speed clamp or altitude/braking controller.
            const middle={};
            for(const axis of ['north','east','up'])middle[axis]=velocity[axis]+acceleration[axis]*dt*.5-wind[axis];
            const speed=Math.hypot(middle.north,middle.east,middle.up);
            const drag=g/(config.acroTerminalVelocity*config.acroTerminalVelocity),loss=drag*speed*dt;
            const drift=loss>1e-10?Math.log1p(loss)/loss:1;
            const travel={};
            for(const axis of ['north','east','up']){
                travel[axis]=wind[axis]*dt+middle[axis]*dt*drift;
                velocity[axis]=wind[axis]+middle[axis]/(1+loss)+acceleration[axis]*dt*.5;
            }
            return travel;
        }
        function fpvStep(seconds){
            throttle=clamp(input.throttle+vertical+Number(keys.has('e'))-Number(keys.has('q')),-1,1);
            const yaw=clamp(input.yaw+Number(keys.has('d'))-Number(keys.has('a')),-1,1);
            const nose=clamp(input.pitch+Number(keys.has('w')||keys.has('ArrowUp')||keys.has('i'))-Number(keys.has('s')||keys.has('ArrowDown')||keys.has('k')),-1,1);
            const bank=clamp(input.roll+Number(keys.has('ArrowRight')||keys.has('l'))-Number(keys.has('ArrowLeft')||keys.has('j')),-1,1);
            const steps=Math.max(1,Math.ceil(seconds*240-1e-8)),dt=seconds/steps;
            let north=0,east=0,up=0;
            for(let i=0;i<steps;i++){
                const response=1-Math.exp(-8*dt);
                // Air Mode keeps a small, REAL idle propulsion command during
                // low-throttle attitude corrections. Its power and thrust go
                // through the normal motor/battery path. With centred sticks
                // and settled rates, a zero-throttle drop remains ballistic.
                const corrective=Math.max(Math.abs(bank),Math.abs(nose),Math.abs(yaw))>.03||
                    Math.hypot(rates.x,rates.y,rates.z)>.02;
                const acroMotorCommand=config.physicsModel==='advanced'&&config.flightMode==='acro'&&
                    config.rotation.airModeEnabled&&corrective?
                    Math.max(motorCommand(),config.rotation.airModeIdleCommand):motorCommand();
                if(config.flightMode==='angle'){
                    pitch+=(-nose*50*rad-pitch)*response;roll+=(bank*50*rad-roll)*response;
                    heading=wrap(heading+yaw*1.8*dt);q=euler(heading,pitch,roll);
                }else{
                    let rotationRates=rates;
                    if(config.physicsModel==='advanced'){
                        // Control authority comes from delivered motor thrust,
                        // including voltage/ESC/motor limits of the coupled model.
                        // Without powered motors, only passive angular damping acts.
                        const available=Math.max(0,motorThrust)/(g*config.acroThrustToWeight);
                        const authority=Math.sqrt(clamp(available,0,1));
                        const updated=rotationalDynamics.step(rates,rotationTorque,
                            {x:bank,y:-nose,z:yaw},
                            {x:config.acroRollRate,y:config.acroPitchRate,z:config.acroYawRate},
                            config.acroRateExpo,authority,dt,config.rotation);
                        rates=updated.rates;
                        rotationTorque=updated.torques;
                        rotationRates=updated.averageRates;
                    }else{
                        // Preserve legacy stick smoothing and full-stick rates.
                        rates.x+=(rateCommand(bank,config.acroRollRate,config.acroRateExpo)*rad-rates.x)*response;
                        rates.y+=(-rateCommand(nose,config.acroPitchRate,config.acroRateExpo)*rad-rates.y)*response;
                        rates.z+=(rateCommand(yaw,config.acroYawRate,config.acroRateExpo)*rad-rates.z)*response;
                    }
                    const speed=Math.hypot(rotationRates.x,rotationRates.y,rotationRates.z),angle=speed*dt,scale=speed>1e-12?Math.sin(angle/2)/speed:0;
                    q=normalized(multiply(q,{w:Math.cos(angle/2),x:rotationRates.x*scale,y:rotationRates.y*scale,z:rotationRates.z*scale}));
                    const f=rotate(q,{x:1,y:0,z:0}),r=rotate(q,{x:0,y:1,z:0});
                    heading=wrap(Math.atan2(f.y,f.x));pitch=Math.asin(clamp(-f.z,-1,1));roll=Math.atan2(r.z,1-2*(q.x*q.x+q.y*q.y));
                }
                const u=rotate(q,{x:0,y:0,z:-1});
                if(propulsion){
                    const hover=propulsionHoverCommand;
                    const command=config.flightMode==='acro'?acroMotorCommand:
                        throttle<0?hover*(1+throttle):hover+(1-hover)*throttle;
                    if(battery&&typeof battery.electricalState==='function'){
                        const coupled=electricalPropulsion.step(propulsion,battery,command,dt);
                        propulsionState=coupled.propulsion;
                        propulsionElectrical=coupled.electrical;
                    }else{
                        propulsionState=propulsion.tick(command,dt);
                        propulsionElectrical=null;
                    }
                    motorThrust=propulsionState.totalThrustNewtons/propulsion.configuration.massKg;
                }
                if(config.flightMode==='acro'){
                    const travel=acroTranslation(u,dt,propulsionState&&propulsion?propulsionState:null,
                        {north,east,up},flightElapsedSeconds-seconds+(i+.5)*dt,acroMotorCommand);
                    north+=travel.north;east+=travel.east;up+=travel.up;continue;
                }
                const thrust=propulsion?motorThrust:g+throttle*(throttle>=0?config.acceleration:g);
                if(config.physicsModel==='advanced'){
                    // Angle limits attitude, not the aerodynamic velocity. Its
                    // translation uses the same body-axis forces as Acro;
                    // the existing assisted speed clamps remain legacy-only.
                    const motorTarget=propulsion?(
                        throttle<0?propulsionHoverCommand*(1+throttle):
                        propulsionHoverCommand+(1-propulsionHoverCommand)*throttle):(throttle+1)/2;
                    const airflow=descentForces(thrust,motorTarget,{north,east,up},
                        flightElapsedSeconds-seconds+(i+.5)*dt);
                    const acceleration={north:u.x*airflow.thrust+airflow.disturbance.north,
                        east:u.y*airflow.thrust+airflow.disturbance.east,
                        up:-u.z*airflow.thrust-g+airflow.disturbance.up};
                    const result=bodyAxisAerodynamics.integrate(velocity,wind,q,acceleration,
                        dt,(throttle+1)/2,config.aerodynamics);
                    velocity=result.velocity;
                    north+=result.travel.north;east+=result.travel.east;up+=result.travel.up;
                    continue;
                }
                const drag=config.deceleration/config.maxSpeed,decay=Math.exp(-drag*dt),old={...velocity};
                velocity.north=wind.north+(old.north-wind.north)*decay+u.x*thrust*(1-decay)/drag;
                velocity.east=wind.east+(old.east-wind.east)*decay+u.y*thrust*(1-decay)/drag;
                const airN=velocity.north-wind.north,airE=velocity.east-wind.east,speed=Math.hypot(airN,airE);
                // A new gust must not snap ground velocity to an airspeed cap.
                // Existing excess airspeed can decay naturally through drag.
                const limit=Math.max(config.maxSpeed,Math.hypot(old.north-wind.north,old.east-wind.east));
                if(speed>limit){velocity.north=wind.north+airN*limit/speed;velocity.east=wind.east+airE*limit/speed;}
                velocity.up=clamp(old.up+(-u.z*thrust-g)*dt,-config.climbSpeed,config.climbSpeed);
                north+=(old.north+velocity.north)*.5*dt;east+=(old.east+velocity.east)*.5*dt;up+=(old.up+velocity.up)*.5*dt;
            }
            return {north,east,up};
        }
        function playbackPose(point){
            groundContact=false;runtime?.discardBacklog();
            if(!active||config.flightMode!=='gps'||!point||
               !valid(point)||!Number.isFinite(point.height)||
               !Number.isFinite(point.heading)||!Number.isFinite(point.pitch)||
               !Number.isFinite(point.speed))throw Error('Invalid replay pose');
            failsafe.reset();wasFailsafeControlled=false;
            if(position&&collisionAvailability({...position,height},{latitude:point.latitude,longitude:point.longitude,height:point.height})?.ready===false){
                clearKeys();brake();reason='Scenery collision geometry unavailable; replay paused';pose();return false;
            }
            if(playback && position && modeledCollision({...position,height},
                {latitude:point.latitude,longitude:point.longitude,height:point.height})) {
                clearKeys();brake();reason='Simulated infrastructure model contact; replay paused';
                pose();return false;
            }
            playback=true;clearKeys();
            position={latitude:point.latitude,longitude:point.longitude};
            height=point.height;heading=point.heading;pitch=point.pitch;roll=0;
            ground=Number.isFinite(point.ground)?point.ground:null;
            q=euler(heading,-pitch,0);
            velocity={north:Math.cos(heading)*point.speed*Math.cos(pitch),
                east:Math.sin(heading)*point.speed*Math.cos(pitch),up:Math.sin(pitch)*point.speed};
            if(Number.isFinite(point.seconds)&&point.seconds>=0){
                if(lastReplaySeconds!==null && point.seconds<lastReplaySeconds){
                    battery=batterySimulation.create(config.batteryProfile,
                        {resistanceOhmsPerCell:config.batterySagResistanceOhmsPerCell});
                }else if(battery && lastReplaySeconds!==null){
                    // Replay time (not wall time) makes 0.25×/4× and pauses equivalent.
                    // Replay speed is reconstructed ground speed: only a modelling proxy.
                    battery.tick(Math.min(.5,point.seconds-lastReplaySeconds),point.speed,velocity.up);
                }
                lastReplaySeconds=point.seconds;
            }
            reason=null;pose();return true;
        }
        function playbackEnd(){groundContact=false;runtime?.discardBacklog();failsafe.reset();wasFailsafeControlled=false;playback=false;clearKeys();brake();reason=null;pose();}
        // An explicit user action enters validated SIMULATION-ONLY cross sections.
        // The caller verifies the generated model and owns terrain clipping.
        function enterTunnel(point){
            groundContact=false;runtime?.discardBacklog();
            if(!active||pending||playback||!valid(point)||
                ![point.height,point.heading,point.ground].every(Number.isFinite))
                throw Error('Cannot enter unsupported simulated tunnel.');
            clearKeys();brake();position={latitude:point.latitude,longitude:point.longitude};
            height=point.height;ground=point.ground;heading=point.heading;pitch=roll=0;
            q=euler(heading,0,0);reason='SIMULATION ONLY – tunnel dimensions are not surveyed';
            pose();publish();
        }
        // Advanced-only swept contact resolution. Keep model/terrain sweeps as
        // the authority for known geometry; rendered height samples supply a
        // normal only when all surrounding terrain data exists. Unknown geometry
        // is NEVER assigned a fabricated plane or granted a clear path.
        function advancedCollisionTravel(travel,dt,floor,proposed){
            // Resting contact is latched only after a verified gentle terrain
            // collision. Release for takeoff, strong horizontal thrust, or
            // uncertain/changed terrain; never latch a missing tile.
            if(groundContact){
                const separation=Number.isFinite(floor)?height-floor-.5:Infinity;
                const thrustAxis=rotate(q,{x:0,y:0,z:-1});
                const upward=-thrustAxis.z*motorThrust;
                const sideways=Math.hypot(thrustAxis.x,thrustAxis.y)*motorThrust;
                const resistance=Math.max(0,g-upward)*config.collisionResponse.friction+.5;
                const contactNormal=Number.isFinite(floor)?
                    collisionResponse.terrainNormal({...position,height},renderedHeight,move,
                        config.collisionResponse.terrainProbeMeters):null;
                const supported=contactNormal&&contactNormal.up>=
                    (config.collisionResponse.assistedLanding?Math.cos(75*rad):.7);
                if(supported&&Math.abs(separation)<.08&&
                    upward<=g+.35&&sideways<=resistance){
                    velocity={north:0,east:0,up:0};
                    rates={x:0,y:0,z:0};rotationTorque=rotationalDynamics.initialState();
                    height=floor+.501;ground=floor;
                    terrainVerification={state:'complete',samples:1,missingSamples:0,
                        unverifiedDistanceMeters:terrainVerification.unverifiedDistanceMeters};
                    lastCollision={type:'terrain',mode:'rest',normal:contactNormal,uncertain:false};
                    return {contact:true,message:'Terrain contact: rest'};
                }
                groundContact=false;
            }
            const origin={...position,height},horizontal=Math.hypot(travel.north,travel.east);
            const target=horizontal===0?position:proposed;
            const destination={...target,height:height+travel.up};
            let samples=1,missingSamples=Number(!Number.isFinite(floor)),unverifiedMeters=0;
            const hitModel=modeledCollision(origin,destination);
            const hitTerrain=terrainCollision?.(origin,destination);
            const at=t=>t===1?destination:({...horizontal===0?position:move(position,travel.north*t,travel.east*t),height:height+travel.up*t});
            function result(contact,message){
                terrainVerification={state:missingSamples===0?'complete':missingSamples===samples?'unavailable':'partial',
                    samples,missingSamples,unverifiedDistanceMeters:terrainVerification.unverifiedDistanceMeters+unverifiedMeters};
                return {contact,message};
            }
            function stopAt(message,kind=null,evidence=null){groundContact=false;brake();lastCollision={mode:'hard-stop',reason:message};return {...result(true,message),contactKind:kind,contactEvidence:evidence};}
            function applyImpact(normal,kind,fraction,contactHeight){
                const resolved=collisionResponse.resolve(velocity,normal,config.collisionResponse,
                    {allowRest:kind==='terrain'});
                let safe=clamp(fraction,0,1);
                // Never advance beyond an intersecting sweep. Distances are
                // backed off by 1 cm so float error cannot embed a rotor.
                const length=Math.hypot(travel.north,travel.east,travel.up);
                safe=Math.max(0,safe-.01/Math.max(length,.01));
                const candidate=at(safe);
                if(!valid(candidate))return stopAt('Supported latitude limit reached');
                const checkedHeight=renderedHeight(candidate);
                if(Number.isFinite(checkedHeight)&&candidate.height<checkedHeight+.5){
                    return stopAt('Contact position unverified: movement stopped');
                }
                position={latitude:candidate.latitude,longitude:candidate.longitude};height=candidate.height;
                ground=Number.isFinite(checkedHeight)?checkedHeight:null;
                lastCollision={type:kind,mode:resolved.mode,normal:resolved.normal,
                    normalSpeedMs:resolved.normalSpeedMs??null,uncertain:!resolved.normal};
                if(resolved.mode==='hard-stop')brake();
                else if(resolved.mode==='rest'&&kind==='terrain'){
                    brake();groundContact=true;
                    // Keep exactly the known contact clearance, not the small
                    // sweep backoff gap that would cause repeated micro-impacts.
                    if(Number.isFinite(ground))height=ground+.501;
                }else velocity=resolved.velocity;
                // Allow bounded residual tangential motion in this substep.
                // Terrain-following uses confirmed, finite heights along the
                // candidate straight segment, then rechecks original sweeps.
                // Only two extra swept queries are needed per gentle impact.
                if(resolved.normal&&resolved.mode!=='hard-stop'&&resolved.mode!=='rest'&&safe<1){
                    const remaining=dt*(1-safe),dn=velocity.north*remaining,
                        de=velocity.east*remaining,du=velocity.up*remaining;
                    if(Math.hypot(dn,de,du)>1e-8){
                        const to=move(position,dn,de);
                        if(valid(to)){
                            const wanted=height+du;
                            const terrainEnd=renderedHeight({...to,height:wanted});
                            let nextHeight=wanted,verified=Number.isFinite(terrainEnd);
                            if(kind==='terrain'&&verified){
                                nextHeight=Math.max(nextHeight,terrainEnd+.501);
                                if(nextHeight-wanted>.25)verified=false;
                            }
                            if(verified){
                                const segments=Math.max(1,Math.min(24,Math.ceil(Math.hypot(dn,de)/.5)));
                                for(let i=1;i<=segments;i++){
                                    const t=i/segments,intermediate=move(position,dn*t,de*t),
                                        z=height+(nextHeight-height)*t;
                                    const h=renderedHeight({...intermediate,height:z});
                                    samples++;
                                    if(!Number.isFinite(h)){
                                        missingSamples++;unverifiedMeters+=Math.hypot(dn,de)/segments;
                                        verified=false;break;
                                    }
                                    if(z<h+.5001){verified=false;break;}
                                }
                            }
                            const end={...to,height:nextHeight};
                            if(verified&&!modeledCollision({...position,height},end)&&
                                !terrainCollision?.({...position,height},end)){
                                position=to;height=nextHeight;ground=terrainEnd;
                            }
                        }
                    }
                }
                return result(true,kind==='terrain'?'Terrain contact: '+resolved.mode:
                    `Simulated ${kind} surface contact: ${resolved.mode}`);
            }
            // Existing model collision interfaces primarily return a boolean
            // or string. Treat these as hard stops: no guessed normal for an
            // approximate 3D envelope, tunnel mesh or bridge support.
            if(hitModel){
                const kind=typeof hitModel==='string'?hitModel:hitModel?.kind??'model';
                const knownNormal=collisionResponse.unitNormal(hitModel?.normal);
                if(!knownNormal||config.collisionResponse.mode==='hard-stop')
                    return stopAt(kind==='model'?'Approximate rendered 3D surface contact: movement stopped (not surveyed)':
                        `Simulated ${kind} surface contact: movement stopped`,kind,hitModel?.contactEvidence);
                // Optional future geometric contact provider can supply a
                // trustworthy first-hit fraction. Otherwise conservatively
                // bisect existing swept collision to a safe pre-contact pose.
                let fraction=Number.isFinite(hitModel.fraction)?clamp(hitModel.fraction,0,1):1;
                // A supplied first-hit fraction is only an estimate until the
                // source sweep verifies a backed-off pose is clear.
                const length=Math.hypot(travel.north,travel.east,travel.up);
                const check=Math.max(0,fraction-.02/Math.max(length,.02));
                if(!Number.isFinite(hitModel.fraction)||modeledCollision(origin,at(check))){
                    let lo=0,hi=fraction;
                    for(let i=0;i<10;i++){
                        const middle=(lo+hi)/2;
                        if(modeledCollision(origin,at(middle)))hi=middle;else lo=middle;
                    }
                    fraction=lo;
                }
                return applyImpact(knownNormal,kind,fraction,null);
            }
            // Preserve the legacy <=0.5 m horizontal sampling resolution.
            // Unlike a vertical-only endpoint test, altitude is also divided
            // into bounded increments for steep high-speed descent.
            const steps=Math.max(1,Math.ceil(horizontal/.5),Math.ceil(Math.abs(travel.up)/2));
            let lastSafe=0,previousTerrain=Number.isFinite(floor)?floor:null;
            for(let i=1;i<=steps;i++){
                const t=i/steps,point=at(t);
                if(!valid(point))return stopAt('Supported latitude limit reached');
                const h=renderedHeight(point);
                samples++;
                if(!Number.isFinite(h)){
                    missingSamples++;unverifiedMeters+=horizontal/steps;continue;
                }
                if(point.height<h+.5){
                    if(onSurfaceDiscontinuity({position:{latitude:point.latitude,longitude:point.longitude},
                        height:point.height,previousGround:previousTerrain,nextGround:h}))
                        return stopAt('Tunnel continuation loading: movement paused');
                    let safe=lastSafe,low=lastSafe,high=t;
                    // Refine only inside an interval whose starting height is
                    // verified. Missing samples cannot be treated as clear.
                    if(lastSafe>0||Number.isFinite(floor)){
                        for(let j=0;j<8;j++){
                            const mid=(low+high)/2,sample=at(mid);
                            const terrain=renderedHeight(sample);
                            if(!Number.isFinite(terrain))break;
                            if(sample.height>=terrain+.5+.001)low=mid;else high=mid;
                        }
                        safe=low;
                    }
                    const normal=collisionResponse.terrainNormal(point,renderedHeight,move,config.collisionResponse.terrainProbeMeters);
                    return applyImpact(normal,'terrain',safe,h);
                }
                previousTerrain=h;lastSafe=t;
            }
            if(hitTerrain)return stopAt('Terrain contact: movement stopped (normal unavailable)','terrain');
            position={latitude:target.latitude,longitude:target.longitude};height=destination.height;
            ground=previousTerrain;lastCollision=null;groundContact=false;
            return result(false,missingSamples?'Terrain collision unverified: tiles still loading':null);
        }
        function calculateTravel(dt,controlled,fs){
            return config.physicsModel==='advanced'&&(controlled||config.flightMode==='gps'||benchmarkGuidance)?advancedAssistedStep(dt,controlled?fs:null):
                controlled?legacyAutomatedStep(dt,fs):config.flightMode==='gps'?gpsStep(dt):fpvStep(dt);
        }
        function stepCore(seconds){
            if(!active||playback||benchmarkV2?.terminalStep!=null)return;
            if(!isTerrainReady()){stop('Terrain unavailable; returned to globe view');return;}
            if(benchmarkScript&&Number.isFinite(seconds)&&seconds>0&&!paused){
                const t=benchmarkSteps++/config.physicsStepHz,section=Math.floor(t/4)%6;
                if(targetedBenchmark()){benchmarkInputsV2(t,seconds);if(speedBenchmark()&&benchmarkV2?.terminalStep!=null)return;}
                else if(benchmarkScript.script==='acro-stick-six-phases-v1'){
                    let controls=acroBenchmarkInputs[section];
                    // Scenarios use real dynamics, no teleported or injected contact.
                    // The terrain drop deliberately removes lift; the other two
                    // are route-heading approaches, with actual contacts/LoS
                    // reported separately from deterministic step completion.
                    if(benchmarkScript.scenario==='terrain-drop')controls=[0,0,0,0];
                    else if(benchmarkScript.scenario==='model-approach')controls=t<.45?[.55,0,.20,0]:[.58,0,0,0];
                    else if(benchmarkScript.scenario==='ridge-passage')controls=t<.65?[.7,0,.20,0]:t<12?[.65,0,0,0]:[.18,0,0,0];
                    [input.throttle,input.yaw,input.pitch,input.roll]=controls;forward=right=vertical=0;
                }else{const controls=benchmarkInputs[section];forward=controls[0];right=controls[1];vertical=controls[2];}
            }
            const previousGround=ground;
            const floor=renderedHeight({...position,height});
            // A missing synthetic segment can suddenly expose mountain terrain
            // hundreds of metres above the drone. Never teleport the drone to
            // that surface: retain its pose and wait for the next tunnel window.
            if(Number.isFinite(floor)&&height<floor+.5&&onSurfaceDiscontinuity({
                position:{...position},height,previousGround,nextGround:floor})){
                brake();reason='Tunnel continuation loading: movement paused';pose();return;
            }
            ground=Number.isFinite(floor)?floor:null;
            aeroFloor=ground;
            if(ground!=null&&height<ground+.5){height=ground+.5;brake();}
            // Sample deterministic environmental time, not Cesium render time.
            windInfo=sampleWind({...position,agl:ground==null?NaN:height-ground,
                timeSeconds:flightElapsedSeconds});
            const validWind=windInfo?.available&&['north','east','up'].every(k=>Number.isFinite(windInfo[k])&&Math.abs(windInfo[k])<=100);
            wind=validWind?windInfo:{north:0,east:0,up:0};
            if(windInfo?.available&&!validWind)windInfo={enabled:true,available:false,reason:'invalid'};
            if(paused){pose();return;}
            if(!Number.isFinite(seconds)||seconds<=0)return;
            // Integration receives validated elapsed physics time from the selected adapter.
            const dt=seconds;
            flightElapsedSeconds+=dt;
            const desiredHeading=spawn&&position?bearing(position,spawn):null;
            const fs=failsafe.step(dt,controlledRf((benchmarkSteps-1)/config.physicsStepHz),{playback,position,home:spawn,height,homeHeight,
                headingErrorRadians:desiredHeading===null?null:Math.atan2(Math.sin(desiredHeading-heading),Math.cos(desiredHeading-heading)),
                distanceToHome:spawn&&position?distance(spawn,position):null,batteryInsufficient:insufficientRescueBattery()});
            if(benchmarkV2){
                if(fs.phase!==benchmarkV2.lastFailsafePhase){event('failsafe-phase',{phase:fs.phase,controlSource:benchmarkScript.scenario==='rf-regression'?'synthetic-test':'live-rf'});benchmarkV2.lastFailsafePhase=fs.phase;}
                if(benchmarkScript.rfFailsafe&&fs.phase===(benchmarkScript.rfRescue?'rescueHold':'hold')&&fs.observationQuality==='valid'&&Number.isFinite(fs.rcQuality)&&fs.rcQuality<=config.failsafe.lossThreshold){
                    if(['rf-descend','rf-blocked-dwell'].includes(benchmarkV2.stage)){if(!benchmarkV2.liveHold){benchmarkV2.holdPosition={...position,height};benchmarkV2.liveActivationStep=benchmarkSteps;benchmarkV2.liveActivationQuality=fs.rcQuality;
                            const used=fs.activationEvidence,record=benchmarkV2.rfObservationRecords?.get(used?.id);
                            benchmarkV2.rfActivationAttempt={...used,stage:benchmarkV2.stage,step:benchmarkSteps,matchedPublication:!!record};
                            if(record&&used&&!used.manual&&Number.isFinite(used.ageMs)&&used.ageMs>=0&&used.ageMs<5000&&used.quality<=config.failsafe.lossThreshold){
                                const evidence=benchmarkV2.rfEvidence??=[];
                                if(evidence.length===1&&evidence[0].id!==record.id)evidence.push(record);
                                benchmarkV2.rfActivationEvidence={...record,activationStep:benchmarkSteps,activationAgeMs:used.ageMs,activationQuality:used.quality,lossThreshold:used.lossThreshold,lossTimeSeconds:used.lossTimeSeconds,activationDelaySeconds:used.activationDelaySeconds,visibility:used.visibility??record.visibility,clearanceMeters:used.clearanceMeters??record.clearanceMeters,fresnelMarginMeters:used.fresnelMarginMeters??record.fresnelMarginMeters,terrainLossDb:used.terrainLossDb??record.terrainLossDb,linkMarginDb:used.linkMarginDb??record.linkMarginDb,estimatedRxPowerDbm:used.estimatedRxPowerDbm??null,controlLinkSource:used.controlLinkSource??null,authoritative:true};event('rf-activation-evidence',{observationId:record.id,clearanceMeters:record.clearanceMeters});}}benchmarkV2.liveHold=true;}
                    else if(!benchmarkV2.liveHold)benchmarkV2.rfPremature=true;
                }
                if(benchmarkScript.rfRescue&&benchmarkV2.liveHold&&['climb','turn','return','landing','landed'].includes(fs.phase)){
                    benchmarkV2.liveRescuePhases??=[];if(!benchmarkV2.liveRescuePhases.includes(fs.phase))benchmarkV2.liveRescuePhases.push(fs.phase);
                }
                if(benchmarkScript.scenario==='rf-continuous'){
                    const stats=continuity(benchmarkV2),o=linkAssessment?.observation;
                    const age=stats.lastId===o?.id&&stats.lastPublicationStep!==null?Math.max(o.ageMs??Infinity,(benchmarkSteps-stats.lastPublicationStep)*1000/config.physicsStepHz+(stats.lastPublicationAgeMs??0),performance.now()-stats.lastPublicationWallMs+(stats.lastPublicationAgeMs??0)):Infinity;
                    const validRf=o?.quality==='valid'&&!o.manual&&Number.isFinite(o.ageMs)&&o.ageMs>=0&&age<5000&&stats.lastId===o.id&&stats.publications>0;
                    const range=distance(benchmarkV2.geographicRfPlan.pilot,position)*6371008.8/R,band=Math.min(9,Math.floor(range/1000));const bucket=stats.distanceBands[band]??={validSteps:0,invalidSteps:0,maxAgeMs:0};bucket[validRf?'validSteps':'invalidSteps']++;bucket.invalidStreak=validRf?0:(bucket.invalidStreak??0)+1;bucket.maxInvalidSteps=Math.max(bucket.maxInvalidSteps??0,bucket.invalidStreak);if(validRf){bucket.maxAgeMs=Math.max(bucket.maxAgeMs,age);stats.maxAgeMs=Math.max(stats.maxAgeMs,age);}
                    if(validRf){stats.validSteps++;stats.invalidStreak=0;if(stats.invalidSinceWallMs!==null){stats.maxInvalidWallMs=Math.max(stats.maxInvalidWallMs,performance.now()-stats.invalidSinceWallMs);stats.invalidSinceWallMs=null;}}else{stats.invalidSteps++;stats.invalidStreak++;stats.maxInvalidSteps=Math.max(stats.maxInvalidSteps,stats.invalidStreak);stats.invalidSinceWallMs??=performance.now();}
                }
                if(benchmarkScript.rfFailsafe&&benchmarkV2.rfActivationEvidence&&benchmarkV2.rfEvidence?.length>=2&&!benchmarkV2.rfPremature&&(!benchmarkScript.rfRescue||benchmarkV2.liveRescuePhases?.includes('climb'))){
                    benchmarkV2.terminalStep=benchmarkSteps;benchmarkV2.terminalReason=benchmarkScript.rfRescue?'rf-rescue-activated':'rf-hold-activated';
                }
                if(benchmarkScript.scenario==='rf-regression'){
                    const t=(benchmarkSteps-1)/config.physicsStepHz;
                    if(fs.active&&t<5.5)benchmarkV2.rfPremature=true;
                    if(fs.active&&t>=5.5&&t<9)benchmarkV2.rfActivated=true;
                    if(benchmarkV2.rfActivated&&t>=9&&fs.phase==='normal')benchmarkV2.rfRecovered=true;
                }
            }
            if(fs.phase==='landed'){
                groundContact=false;brake();
                if(config.physicsModel==='advanced'){
                    // Terminal simulated touchdown disarms the advanced
                    // propulsion state; do not leave a fictional hover motor.
                    motorThrust=0;descentEffects=null;propulsionState=propulsion?.reset(0)??null;
                    propulsionElectrical=null;throttle=config.flightMode==='acro'?0:-1;
                    if(flightControl)flightControl={...flightControl,phase:'landed',
                        motorCommand:0,deliveredThrustAcceleration:0};
                }
                reason='GPS Rescue: simulated landing complete';pose();return;
            }
            const controlled=fs.active;if(benchmarkScript&&controlled)benchmarkFailsafe++;
            if(controlled&&!wasFailsafeControlled)clearKeys();
            if(!controlled&&wasFailsafeControlled)gpsHeadingTarget=heading;
            wasFailsafeControlled=controlled;
            const travel=detailedPhysics?measurePhysicsPhase('flightForces',()=>calculateTravel(dt,controlled,fs)):calculateTravel(dt,controlled,fs);
            if(config.physicsModel==='legacy'||!controlled&&config.flightMode!=='gps')flightControl=null;
            const proposed=move(position,travel.north,travel.east),availability=collisionAvailability({...position,height},{...proposed,height:height+travel.up});
            if(availability?.ready===false){if(benchmarkScript)benchmarkBlocked++;brake();reason='Scenery collision geometry unavailable: movement paused'+(availability.message?' · '+availability.message:'');pose();return;}
            // Consume simulated energy only after collision/terrain checks below.
            if(config.physicsModel==='advanced'){
                const testOrigin=benchmarkV2?.target?{...position,height}:null;
                const testDestination=testOrigin?{...proposed,height:height+travel.up}:null;
                const preImpactSpeed=speedBenchmark()?Math.hypot(velocity.north,velocity.east,velocity.up):null,preImpactHorizontal=speedBenchmark()?Math.hypot(velocity.north,velocity.east):null;
                const outcome=detailedPhysics?measurePhysicsPhase('advancedCollisionTravel',()=>advancedCollisionTravel(travel,dt,floor,proposed)):advancedCollisionTravel(travel,dt,floor,proposed);
                if(benchmarkScript&&outcome.contact){benchmarkContacts++;const kind=outcome.contactKind??lastCollision?.type;if(kind==='terrain')benchmarkTerrainContacts++;else if(kind)benchmarkModelContacts++;
                    if(benchmarkV2){
                        const target=benchmarkV2.target;
                        if(kind==='obstacle'&&target&&benchmarkV2.stage==='target-final'&&testOrigin){
                            const contact=benchmarkTargetContact?.(testOrigin,testDestination,target);
                            benchmarkV2.targetContactEvidence=contact??null;
                            if(contact?contact.verified:benchmarkTargetCollision(testOrigin,testDestination,target))benchmarkV2.targetContactSteps++;
                        }
                        if(benchmarkV2.lastContact!==kind)event('contact',{kind:kind??'unknown',targetContact:benchmarkV2.targetContactSteps>0});
                        benchmarkV2.lastContact=kind;
                        if(speedBenchmark()){
                            const stats=benchmarkV2.speedTest;
                            stats.impactSpeedMs=preImpactSpeed;stats.impactHorizontalMs=preImpactHorizontal;
                            const actual=outcome.contactEvidence??{source:kind??'unknown'};
                            const evidence={actual,verified:false};
                            stats.terminalCollisionCounters=benchmarkContactCounters();
                            if(actual.source==='native-ray'&&target?.world&&Array.isArray(actual.point)&&actual.point.length===3&&actual.point.every(Number.isFinite)){
                                evidence.gpuTargetDistanceMeters=Math.hypot(actual.point[0]-target.world.x,actual.point[1]-target.world.y,actual.point[2]-target.world.z);
                                evidence.gpuProximityPlausible=benchmarkV2.stage==='native-final'&&actual.kind===(target.kind==='building'?'buildings':target.kind==='structure'?'structures':null)&&evidence.gpuTargetDistanceMeters<=1.5;
                                evidence.gpuSameTile=actual.key!=null&&actual.key===target.key;
                                // Separate exact CPU witness at the original swept
                                // step, without relabelling a GPU-triggered stop.
                                if(evidence.gpuSameTile&&evidence.gpuProximityPlausible&&testOrigin&&testDestination)evidence.gpuCpuTargetWitness=benchmarkNativeContact(testOrigin,testDestination,target)?.verified===true;
                            }
                            if(nativeContactBenchmark()&&benchmarkV2.stage==='native-final'&&target&&testOrigin&&kind===target.kind&&actual.source==='native-cpu'){
                                evidence.sameTile=typeof actual.key==='string'&&actual.key===target.key;
                                evidence.sameTriangle=evidence.sameTile&&actual.triangle===target.triangle&&actual.signature===target.signature;
                                evidence.centroidDistanceMeters=actual.world&&target.world?Math.hypot(actual.world.x-target.world.x,actual.world.y-target.world.y,actual.world.z-target.world.z):null;
                                evidence.equivalentTriangle=!!(evidence.sameTile&&typeof actual.signature==='string'&&actual.signature.length>0&&actual.signature===target.signature&&Number.isFinite(evidence.centroidDistanceMeters)&&evidence.centroidDistanceMeters<=.02);
                                evidence.adjacentSurface=!evidence.equivalentTriangle&&evidence.sameTile&&testDestination&&benchmarkNativeContact(testOrigin,testDestination,target,actual)?.adjacentSurface===true;
                                evidence.verified=evidence.equivalentTriangle||evidence.adjacentSurface;
                                evidence.identity=evidence.adjacentSurface?'adjacent-coplanar-surface':evidence.equivalentTriangle?(evidence.sameTriangle?'exact-index':'equivalent-geometry'):'different-geometry';
                            }else if(nativeContactBenchmark()&&benchmarkV2.stage==='native-final'&&target?.kind==='bridge'&&kind==='bridge'&&actual.source==='generated-bridge-support'){
                                evidence.sameSupport=actual.key===target.key&&actual.signature===target.signature;evidence.verified=evidence.sameSupport;
                            }
                            benchmarkV2.targetContactEvidence=evidence??null;if(evidence?.verified)benchmarkV2.targetContactSteps++;
                            benchmarkV2.terminalStep=benchmarkSteps;benchmarkV2.terminalReason=evidence?.verified?'native-target-contact':'unexpected-contact';
                            event('speed-test-contact',{kind,impactSpeedMs:preImpactSpeed,impactHorizontalMs:preImpactHorizontal,verified:evidence?.verified===true,actual});
                        }
                        if(['terrain-drop','model-approach'].includes(benchmarkScript.scenario)){
                            benchmarkV2.terminalStep=benchmarkSteps;
                            benchmarkV2.terminalReason=kind==='terrain'&&benchmarkScript.scenario==='terrain-drop'?'terrain-contact':benchmarkV2.targetContactSteps>0?'target-contact':'unexpected-contact';
                            event('collision-event-ended',{reason:benchmarkV2.terminalReason});
                        }
                    }
                }else if(benchmarkV2)benchmarkV2.lastContact=null;
                reason=outcome.message;
            }else{
            let horizontal=Math.hypot(travel.north,travel.east);
            let endpoint=horizontal===0?position:move(position,travel.north,travel.east);
            const modeledContact=modeledCollision({...position,height},{...endpoint,height:height+travel.up});
            const resolvedMesh=modeledContact?.kind==='scenery'&&modeledContact.independent===true&&Number.isFinite(modeledContact.fraction);
            if(resolvedMesh){
                const length=Math.hypot(travel.north,travel.east,travel.up),fraction=Math.max(0,Math.min(1,modeledContact.fraction)-.01/Math.max(.01,length));
                travel.north*=fraction;travel.east*=fraction;travel.up*=fraction;
                horizontal=Math.hypot(travel.north,travel.east);endpoint=horizontal===0?position:move(position,travel.north,travel.east);
            }
            if(modeledContact&&!resolvedMesh){
                brake();reason=modeledContact==='bridge' ? 'Simulated bridge or support surface contact: movement stopped' :
                    modeledContact==='model' ? 'Approximate rendered 3D surface contact: movement stopped (not surveyed)' :
                    modeledContact==='building' ? 'Simulated building surface contact: movement stopped' :
                    modeledContact==='structure' ? 'Simulated structure surface contact: movement stopped' :
                    modeledContact?.kind==='scenery' ? 'Simulated scenery surface contact: movement stopped' :
                    'Simulated tunnel surface contact: movement stopped';pose();return;
            }
            if(terrainCollision?.({...position,height},{...endpoint,height:height+travel.up})){
                brake();reason='Terrain contact: movement stopped';pose();return;
            }
            const steps=Math.max(1,Math.ceil(horizontal/.5));
            let next=null,nextHeight=height,nextGround=null,contact=false,waitingForTunnel=false;
            let missingSamples=Number(!Number.isFinite(floor)),unverifiedMeters=0;
            for(let i=1;i<=steps;i++){
                const fraction=i/steps,p=i===steps?endpoint:move(position,travel.north*fraction,travel.east*fraction);
                if(!valid(p)){brake();reason='Supported latitude limit reached';pose();return;}
                // A missing rendered tile is UNKNOWN, not a solid obstacle or
                // evidence of clear terrain. Keep the regular mesh/model ray
                // collisions, check every available terrain sample and expose
                // unverified travel to the pilot. No height is extrapolated.
                const z=height+travel.up*fraction;
                const h=p===position?floor:renderedHeight({...p,height:z});
                if(!Number.isFinite(h)){
                    missingSamples++;
                    unverifiedMeters+=horizontal/steps;
                    next=p;nextHeight=z;nextGround=null;
                    continue;
                }
                if(z<h+.5){
                    if(onSurfaceDiscontinuity({position:{...p},height:z,
                        previousGround:nextGround??floor,nextGround:h})){
                        waitingForTunnel=true;contact=true;break;
                    }
                    if(horizontal<.001){next=p;nextHeight=h+.5;nextGround=h;}
                    contact=true;break;
                }
                next=p;nextHeight=z;nextGround=h;
            }
            if(next){position=next;height=nextHeight;ground=nextGround;}
            terrainVerification={state:missingSamples===0?'complete':missingSamples===steps+1?'unavailable':'partial',
                samples:steps+1,missingSamples,
                unverifiedDistanceMeters:terrainVerification.unverifiedDistanceMeters+unverifiedMeters};
            if(contact){brake();reason=waitingForTunnel ?
                'Tunnel continuation loading: movement paused':
                'Terrain contact: movement stopped';}
            else if(resolvedMesh){brake();reason='Simulated scenery surface contact: movement stopped';}
            else reason=missingSamples?'Terrain collision unverified: tiles still loading':null;
            }
            if(battery){
                // Use horizontal air-relative speed for the speed/load proxy.
                // A zero-throttle dive must not drain the pack as if its falling
                // velocity were powered flight. Advanced GPS/Rescue supplies
                // actual motor electrical output; Legacy keeps its proxy.
                const horizontalAirSpeed=Math.hypot(velocity.north-wind.north,velocity.east-wind.east);
                const physicalPowered=config.physicsModel==='advanced'&&(controlled||config.flightMode==='gps');
                const thrustG=physicalPowered?Math.max(0,motorThrust/g):controlled||config.flightMode==='gps'?null:
                    config.flightMode==='acro'?Math.max(0,motorThrust/g):
                    Math.max(0,1+throttle*(throttle>=0?config.acceleration/g:1));
                const modeledPower=propulsion?propulsionState?.propulsionPowerWatts:null;
                battery.tick(dt,horizontalAirSpeed,velocity.up,
                    thrustG===null?null:{thrustToWeight:thrustG,
                        ...(Number.isFinite(modeledPower)?{propulsionPowerWatts:modeledPower,
                            ...(propulsionElectrical?{electricalResult:propulsionElectrical}:{})}:{})});
            }
            pose();
        }
        function tick(seconds){
            if(!active||playback)return;
            detailedPhysics=!!measurePhysicsPhase&&profilePhysics();
            const scoped=config.physicsModel==='advanced';
            if(scoped)beginPhysicsFrame();
            try{
                if(paused){runtime?.discardBacklog();stepCore(seconds);return;}
                if(!runtime){stepCore(seconds);return;}
                deferPose=config.physicsModel==='advanced';
                runtime.advance(seconds,benchmarkScript?Math.max(0,benchmarkScript.steps-benchmarkSteps):Infinity,()=>benchmarkV2?.terminalStep==null);
            }finally{deferPose=false;detailedPhysics=false;if(scoped)endPhysicsFrame();}
        }
        async function reset(signal){
            if(!active||!spawn)return {};
            return start({...spawn,...config},signal??new AbortController().signal);
        }
        function compactSpeedPlan(plan){
            if(!plan?.terrainFollowing)return plan??null;
            // Coordinates are defined by the versioned heading, origin and fixed
            // course generator. Preserve exact provider heights in order without
            // transferring 138 repeated coordinate objects per endpoint.
            const {probes,...summary}=plan;
            return {...summary,probeSchema:1,origin:{latitude:spawn.latitude,longitude:spawn.longitude},probeHeights:probes.map(p=>p.height)};
        }
        return {start,stop,reset,tick,status,isSpeedBenchmark:speedBenchmark,benchmarkStatus:(detail=false)=>benchmarkScript?{script:benchmarkScript.script??'gps-stick-six-phases-v1',scenario:benchmarkScript.scenario??'maneuvers',steps:benchmarkSteps,targetSteps:benchmarkScript.steps,contacts:benchmarkContacts,terrainContactSteps:benchmarkTerrainContacts,modelContactSteps:benchmarkModelContacts,blockedSteps:benchmarkBlocked,failsafeSteps:benchmarkFailsafe,position:position&&{...position},height,heading,speed:Math.hypot(velocity.north,velocity.east,velocity.up),collision:lastCollision?.type??null,...(benchmarkV2?{
                ...(detail?{initial:benchmarkV2.initial,simulationConfiguration:benchmarkV2.configuration,events:benchmarkV2.events}:{}),stage:benchmarkV2.stage,
                ...(detail?{target:benchmarkV2.target,targetContactEvidence:benchmarkV2.targetContactEvidence??null,rfFixture:benchmarkV2.rfFixture??null}:{}),targetContactSteps:benchmarkV2.targetContactSteps,terminalStep:benchmarkV2.terminalStep,terminalReason:benchmarkV2.terminalReason,
                measurementKind:['terrain-drop','model-approach'].includes(benchmarkScript.scenario)||nativeContactBenchmark()?'collision-event':courseBenchmark()?'speed-course':benchmarkScript.rfFailsafe?'rf-event':benchmarkScript.scenario==='rf-continuous'?'rf-continuous':'sustained-flight',
                portableRfHint:benchmarkV2.portableRfHint??null,rfActivationAttempt:benchmarkV2.rfActivationAttempt??null,rfPublicationEvidence:benchmarkV2.rfEvidence??[],rfActivationEvidence:benchmarkV2.rfActivationEvidence??null,rfContinuity:benchmarkV2.rfContinuity?{...benchmarkV2.rfContinuity,maxInvalidWallMs:Math.max(benchmarkV2.rfContinuity.maxInvalidWallMs,benchmarkV2.rfContinuity.invalidSinceWallMs===null?0:performance.now()-benchmarkV2.rfContinuity.invalidSinceWallMs)}:null,
                geographicRfPlan:detail?benchmarkV2.geographicRfPlan:benchmarkV2.geographicRfPlan&&{point:benchmarkV2.geographicRfPlan.point,clearPoint:benchmarkV2.geographicRfPlan.clearPoint,transition:benchmarkV2.geographicRfPlan.transition,antennaHeight:benchmarkV2.geographicRfPlan.antennaHeight,pilot:benchmarkV2.geographicRfPlan.pilot,rangeMeters:benchmarkV2.geographicRfPlan.rangeMeters,plannedRangeMeters:benchmarkV2.geographicRfPlan.plannedRangeMeters??benchmarkV2.geographicRfPlan.rangeMeters,planningVersion:benchmarkV2.geographicRfPlan.planningVersion??1,altitudeEnvelopeFingerprint:benchmarkV2.geographicRfPlan.altitudeEnvelope?.reduce((h,v)=>Math.imul(h^Math.round(v*100),16777619)>>>0,2166136261)??null,clearHeight:benchmarkV2.geographicRfPlan.clearHeight,blockedHeight:benchmarkV2.geographicRfPlan.blockedHeight,pilotGround:benchmarkV2.geographicRfPlan.pilotGround,aircraftGround:benchmarkV2.geographicRfPlan.aircraftGround,plannedSeconds:benchmarkV2.geographicRfPlan.plannedSeconds},rfPlanning:benchmarkV2.rfPlanning??null,
                ...(detail?{approachPlan:benchmarkV2.approachPlan,speedPlan:compactSpeedPlan(benchmarkV2.speedPlan)}:{}),speedTest:benchmarkV2.speedTest?{...benchmarkV2.speedTest,rfEvidence:detail?benchmarkV2.speedTest.rfEvidence:undefined}:null,
                probeMode:benchmarkScript.scenario==='speed-probe-control'?'disabled':config.modelProbes,
                courseMotionVerified:courseMotionVerified(),
                speedScenarioVerified:speedBenchmark()&&benchmarkBlocked===0&&benchmarkFailsafe===0&&benchmarkV2.speedTest.rfPublications>0&&(courseBenchmark()?courseMotionVerified():benchmarkV2.terminalReason==='native-target-contact'&&(fastContactBenchmark()?benchmarkV2.speedTest.impactHorizontalMs>=49:verticalContactBenchmark()?benchmarkV2.speedTest.impactSpeedMs>=1&&benchmarkV2.speedTest.impactSpeedMs<=4:benchmarkV2.speedTest.impactHorizontalMs>=1&&benchmarkV2.speedTest.impactHorizontalMs<=4)),completedManeuvers:benchmarkV2.completed,
                minimumAgl:benchmarkV2.minimumAgl,peakAgl:benchmarkV2.peakAgl,maneuverSteps:benchmarkV2.maneuverSteps,interruptedManeuvers:benchmarkV2.interruptedManeuvers,
                maneuversVerified:['roll','flip','dive','direction-change'].every(m=>benchmarkV2.completed.includes(m))&&benchmarkContacts===0&&benchmarkFailsafe===0&&benchmarkBlocked===0,
                liveFailsafeHoldVerified:benchmarkScript.rfFailsafe===true&&!benchmarkScript.rfRescue&&benchmarkV2.liveHold===true&&!benchmarkV2.rfPremature&&benchmarkContacts===0&&benchmarkBlocked===0,
                liveRescueActivationVerified:benchmarkScript.rfRescue===true&&benchmarkV2.liveHold===true&&!benchmarkV2.rfPremature&&benchmarkV2.liveRescuePhases?.includes('climb')===true&&benchmarkContacts===0&&benchmarkBlocked===0,
                ...(detail?{liveActivationStep:benchmarkV2.liveActivationStep??null,liveActivationQuality:benchmarkV2.liveActivationQuality??null,liveRescuePhases:benchmarkV2.liveRescuePhases??[],benchmarkHome:spawn&&{...spawn,height:homeHeight}}:{}),
                controlledRfVerified:benchmarkScript.scenario==='rf-regression'&&benchmarkV2.rfActivated&&!benchmarkV2.rfPremature&&benchmarkV2.rfRecovered&&failsafe.status().phase==='normal',
                ...(detail?{finalAttitude:{...q},finalVelocity:{...velocity},finalRates:{...rates},finalWind:windInfo}: {})}:{})}:null,playbackPose,playbackEnd,enterTunnel,get active(){return active;},get pending(){return pending;},get flightId(){return operation;},get benchmarkStageName(){return benchmarkV2?.stage??null;},
            // Maintain bounded spatial probe admission during a slow high-clearance
            // reversal; ordinary limited cadence still requires real speed.
            get highClearanceDepthScope(){
                return active&&!paused&&Number.isFinite(ground)&&Number.isFinite(height)&&height-ground>=100&&
                    Number.isFinite(velocity.up)&&velocity.up>=-5;
            },
            get modelProbeScopeEnabled(){return config.modelProbes==='limited'&&active&&!paused&&
                Number.isFinite(ground)&&Number.isFinite(height)&&height-ground>=80&&Number.isFinite(velocity.up)&&velocity.up>=-5;},
            get modelProbePolicy(){
                if(targetedBenchmark()&&benchmarkScript.scenario==='speed-probe-control')return 'disabled';
                return config.modelProbes==='limited'&&active&&!paused&&Number.isFinite(ground)&&height-ground>=80&&
                    velocity.up>=-5&&Math.hypot(velocity.north,velocity.east)>=30?'limited':'standard';
            },
            get benchmarkStep(){return benchmarkScript?benchmarkSteps:null;},get currentGraphicsProfile(){return config.graphicsProfile;},get horizontalVelocity(){return {east:velocity.east,north:velocity.north};},get position(){return position&&{...position};},get paused(){return paused;},get flightMode(){return config.flightMode;},
            get controller(){return config.controller;},
            controllerSettings(value){
                config={...config,controller:controller.configuration(value)};clearKeys();
                if(active){pose();publish();}
            },
            hudStyle(style){
                if(!['goggles','betaflight'].includes(style))throw new Error('Unknown flight HUD style');
                config={...config,hudStyle:style};if(active){pose();publish();}
            },
            failsafeSettings(value){
                config={...config,failsafe:failsafeModule.configuration(value)};
                failsafe.setConfiguration(config.failsafe);clearKeys();if(active){pose();publish();}
            },
            linkAssessment(value,publication){linkAssessment=value??null;recordBenchmarkRadio(value,publication);},
            clearBenchmarkPlans,setPortableRfHints,
            resumeAfterFailsafe(){if(failsafe.recover(linkAssessment)){clearKeys();gpsHeadingTarget=heading;if(active){pose();publish();}return true;}return false;},
            signalHudSettings(value){
                config={...config,signalHud:signalHud.settings(value)};if(active){pose();publish();}
            },
            batteryHud({enabled,showCell,low,critical,useChemistryThresholds}){
                const next={...config,batteryUseChemistryThresholds:useChemistryThresholds??config.batteryUseChemistryThresholds,showBatteryVoltage:enabled,showBatteryCellVoltage:showCell,
                    lowBatteryCellVoltage:low,criticalBatteryCellVoltage:critical};
                parameters(next);config=next;if(active){pose();publish();}
            },
            showCoordinates(value){
                if(typeof value!=='boolean')throw new Error('Invalid HUD coordinate visibility');
                config={...config,showCoordinates:value};if(active){pose();publish();}
            },
            streaming(value){
                if(benchmarkScript)return;
                const next={...config,...streamingOptions({...config,...value})};
                if(active)applyGraphics?.(next.graphicsProfile,next.renderScale,next);
                config=next;if(active)publish();
            },
            msaaMode(value){
                value=validateMsaa(value);
                if(active)applyMsaa?.(config.graphicsProfile,value);
                config={...config,msaaMode:value};if(active)publish();
            },
            graphicsProfile(profile){
                if(!['quality','balanced','performance','compatibility'].includes(profile))throw new Error('Unknown flight graphics profile');
                if(active)applyGraphics?.(profile,config.renderScale,config);
                config={...config,graphicsProfile:profile};if(active)publish();
            },
            cameraFov(degrees){
                if(!Number.isFinite(degrees)||degrees<50||degrees>140)throw new Error('Invalid camera FOV');
                config={...config,cameraFovDegrees:degrees};
                if(active){pose();publish();}
            },
            cameraTilt(degrees){
                if(!Number.isFinite(degrees)||degrees<0||degrees>80)throw new Error('Invalid camera tilt');
                config={...config,cameraTiltDegrees:degrees};
                if(active){pose();publish();}
            },
            reconfigure(command,signal){if(!active||!spawn)throw new Error('No active simulation');return start({...command,...spawn},signal);},
            look(dx,dy){if(active&&!playback&&!failsafe.status().active&&config.flightMode==='gps'&&Number.isFinite(dx)&&Number.isFinite(dy)){
                if(config.physicsModel==='advanced')gpsHeadingTarget=wrap(gpsHeadingTarget+dx*.004);
                else {heading=wrap(heading+dx*.004);pitch=clamp(pitch-dy*.004,-85*rad,85*rad);}}},
            key(key,down){if(playback)return;
                if(failsafe.status().active){if(down&&['w','a','s','d','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','i','j','k','l','e','q'].includes(key)&&failsafe.recover(linkAssessment)){
                    clearKeys();gpsHeadingTarget=heading;keys.add(key);pose();publish();}return;}
                if(down&&active)keys.add(key);else keys.delete(key);},
            stick(f,r){if(playback||!Number.isFinite(f)||!Number.isFinite(r))return;
                if(failsafe.status().active){if(Math.max(Math.abs(f),Math.abs(r))<.3||!failsafe.recover(linkAssessment))return;clearKeys();gpsHeadingTarget=heading;}
                forward=clamp(f,-1,1);right=clamp(r,-1,1);},
            flightInput(frame){if(!active||playback||!frame||
                ![frame.throttle,frame.yaw,frame.pitch,frame.roll].every(Number.isFinite))return;
                if(failsafe.status().active){
                    // As in Betaflight, recover only after a sustained RC link AND
                    // deliberate yaw/pitch/roll movement, not an idle throttle.
                    if(Math.max(Math.abs(frame.yaw),Math.abs(frame.pitch),Math.abs(frame.roll))<.3||
                        !failsafe.recover(linkAssessment))return;
                    clearKeys();gpsHeadingTarget=heading;
                }
                input.throttle=clamp(frame.throttle,-1,1);input.yaw=clamp(frame.yaw,-1,1);
                input.pitch=clamp(frame.pitch,-1,1);input.roll=clamp(frame.roll,-1,1);},
            vertical(v){if(playback||!Number.isFinite(v))return;
                if(failsafe.status().active){if(Math.abs(v)<.3||!failsafe.recover(linkAssessment))return;clearKeys();gpsHeadingTarget=heading;}
                vertical=clamp(v,-1,1);},
            pause(value){if(!playback&&paused!==value&&active){runtime?.discardBacklog();paused=value;clearKeys();brake();reason=value?'Paused: tap the view to resume':null;pose();publish();}},
            clearKeys};
    }
    return {createSimulator,parameters,distance,bearing,rateCommand};
});
