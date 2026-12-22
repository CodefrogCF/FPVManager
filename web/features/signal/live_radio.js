(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./rf_estimation.js'):root.FPVRfEstimation,typeof module==='object'&&module.exports?require('./live_terrain_tile_cache.js'):root.FPVLiveTerrainTileCache);if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVLiveRadio=api;})(typeof globalThis!=='undefined'?globalThis:this,function(rfEstimation,terrainTiles){
    // Raw Window timers throw "Illegal invocation" when called as facade methods.
    function create({C,viewer,terrain,ready,emit,layer,doc,language,onAssessmentChange=()=>{},clock=()=>performance.now(),wallClock=()=>Date.now(),
        sceneryPath=null,nativeRfShadow=null,sceneryRevision=()=>0,sceneryPose=p=>p,recordSceneryWork=()=>{},canPrefetch=()=>true,canWarmMotionTile=()=>false,sampleTimeoutMs=12000,timers={setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)}}){
        const cache=new Map(),tileCache=terrainTiles.create({C,clock,capacity:256,immutableTtlMs:300000,tileTimeoutMs:Math.min(sampleTimeoutMs,3500),timers}),latencies=[];
        let sequence=0,completed=0,failures=0,lastError=null,lastSample=null,lastSampleId=0,sampledProvider=null;
        let lastValidAt=-Infinity,observationId=null,observationQuality='unknown',observationError=null,observationReason=null;
        let diagnosticsEnabled=false,remoteDiagnostics={},lastDistance=null,latestAnalysisGeneration=-1;
        let epoch=0,busy=null,enabled=false,showPath=true,showMarker=true,useSpawn=true,last=-Infinity,lastMode=null,flightId=-1,active=false,paused=false,revision=0,disposed=false,expiry=null,resultAt=-Infinity;
        const badge=doc.getElementById('hud-live-radio'),toggle=doc.getElementById('flight-radio-enabled'),details=doc.getElementById('flight-radio-status');
        const names={unknown:'LOS: ?',obstructed:'LOS: obstruction',fresnelIntrusion:'LOS: Fresnel',noSampledObstruction:'LOS: sampled'};
        const translate=source=>language?.translate(source)??source;
        let detailMessage='Aus',rfSettings=rfEstimation.configuration();
        let stationKey='',quiescent=false;
        let geometryPilot=null,stationPosition=null,previousPose=null,latestPose=null,prefetchController=null,lastPrefetch=-Infinity;
        let lastSampleLatency=100,telemetrySent=0,telemetryCoalesced=0,fastPoseUpdates=0;
        const sampleHistory=[],requestOutcomes={success:0,timeout:0,superseded:0,pending:0,error:0};
        let latestRequestId=-1;
        // Finish a captured ray between incoming position publications. These
        // are additional slices of the SAME observation, not new measurements.
        const continuationDelayMs=16,continuationMaxMs=160,continuationMaxSlices=8,continuationMaxDriftM=10;
        let continuation=null,currentPose=null;
        let sceneryEvaluations=0,sceneryIncompleteEvaluations=0,nativeRfEvidence=null,nativeRfEvaluations=0,nativeRfCrossings=0,nativeRfPending=null,nativeRfSkipped=0;
        function cancelNativeRf(){if(nativeRfPending){timers.clearTimeout(nativeRfPending.timer);nativeRfPending=null;nativeRfSkipped++;}}
        function scheduleNativeRf(c){
            cancelNativeRf();nativeRfEvidence=null;
            if(!nativeRfShadow||c.state==='unknown'||!c.pilot||!c.rays?.[0]||![c.pilot.height,c.rays[0].height].every(Number.isFinite))return;
            const pending={revision:c.revision,flightId:c.flightId,expiresAtMs:c.expiresAtMs,from:{...c.pilot},to:{...c.rays[0]},epoch,geometry:sceneryRevision()};nativeRfPending=pending;
            pending.timer=timers.setTimeout(()=>{
                if(nativeRfPending!==pending)return;nativeRfPending=null;
                if(disposed||quiescent||!enabled||!active||paused||revision!==pending.revision||flightId!==pending.flightId||epoch!==pending.epoch||sceneryRevision()!==pending.geometry||wallClock()>=pending.expiresAtMs){nativeRfSkipped++;return;}
                try{const report=nativeRfShadow(pending.from,pending.to);if(report){nativeRfEvidence=report;nativeRfEvaluations++;if(report.crossing)nativeRfCrossings++;}}catch(_){nativeRfEvidence={complete:false,state:'error',crossing:false};}
            },0);
        }
        const continuationStats={started:0,slices:0,completed:0,cancelled:0,budgetExhausted:0,driftRejected:0};
        function cancelContinuation(){if(!continuation)return;timers.clearTimeout(continuation.timer);continuation=null;continuationStats.cancelled++;}
        function poseMatches(ray){
            if(!currentPose||clock()-currentPose.at>750||![ray?.longitude,ray?.latitude,ray?.height].every(Number.isFinite))return false;
            // Regional native heights must be compared in the ray's datum.
            let pose;try{pose=sceneryPose(currentPose);}catch(_){return false;}
            if(!pose||![pose.longitude,pose.latitude,pose.height].every(Number.isFinite))return false;
            const lon=((pose.longitude-ray.longitude+540)%360)-180;
            return Math.hypot(lon*Math.cos((pose.latitude+ray.latitude)*Math.PI/360)*111320,
                (pose.latitude-ray.latitude)*111320,pose.height-ray.height)<=continuationMaxDriftM;
        }
        function continueScenery(c,scenery,inputAge,job,drawKey){
            const pending=[scenery?.control,scenery?.video].some(r=>r?.complete===false&&r.pendingTraversals>0);
            if(!pending){if(job){continuation=null;if(scenery?.control.complete&&scenery?.video.complete)continuationStats.completed++;}return;}
            if(!poseMatches(c.rays[0])){if(job)continuation=null;continuationStats.driftRejected++;return;}
            if(disposed||quiescent||!enabled||!active||paused||revision!==c.revision||flightId!==c.flightId)return;
            if(!job){job={command:JSON.parse(JSON.stringify(c)),start:clock(),age:inputAge??0,slices:0,timer:null,geometry:sceneryRevision(),drawKey};continuation=job;continuationStats.started++;}
            if(job.slices>=continuationMaxSlices||clock()-job.start+continuationDelayMs>continuationMaxMs){continuation=null;continuationStats.budgetExhausted++;return;}
            job.timer=timers.setTimeout(()=>{
                if(continuation!==job)return;
                job.timer=null;
                const elapsed=clock()-job.start;
                if(disposed||quiescent||!enabled||!active||paused||revision!==job.command.revision||flightId!==job.command.flightId||
                    wallClock()>=job.command.expiresAtMs||job.age+elapsed>=5000||sceneryRevision()!==job.geometry){cancelContinuation();return;}
                if(elapsed>continuationMaxMs){continuation=null;continuationStats.budgetExhausted++;return;}
                if(!poseMatches(job.command.rays[0])){continuation=null;continuationStats.driftRejected++;return;}
                job.slices++;continuationStats.slices++;
                // Preserve both capture age and expiry, including bridge transit.
                const next={...job.command,observation:{...job.command.observation,ageMs:job.age+elapsed}};
                const started=clock();try{set(next,job);}catch(_){unknown('error','SCENERY_INCOMPLETE');}finally{recordSceneryWork(Math.max(0,clock()-started));}
            },continuationDelayMs);
        }
        function cancelPrefetch(){prefetchController?.abort();prefetchController=null;}
        function resetPrediction(){cancelContinuation();currentPose=null;cancelPrefetch();previousPose=latestPose=null;lastPrefetch=-Infinity;}
        function prefetchNext(){
            if(disposed||quiescent||!enabled||!active||paused||busy||prefetchController||!stationPosition||!previousPose||!latestPose)return;
            const fast=latestPose.speed>=30;
            if(clock()-lastPrefetch<(fast?800:1200))return;
            const single=!canPrefetch();
            if(single&&(!fast||!canWarmMotionTile()))return;
            const provider=terrain.provider;
            if(!provider||provider!==sampledProvider)return;
            const dt=(latestPose.at-previousPose.at)/1000;
            if(dt<(fast ? .06 : .1)||dt>2||latestPose.speed<5||latestPose.speed>200||clock()-latestPose.at>750)return;
            const wrap=value=>((value+540)%360)-180;
            const dlat=latestPose.latitude-previousPose.latitude,dlon=wrap(latestPose.longitude-previousPose.longitude);
            const movement=Math.hypot(dlat,dlon*Math.cos(latestPose.latitude*Math.PI/180))*111195;
            if(movement/dt>220||movement<.2)return;
            const horizon=Math.max(fast?1.5:.5,Math.min(2,lastSampleLatency/1000+.5));
            const lat=latestPose.latitude+dlat/dt*horizon,lon=wrap(latestPose.longitude+dlon/dt*horizon);
            if(Math.abs(lat)>89.9)return;
            // A short extrapolation only chooses which exact terrain tiles to
            // warm. It is never an observation, profile, or input to failsafe.
            const points=[];
            for(let i=32;i>=1;i--){const f=i/32;points.push(C.Cartographic.fromDegrees(wrap(stationPosition.longitude+wrap(lon-stationPosition.longitude)*f),stationPosition.latitude+(lat-stationPosition.latitude)*f));}
            const ctrl=new AbortController();prefetchController=ctrl;lastPrefetch=clock();
            void Promise.resolve().then(()=>terrain.sample(p=>tileCache.prefetch(p,points,ctrl.signal,
                ()=>!busy&&!quiescent&&active&&!paused&&(single?canWarmMotionTile():canPrefetch()),single?1:2),ctrl.signal))
                .catch(()=>{}).finally(()=>{if(prefetchController===ctrl)prefetchController=null;});
        }
        function setQuiescent(value){quiescent=value;if(value){cancelNativeRf();resetPrediction();++epoch;const previous=busy;busy=null;previous?.controller.abort(error('SUPERSEDED','Benchmark cooldown'));clearTimeout(expiry);expiry=null;}else{last=-Infinity;lastMode=null;}}
        function drawStation(position){
            const key=position?`${position.latitude},${position.longitude}`:'';
            if(key===stationKey)return;
            layer.setStation?.(position);
            stationKey=key;
        }
        // Only explicitly identified link models can supply UI quality. Terrain
        // visibility remains geometric and cannot assert a video/RC loss.
        const validModeledLink=value=>value==='unknown'||(
            value&&typeof value==='object'&&Number.isFinite(value.quality)&&value.quality>=0&&value.quality<=1&&
            ['rfModel','estimatedModel'].includes(value.source));
        const unknownAssessment=Object.freeze({visibility:'unknown',source:'unavailable',confidence:'unavailable',controlLink:'unknown',videoLink:'unknown'});
        let currentAssessment=unknownAssessment,trainingRc=null;
        function assessment(){
            const ageMs=lastValidAt===-Infinity?null:Math.max(0,clock()-lastValidAt);
            const observation=Object.freeze({id:observationId,enabled,
                quality:observationQuality==='valid'&&ageMs>=5000?'stale':observationQuality,
                ageMs,freshnessMs:5000,errorCategory:observationError,reason:observationReason});
            return Object.freeze(trainingRc===null?{...currentAssessment,observation}:{...currentAssessment,
                observation:Object.freeze({id:'manualTraining',enabled:true,quality:'valid',ageMs:0,freshnessMs:5000,errorCategory:null,reason:null,manual:true}),
                controlLink:Object.freeze({quality:trainingRc,source:'estimatedModel',detail:'manualTraining'})});
        }
        function setTrainingRc(value){
            if(value!==null&&(!Number.isFinite(value)||value<0||value>1))throw Error('Invalid training RC quality');
            trainingRc=value;onAssessmentChange();
        }
        function updateLabels(){
            badge.textContent=translate(names[badge.dataset.state]??names.unknown);
            badge.title=translate('Periodic geometric preview, not measured radio quality. Open details for sampling time and coverage.');
            details.textContent=translate(detailMessage);
        }
        const removeLanguage=language?.onChange(updateLabels);
        function unknown(quality='unknown',errorCategory=null,reset=false){cancelNativeRf();cancelContinuation();clearTimeout(expiry);expiry=null;resultAt=-Infinity;
            nativeRfEvidence=null;observationQuality=quality;observationError=errorCategory;observationReason=null;if(reset){lastValidAt=-Infinity;observationId=null;}currentAssessment=unknownAssessment;layer.clear();badge.dataset.state='unknown';detailMessage='Unknown / awaiting a terrain profile';updateLabels();onAssessmentChange();}
        function monitor(c){
            if(disposed)throw Error('Live radio disposed');
            if(typeof c.enabled!=='boolean'||!Number.isInteger(c.revision)||c.revision<0)throw Error('Invalid live radio monitor');
            if(c.revision<revision)return {};
            if(c.showSignalPath!==undefined&&typeof c.showSignalPath!=='boolean'||
                c.showGroundStationMarker!==undefined&&typeof c.showGroundStationMarker!=='boolean'||
                c.useSpawn!==undefined&&typeof c.useSpawn!=='boolean')throw Error('Invalid live radio visibility settings');
            resetPrediction();stationPosition=null;geometryPilot=null;
            enabled=c.enabled;showPath=c.showSignalPath!==false;showMarker=c.showGroundStationMarker!==false;useSpawn=c.useSpawn!==false;
            if(c.rfProfiles!==undefined)rfSettings=rfEstimation.configuration(c.rfProfiles);
            revision=c.revision;last=-Infinity;lastMode=null;toggle.checked=enabled;badge.hidden=!enabled;
            unknown('unknown',null,true);drawStation(null);tileCache.setStation(null);return {};
        }
        function observe(s){
            if(!enabled||disposed||quiescent)return;
            if(enabled&&clock()-resultAt>=5000&&resultAt!==-Infinity)unknown('stale','STALE');
            const mode=`${!!s.active}/${!!s.paused}/${s.flightId}`;
            const speed=Number.isFinite(s.speed)?Math.max(0,s.speed):0;
            const interval=speed>=12?200:750;
            // Faster telemetry helps only while the bridge/terrain pipeline can
            // process it. Backpressure coalesces intermediate poses; it does
            // not increase the 5 s or spatial validity limits.
            const motionFloor=Math.min(350,Math.max(120,Math.round(lastSampleLatency*.6)));
            const motionInterval=speed>=30?120:Math.min(interval,observationQuality==='valid'?motionFloor:120);
            // Physics poses arrive more often than bridge publications. Track
            // actual drift even when the publication throttle suppresses a send.
            const pose=s.active&&!s.paused&&[s.position?.longitude,s.position?.latitude,s.height].every(Number.isFinite)?
                {...s.position,height:s.height,at:clock()}:null;
            currentPose=pose;
            if(continuation&&!poseMatches(continuation.command.rays[0])){continuationStats.driftRejected++;cancelContinuation();}
            const age=clock()-last;
            const drift=pose&&latestPose?Math.hypot((pose.latitude-latestPose.latitude)*111195,((pose.longitude-latestPose.longitude+540)%360-180)*111195*Math.cos(pose.latitude*Math.PI/180),pose.height-latestPose.height):0;
            const verticalDrift=Math.abs((pose?.height??0)-(latestPose?.height??0));
            const moved=Number.isFinite(drift)&&((age>=motionInterval&&(drift>=6||verticalDrift>=3))||(age>=120&&(drift>=9||verticalDrift>=6)));
            // At speed, a 6 m position gate plus a long ordinary interval can
            // leave the consumer with an old pose even though the next exact
            // position is already available. Bound cadence, not distance, for
            // fast flight. No predicted positions are emitted.
            const verticalSpeed=Number.isFinite(s.verticalSpeed)?Math.abs(s.verticalSpeed):0;
            // Shorten the pose queue only when the terrain pipeline has
            // headroom and the last exact position has materially changed.
            const fastPose=pose&&speed>=40&&drift>=3&&!busy&&lastSampleLatency<100;
            const ordinaryInterval=fastPose?80:pose&&speed>=30?120:pose&&verticalSpeed>=8?200:Math.max(interval,Math.min(350,motionFloor));
            if(mode===lastMode&&age<ordinaryInterval&&!moved){telemetryCoalesced++;
                // Publication is commonly still in the scheduler grace window.
                // Retry optional warming during a later quiet frame, even
                // while the prior observation is stale. No extra live ray.
                prefetchNext();return;}
            if(lastMode!==null&&mode!==lastMode){geometryPilot=null;resetPrediction();unknown('unknown',null,true);if(useSpawn&&s.flightId!==flightId){drawStation(null);stationPosition=null;tileCache.setStation(null);}}
            if(fastPose&&age<120&&mode===lastMode)fastPoseUpdates++;
            currentPose=pose;last=clock();lastMode=mode;flightId=s.flightId;active=!!s.active;paused=!!s.paused;
            if(active&&!paused&&Number.isFinite(s.position?.latitude)&&Number.isFinite(s.position?.longitude)){
                previousPose=latestPose;latestPose={...s.position,height:s.height,speed,at:clock()};
            }
            telemetrySent++;emit('flight-radio-position',{capturedAtMs:wallClock(),active:!!s.active,paused:!!s.paused,flightId:s.flightId,
                latitude:s.position?.latitude,longitude:s.position?.longitude,height:s.height,speed,verticalSpeed:Number.isFinite(s.verticalSpeed)?s.verticalSpeed:0,homeLatitude:s.home?.latitude,homeLongitude:s.home?.longitude});
            // At low frame rates every observed pose may be sent. Do not
            // depend on a suppressed frame to check the warming budget.
            if(speed>=30)prefetchNext();
        }
        function error(category,message){const value=Error(`${category}: ${message}`);value.category=category;return value;}
        function failureCategory(value){
            if(value?.category)return value.category;
            if(value?.name==='TerrainTimeoutError'||value?.name==='TimeoutError'||/timed out/i.test(value?.message??''))return 'TIMEOUT';
            if(value?.name==='AbortError'||/cancelled|changed/i.test(value?.message??''))return 'SUPERSEDED';
            if(/unavailable|Incomplete/i.test(value?.message??''))return 'TERRAIN_UNAVAILABLE';
            return 'SAMPLING_ERROR';
        }
        // A small renderer-owned snapshot, independent of the optional HUD/remote
        // diagnostics stream. No coordinates, raw provider errors or URL data.
        function rendererDiagnostics(){
            const age=lastValidAt===-Infinity?null:Math.max(0,clock()-lastValidAt);
            const band=report=>report?Object.fromEntries(
                ['complete','pendingTraversals','reusedTraversals','nodes','triangles','durationMs','obstructions','lossDb','fresnelIntrusion']
                    .filter(key=>typeof report[key]==='boolean'||Number.isFinite(report[key])).map(key=>[key,report[key]])):null;
            const cacheStats=tileCache.diagnostics();
            const monitorPoseKnown=enabled&&!quiescent&&lastMode!==null;
            return {monitorEnabled:enabled,diagnosticsEnabled,monitorPoseKnown,
                flightActive:monitorPoseKnown?active:null,flightPaused:monitorPoseKnown?paused:null,
                quiescent,trainingOverride:trainingRc!==null,
                observationQuality:observationQuality==='valid'&&age>=5000?'stale':observationQuality,
                observationAgeMs:age,observationErrorCategory:observationError==null?null:['INVALID_RESULT','PENDING','SAMPLING_ERROR','SCENERY_INCOMPLETE','STALE','SUPERSEDED','TERRAIN_UNAVAILABLE','TIMEOUT'].includes(observationError)?observationError:'OTHER',los:badge.dataset.state??'unknown',
                sceneryEvaluations,sceneryIncompleteEvaluations,nativeRfEvaluations,nativeRfCrossings,nativeRfSkipped,nativeRfPending:!!nativeRfPending,nativeRfEvidence,telemetrySent,telemetryCoalesced,fastPoseUpdates,telemetryLatencyEstimateMs:lastSampleLatency,
                terrainSampling:Object.fromEntries(['tileRequests','tileCacheHits','fallbackSamples','workerSupported',
                    'workerJobs','workerCompleted','workerIndexedJobs','workerMeshHits','workerComputeMs','workerWallMs',
                    'workerFallbacks','workerBusyFallbacks','workerCheapFallbacks',
                    'prefetchRequests','prefetchStored','prefetchHits','prefetchPromotions','motionPrefetchRequests',
                    'stationDemotions','stationReuseHits','prefetchPromotionTimeouts','prefetchStoredAfterPressure','prefetchExpiredRefreshes',
                    'localIndexBuilds','localIndexedGroups','localIndexedPoints','localIndexRejected'].map(key=>[key,cacheStats[key]])),
                terrainRequests:{...requestOutcomes,active:busy?{requestId:busy.analysisId??null,ageMs:Math.max(0,clock()-busy.started),timeoutMs:busy.timeoutMs}:null,last:sampleHistory.at(-1)??null},terrainRequestHistory:sampleHistory.slice(),
                sceneryContinuation:{...continuationStats,pending:!!continuation},
                scenery:currentAssessment.scenery?{control:band(currentAssessment.scenery.control),video:band(currentAssessment.scenery.video)}:null};
        }
        function diagnostics(){
            const sorted=[...latencies].sort((a,b)=>a-b),percentile=p=>sorted.length?sorted[Math.ceil(sorted.length*p)-1]:null;
            const observation=assessment().observation;
            const p50=remoteDiagnostics.p50Ms??remoteDiagnostics.latencyP50Ms??percentile(.5);
            const p95=remoteDiagnostics.p95Ms??remoteDiagnostics.latencyP95Ms??percentile(.95);
            return {...lastSample,...tileCache.diagnostics(),...remoteDiagnostics,enabled:diagnosticsEnabled,
                ...rendererDiagnostics(),observationId:observation.id,observationReason:observation.reason,
                observationErrorCategory:observation.errorCategory,
                observationQuality:observation.quality,quality:observation.quality,los:badge.dataset.state??'unknown',
                ageMs:observation.ageMs,lastValidAgeMs:observation.ageMs,distanceMeters:lastDistance??remoteDiagnostics.distanceMeters??null,
                generation:remoteDiagnostics.generation??lastSample?.generation??epoch,
                active:remoteDiagnostics.active??(busy?1:0),queued:remoteDiagnostics.queued??0,
                activeRequests:busy?1:0,queuedRequests:0,completedRequests:completed,
                consecutiveFailures:failures,failures:remoteDiagnostics.failures??failures,
                error:remoteDiagnostics.error??lastError,errorCategory:lastError,lastErrorCategory:lastError,
                p50Ms:p50,p95Ms:p95,latencyP50Ms:p50,latencyP95Ms:p95,
                latencyWindowSamples:latencies.length,cacheEntries:cache.size,sceneryContinuation:{...continuationStats,pending:!!continuation},scenery:currentAssessment.scenery??null};
        }
        function setDiagnostics(c){
            if(typeof c.enabled!=='boolean')throw Error('Invalid live radio diagnostics setting');
            diagnosticsEnabled=c.enabled;recordRemoteDiagnostics(c.diagnostics);return {};
        }
        function recordRemoteDiagnostics(value){
            if(!value||typeof value!=='object'||Array.isArray(value))return;
            remoteDiagnostics=Object.fromEntries(Object.entries(value).slice(0,64).filter(([key,v])=>
                key.length<=80&&(v===null||typeof v==='boolean'||typeof v==='string'&&v.length<=200||typeof v==='number'&&Number.isFinite(v))));
        }
        function resetSampling(){
            cancelNativeRf();resetPrediction();++epoch;const previous=busy;busy=null;
            previous?.controller.abort(error('SUPERSEDED','Live terrain changed'));
            cache.clear();tileCache.reset();sampledProvider=null;lastSampleLatency=100;
        }
        async function sample(c,signal){
            // An admitted speculative tile can serve the exact foreground tile.
            // Busy prevents new speculative requests; resets still cancel old work.
            if(quiescent)throw error('SUPERSEDED','Benchmark cooldown');
            if(disposed||!ready())throw error('TERRAIN_UNAVAILABLE','Live terrain unavailable');
            // Match the existing shared radio geometry's 4096-point bound.
            // A fast-flight profile may fuse coarse and gap-refinement points
            // into one bridge command; cached-tile I/O still has four workers.
            if(!Array.isArray(c.positions)||!c.positions.length||c.positions.length>4096)
                throw error('INVALID_RESULT','Invalid live terrain sample batch');
            signal?.throwIfAborted();
            if(c.generation!==undefined){
                if(!Number.isSafeInteger(c.generation)||c.generation<0)throw error('INVALID_RESULT','Invalid live analysis generation');
                if(c.generation<latestAnalysisGeneration)throw error('SUPERSEDED','Obsolete live analysis generation');
                if(c.generation>latestAnalysisGeneration)latestRequestId=-1;
                latestAnalysisGeneration=c.generation;
            }
            if(sampledProvider&&terrain.provider&&sampledProvider!==terrain.provider)resetSampling();
            if(terrain.provider)sampledProvider=terrain.provider;
            if(busy&&c.generation!==undefined&&busy.analysisGeneration!==c.generation){
                const previous=busy;busy=null;
                previous.controller.abort(error('SUPERSEDED','Live analysis generation changed'));
            }
            const analysisId=c.analysisRequestId;
            if(Number.isSafeInteger(analysisId)&&analysisId>=0&&c.generation!==undefined){
                if(analysisId<latestRequestId)throw error('SUPERSEDED','Obsolete live analysis request');
                if(analysisId>latestRequestId){
                    latestRequestId=analysisId;
                    if(busy&&busy.analysisGeneration===c.generation&&Number.isSafeInteger(busy.analysisId)&&busy.analysisId<analysisId){
                        const previous=busy;busy=null;previous.controller.abort(error('SUPERSEDED','Newer live analysis request'));
                    }
                }
            }
            const timeoutMs=c.motionPriority===true?Math.min(sampleTimeoutMs,3500):sampleTimeoutMs;
            const token=epoch,started=clock(),id=++sequence,keys=c.positions.map(p=>{
                if(!Number.isFinite(p.latitude)||Math.abs(p.latitude)>90||!Number.isFinite(p.longitude)||Math.abs(p.longitude)>180)
                    throw error('INVALID_RESULT','Invalid live terrain position');
                return `${p.latitude},${p.longitude}`;
            });
            const unique=new Map();for(let i=0;i<keys.length;i++)if(!unique.has(keys[i]))unique.set(keys[i],i);
            const values=new Map(),missing=[];
            for(const [key,i] of unique){const entry=cache.get(key);
                const availability=sampledProvider?.availability;
                const sameDetail=!entry||typeof availability?.computeMaximumLevelAtPosition!=='function'||
                    (Number.isInteger(entry.level)&&availability.computeMaximumLevelAtPosition(entry.position)===entry.level);
                if(entry&&sameDetail&&started-entry.at<30000){values.set(key,entry.height);cache.delete(key);cache.set(key,entry);}
                else{if(entry)cache.delete(key);missing.push(i);}
            }
            const stats={requestId:c.analysisRequestId??c.requestId??id,generation:c.generation??token,
                startMs:started,completionMs:null,durationMs:null,samples:keys.length,sampleCount:keys.length,
                validSamples:values.size,missingSamples:missing.length,sampledSamples:missing.length,
                cacheHits:unique.size-missing.length,timeoutMs,motionPriority:c.motionPriority===true,phase:missing.length?'terrain':'cache',provider:terrain.provider?.constructor?.name??'unknown'};
            let work=null;
            try{
                if(missing.length){
                    if(busy)throw error('PENDING','Live terrain query already running');
                    work={epoch:token,analysisGeneration:c.generation,analysisId,started,timeoutMs,controller:new AbortController(),timer:null};busy=work;
                    const onAbort=()=>work.controller.abort(error('SUPERSEDED','Live terrain request cancelled'));
                    signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
                    const positions=missing.map(i=>C.Cartographic.fromDegrees(c.positions[i].longitude,c.positions[i].latitude));
                    let stop;
                    const bounded=new Promise((_,reject)=>{
                        stop=()=>reject(work.controller.signal.reason??error('SUPERSEDED','Live terrain cancelled'));
                        work.controller.signal.addEventListener('abort',stop,{once:true});
                        work.timer=timers.setTimeout(()=>work.controller.abort(error('TIMEOUT','Live terrain sampling timed out')),timeoutMs);
                        if(work.controller.signal.aborted)stop();
                    });
                    let result,providerUsed=null;
                    try{
                        work.controller.signal.throwIfAborted();
                        const operation=terrain.sample(provider=>{
                            providerUsed=provider;
                            stats.provider=provider?.constructor?.name??'unknown';
                            return tileCache.sample(provider,positions,work.controller.signal);
                        },work.controller.signal);
                        result=await Promise.race([bounded,operation]);
                    }finally{
                        timers.clearTimeout(work.timer);signal?.removeEventListener('abort',onAbort);
                        work.controller.signal.removeEventListener('abort',stop);if(busy===work)busy=null;
                    }
                    work.controller.signal.throwIfAborted();signal?.throwIfAborted();
                    if(epoch!==token||disposed||!ready())throw error('SUPERSEDED','Live terrain changed');
                    stats.validSamples=values.size+(Array.isArray(result)?result.filter(p=>Number.isFinite(p?.height)&&Math.abs(p.height)<=100000).length:0);
                    stats.missingSamples=unique.size-stats.validSamples;
                    if(!Array.isArray(result)||result.length!==missing.length||stats.missingSamples)
                        throw error('TERRAIN_UNAVAILABLE','Incomplete live terrain');
                    sampledProvider=providerUsed??sampledProvider;
                    for(let j=0;j<missing.length;j++){
                        const key=keys[missing[j]],height=result[j].height;values.set(key,height);
                        const availability=providerUsed?.availability;
                        const level=typeof availability?.computeMaximumLevelAtPosition==='function'
                            ?availability.computeMaximumLevelAtPosition(positions[j]):null;
                        cache.delete(key);cache.set(key,{height,at:clock(),position:positions[j],level});
                        while(cache.size>4096)cache.delete(cache.keys().next().value);
                    }
                }
                signal?.throwIfAborted();
                if(epoch!==token||disposed||!ready())throw error('SUPERSEDED','Live terrain changed');
                stats.validSamples=keys.length;stats.missingSamples=0;stats.errorCategory=null;completed++;failures=0;lastError=null;
                return {heights:keys.map(key=>values.get(key)),samplingMethod:'most-detailed-available',heightReference:'wgs84Ellipsoid',
                    diagnostics:{...tileCache.diagnostics(),...stats,completionMs:clock(),durationMs:clock()-started,active:0,queued:0,errorCategory:null}};
            }catch(value){
                const kind=failureCategory(value);stats.errorCategory=kind;
                if(epoch===token&&id>=lastSampleId){if(kind!=='SUPERSEDED')failures++;lastError=kind;}
                throw value?.category?value:error(kind,value?.message??String(value));
            }finally{
                stats.completionMs=clock();stats.durationMs=stats.completionMs-started;
                const outcome=stats.errorCategory===null?'success':({TIMEOUT:'timeout',SUPERSEDED:'superseded',PENDING:'pending'}[stats.errorCategory]??'error');
                requestOutcomes[outcome]++;
                sampleHistory.push({requestId:stats.requestId,generation:stats.generation,startMs:started,durationMs:stats.durationMs,timeoutMs,motionPriority:stats.motionPriority,samples:stats.samples,cacheHits:stats.cacheHits,outcome});if(sampleHistory.length>12)sampleHistory.shift();
                if(epoch===token&&id>=lastSampleId){
                    lastSampleId=id;lastSample=stats;
                    lastSampleLatency=lastSampleLatency*.8+stats.durationMs*.2;
                    latencies.push(stats.durationMs);if(latencies.length>128)latencies.shift();
                }
            }
        }
        function set(c,job=null){
            if(disposed||quiescent||!Number.isInteger(c.revision)||c.revision<revision||!enabled)return {};
            if(!job)cancelContinuation();
            if(!Object.hasOwn(names,c.state))throw Error('Invalid live radio result');
            if(!job)recordRemoteDiagnostics(c.diagnostics);
            if(Number.isFinite(c.distanceMeters))lastDistance=c.distanceMeters;
            if(c.state!=='unknown'&&(!active||paused||c.flightId!==flightId)){unknown('unknown','SUPERSEDED',true);return {};}
            if(!Array.isArray(c.rays)||c.rays.length>1||!c.rays.length&&c.state!=='unknown'||c.rays.some(r=>r.state!==c.state))throw Error('Inconsistent live radio result');
            if(c.state!=='unknown'&&(!Number.isFinite(c.expiresAtMs)||c.expiresAtMs<=wallClock()||c.expiresAtMs>wallClock()+10000)){revision=c.revision;unknown('stale','STALE');return {};}
            const insufficientClear=c.state==='noSampledObstruction'&&c.assessment?.confidence==='limited';
            let quality=c.observation?.quality??c.quality??(c.state==='unknown'||insufficientClear?'unknown':'valid');
            if(!['valid','pending','stale','unknown','error'].includes(quality))throw Error('Invalid live observation quality');
            const suppliedAge=c.observation?.ageMs??0;
            if(suppliedAge!==null&&(!Number.isFinite(suppliedAge)||suppliedAge<0))throw Error('Invalid live observation age');
            // The expiry crosses the bridge with the result. Account for its
            // transit delay as well as Dart's capture-to-send calculation age.
            const inputAge=c.state==='unknown'?suppliedAge:Math.max(suppliedAge??0,5000-(c.expiresAtMs-wallClock()));
            if(c.state!=='unknown'&&inputAge>=5000){revision=c.revision;unknown('stale','STALE');return {};}
            if(c.assessment!==undefined){
                const a=c.assessment;
                if(!a||!['unknown','clear','fresnelIntrusion','obstructed'].includes(a.visibility)||
                    !['unavailable','sampledTerrain'].includes(a.source)||
                    !['unavailable','limited','approximate'].includes(a.confidence)||
                    !validModeledLink(a.controlLink)||!validModeledLink(a.videoLink)||
                    (a.confidence==='limited'&&(a.controlLink!=='unknown'||a.videoLink!=='unknown'))||
                    (a.visibility!=='unknown'&&a.visibility!==({noSampledObstruction:'clear'}[c.state]??c.state)))
                    throw Error('Inconsistent live link assessment');
                currentAssessment=Object.freeze({...a,
                    controlLink:a.controlLink==='unknown'?'unknown':Object.freeze({...a.controlLink}),
                    videoLink:a.videoLink==='unknown'?'unknown':Object.freeze({...a.videoLink})});
            }else currentAssessment=unknownAssessment;
            // The radio approximation is explicitly separate from geometric LOS.
            // Preserve explicit link readings, including externally supplied profiles.
            let scenery=null,displayState=c.state;
            if(sceneryPath&&c.state!=='unknown'&&c.pilot&&c.rays?.[0]&&Number.isFinite(c.pilot.height)&&Number.isFinite(c.rays[0].height)){
                try{const work=job?{workMs:2}:undefined;
                    scenery={control:sceneryPath(c.pilot,c.rays[0],rfSettings.control.frequencyMhz,c.fraction??.6,work),
                    video:sceneryPath(c.pilot,c.rays[0],rfSettings.video.frequencyMhz,c.fraction??.6,work)};}
                catch(_){scenery={control:{complete:false,lossDb:0,obstructions:0,reason:'Scenery RF calculation failed'},video:{complete:false,lossDb:0,obstructions:0,reason:'Scenery RF calculation failed'}};}
            }
            const explicitControl=currentAssessment.controlLink,explicitVideo=currentAssessment.videoLink;
            const estimated=rfEstimation.assess(currentAssessment,c.pilot,c.rays?.[0],rfSettings,scenery);
            if(estimated.controlLink!=='unknown'||estimated.videoLink!=='unknown'){
                currentAssessment=Object.freeze({...currentAssessment,
                    controlLink:currentAssessment.controlLink==='unknown'?estimated.controlLink:currentAssessment.controlLink,
                    videoLink:currentAssessment.videoLink==='unknown'?estimated.videoLink:currentAssessment.videoLink});
            }
            if(scenery){
                sceneryEvaluations++;
                if(!scenery.control.complete||!scenery.video.complete)sceneryIncompleteEvaluations++;
                const terrainVisibility=currentAssessment.visibility;
                if(scenery.control.obstructions||scenery.video.obstructions)displayState='obstructed';
                else if(displayState==='noSampledObstruction'&&(scenery.control.fresnelIntrusion||scenery.video.fresnelIntrusion))displayState='fresnelIntrusion';
                // A partial scenery query can demonstrate loss, not recovery.
                // Preserve independently provided modeled link readings, and
                // preserve the existing confirmed terrain obstruction estimate.
                const usable=(link,report,explicit)=>link==='unknown'||explicit!=='unknown'||report.complete||
                    terrainVisibility==='obstructed'||link.quality===0?link:'unknown';
                if(displayState==='noSampledObstruction'&&(!scenery.control.complete||!scenery.video.complete))displayState='unknown';
                currentAssessment=Object.freeze({...currentAssessment,terrainVisibility,scenery,
                    controlLink:usable(currentAssessment.controlLink,scenery.control,explicitControl),videoLink:usable(currentAssessment.videoLink,scenery.video,explicitVideo),
                    visibility:displayState==='noSampledObstruction'?'clear':displayState});
                if((!scenery.control.complete||!scenery.video.complete)&&currentAssessment.controlLink==='unknown'&&currentAssessment.videoLink==='unknown')quality='unknown';
            }
            // Shadow-only geometry never delays publication of the authoritative
            // terrain observation. One latest pending job; invalidation cancels it.
            if(!job){cancelNativeRf();nativeRfEvidence=null;}
            observationQuality=quality;observationError=c.observation?.errorCategory??c.errorCategory??null;
            observationReason=typeof c.observation?.reason==='string'?c.observation.reason.slice(0,160):null;
            if(quality!=='valid'&&!observationReason){
                if(scenery&&(!scenery.control.complete||!scenery.video.complete)){
                    observationReason=String(scenery.control.reason??scenery.video.reason??'Scenery coverage incomplete').slice(0,160);
                    observationError??='SCENERY_INCOMPLETE';
                }else if(observationError&&observationError!=='PENDING')observationReason=String(observationError).slice(0,160);
            }
            if(c.state!=='unknown'&&quality==='valid'){lastValidAt=clock()-(inputAge??0);observationId=c.observation?.id??c.revision;}
            // A successful, flight-matched profile can restore the station even
            // if its earlier standalone marker command arrived out of order.
            if(c.state!=='unknown'&&c.flightId===flightId&&active&&!paused&&
                [c.pilot?.latitude,c.pilot?.longitude,c.pilot?.height].every(Number.isFinite)&&
                (!stationPosition||Math.abs(c.pilot.latitude-stationPosition.latitude)<1e-7&&Math.abs(c.pilot.longitude-stationPosition.longitude)<1e-7))
                geometryPilot={latitude:c.pilot.latitude,longitude:c.pilot.longitude,height:c.pilot.height};
            if(c.pilot&&Number.isFinite(c.pilot.latitude)&&Number.isFinite(c.pilot.longitude))
                drawStation(showMarker?{latitude:c.pilot.latitude,longitude:c.pilot.longitude}:null);
            const drawPath=showPath&&!(currentAssessment.confidence==='limited'&&
                c.state==='noSampledObstruction'&&displayState==='noSampledObstruction');
            const drawKey=drawPath?displayState:'hidden';
            // The same captured geometry need not rebuild the Cesium Fresnel
            // datasource on every CPU slice. A state change still redraws it.
            if(!job||job.drawKey!==drawKey){if(drawPath)layer.set({...c,state:displayState,rays:c.rays.map(r=>({...r,state:displayState})),showPilot:false,showTargetMarkers:false});
                else layer.clear();}
            if(job)job.drawKey=drawKey;
            revision=c.revision;
            badge.dataset.state=(currentAssessment.confidence==='limited'&&
                c.state==='noSampledObstruction'&&displayState==='noSampledObstruction')?'unknown':displayState;
            clearTimeout(expiry);resultAt=c.state==='unknown'?-Infinity:clock()-(inputAge??0);
            if(c.state!=='unknown'){const token=revision;expiry=setTimeout(()=>{if(!disposed&&revision===token)unknown('stale','STALE');},Math.min(5000-(inputAge??0),c.expiresAtMs-wallClock()));}
            detailMessage=String(c.message??'Unknown').slice(0,160);
            if(c.sampling&&typeof c.sampling==='object'&&Number.isFinite(c.sampling.maximumGapMeters)){
                const diag=c.sampling;
                detailMessage+=` · ${String(diag.tier??'adaptive').slice(0,30)} (${Number(diag.samples)||0} pts, max gap ${diag.maximumGapMeters.toFixed(0)} m${diag.limited?', LIMITED':''})`;
            }
            // Display only the mathematical free-space prediction when terrain
            // is missing or under-resolved. Never promote it to controlLink or
            // videoLink, which would incorrectly allow a simulated failsafe.
            const sampledBlocked=currentAssessment.confidence==='limited'&&
                currentAssessment.visibility==='obstructed'&&
                currentAssessment.controlLink?.detail==='sampledObstructionOnly';
            if(sampledBlocked){
                detailMessage+=' · SIM sampled obstruction: RF loss estimated despite LIMITED overall terrain coverage (not measured)';
            }
            if((c.state==='unknown'||currentAssessment.confidence==='limited')&&Number.isFinite(c.distanceMeters)){
                const preview=rfEstimation.freeSpacePreview(c.distanceMeters,rfSettings);
                if(preview)detailMessage+=` · SIM free-space ONLY Video ${preview.video.estimatedMarginDb.toFixed(1)} dB / RC ${preview.control.estimatedMarginDb.toFixed(1)} dB (no terrain loss included)`;
            }

            if(scenery){
                const v=scenery.video,r=scenery.control;
                if(v.buildingRf||r.buildingRf)detailMessage+=` · SIM building RF: ${Math.max(v.buildingRf?.obstructions??0,r.buildingRf?.obstructions??0)} crossings${v.buildingRf?.complete&&r.buildingRf?.complete?'':' · incomplete coverage'} (estimated)`;
                detailMessage+=` · SIM scenery: ${Math.max(v.obstructions,r.obstructions)} crossings; Video ${v.lossDb.toFixed(1)} dB / RC ${r.lossDb.toFixed(1)} dB${v.assumedCrossings||r.assumedCrossings?' · unclassified scan: effective NLOS estimate':''}${v.fresnelIntrusion||r.fresnelIntrusion?' · possible Fresnel intrusion':''}${!v.complete||!r.complete?' · incomplete scenery coverage':''} (estimated, not measured)`;
            }
            if(currentAssessment.videoLink!=='unknown'||currentAssessment.controlLink!=='unknown'){
                const brief=(name,link)=>!link||link==='unknown'||!Number.isFinite(link.linkMarginDb)||!Number.isFinite(link.estimatedMaxRangeM)
                    ?'':`${name}: ${link.linkMarginDb.toFixed(1)} dB reserve; free-space ≈${(link.estimatedMaxRangeM/1000).toFixed(1)} km`;
                const parts=[brief('Video',currentAssessment.videoLink),brief('RC',currentAssessment.controlLink)].filter(Boolean);
                if(parts.length)detailMessage+=` · SIM ${parts.join(' | ')}`;
            }
            updateLabels();onAssessmentChange(c);if(!job)scheduleNativeRf(c);if(quality==='valid'&&!job)prefetchNext();
            if(!job||continuation===job)continueScenery(c,scenery,inputAge,job,drawKey);return {};
        }
        function station(c){
            if(disposed||!enabled||!Number.isInteger(c.revision)||c.revision<revision)return {};
            if(c.position!==null&&(!c.position||!Number.isFinite(c.position.latitude)||Math.abs(c.position.latitude)>90||
                !Number.isFinite(c.position.longitude)||Math.abs(c.position.longitude)>180))throw Error('Invalid ground station position');
            // Cache ownership follows the actual station, not marker visibility.
            if(stationPosition?.latitude!==c.position?.latitude||stationPosition?.longitude!==c.position?.longitude){geometryPilot=null;resetPrediction();}
            stationPosition=c.position;tileCache.setStation(c.position);
            drawStation(showMarker?c.position:null);
            return {};
        }
        const settings=()=>emit('flight-radio-settings-request');
        badge.addEventListener('click',settings);doc.getElementById('configure-flight-radio').addEventListener('click',settings);
        toggle.addEventListener('change',()=>emit('flight-radio-toggle',{enabled:toggle.checked}));
        return {nativeGeometryFocus:()=>({required:enabled,pilot:geometryPilot}),invalidateBuildingRf(){unknown('unknown','SUPERSEDED',true);last=-Infinity;},setQuiescent,monitor,observe,sample,set:c=>set(c),station,assessment,setTrainingRc,diagnostics,rendererDiagnostics,terrainCacheDiagnostics:()=>tileCache.diagnostics(),setDiagnostics,get diagnosticsEnabled(){return diagnosticsEnabled;},terrainChanged(){if(disposed)return;geometryPilot=null;resetSampling();++revision;unknown('unknown','SUPERSEDED',true);drawStation(null);},dispose(){disposed=true;resetSampling();enabled=false;clearTimeout(expiry);removeLanguage?.();layer.dispose();}};
    }
    return {create};
});
