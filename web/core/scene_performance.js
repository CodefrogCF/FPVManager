/* Opt-in, bounded scene timing. No telemetry/network traffic. */
(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVScenePerformance=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const MAX_SAMPLES=600;
    function sortedPercentile(sorted,p){
        return sorted.length?Math.round(sorted[Math.ceil((sorted.length-1)*p)]*100)/100:null;
    }
    function percentile(values,p){return sortedPercentile(values.slice().sort((a,b)=>a-b),p);}
    function summarize(values){
        const sorted=values.slice().sort((a,b)=>a-b);
        return {p50:sortedPercentile(sorted,.5),p95:sortedPercentile(sorted,.95),max:sortedPercentile(sorted,1),samples:sorted.length};
    }
    // Optional WebGL2 timer query. Never wait on the GPU; skip frames when the
    // driver is busy or another consumer owns the TIME_ELAPSED query target.
    function gpuTimer(gl,onSample){
        let ext=null,active=null,pending=[];
        try{ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2')??null;}catch(_){}
        const supported=!!(ext&&gl.createQuery&&gl.getQuery&&gl.getQueryParameter);
        function release(query){try{gl.deleteQuery(query);}catch(_){}}
        function clear(){
            if(active){try{if(gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)===active)gl.endQuery(ext.TIME_ELAPSED_EXT);}catch(_){}release(active);active=null;}
            for(const query of pending)release(query);pending=[];
        }
        function pre(){
            if(!supported)return;
            try{
                if(gl.isContextLost?.()||gl.getParameter(ext.GPU_DISJOINT_EXT)){clear();return;}
                if(active)clear(); // A failed render may have omitted postRender.
                // Poll only availability, never a blocking result on an unfinished query.
                while(pending.length&&gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE)){
                    const query=pending.shift();let ns;try{ns=gl.getQueryParameter(query,gl.QUERY_RESULT);}finally{release(query);}
                    if(Number.isFinite(ns)&&ns>=0)onSample(ns/1e6);
                }
                if(active||pending.length>=8||gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return;
                active=gl.createQuery();if(active)gl.beginQuery(ext.TIME_ELAPSED_EXT,active);
            }catch(_){clear();}
        }
        function post(){
            if(!active)return;
            try{if(gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)===active){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(active);}else release(active);active=null;}
            catch(_){clear();}
        }
        return {supported,pre,post,clear};
    }
    // Actual Context.draw submissions, not selected command-list entries.
    // Sample one rendered frame out of 60; never reorder, suppress or mutate
    // commands. Restore the exact instance method on every exit path.
    function drawSubmissionSampler(scene,now){
        let active=null,latest=null,sampledFrames=0;
        function finish(commit){
            if(!active)return;const sample=active;active=null;
            if(sample.context.draw===sample.wrapper){
                if(sample.descriptor)Object.defineProperty(sample.context,'draw',sample.descriptor);
                else delete sample.context.draw;
            }
            if(commit){sampledFrames++;latest={frame:sample.frame,atMs:now(),draws:sample.draws,programSwitches:sample.programSwitches,vertexArraySwitches:sample.vertexArraySwitches,passes:sample.passes};}
        }
        function start(frame){
            finish(false);
            if(frame%60!==0)return;
            const context=scene.context,original=context?.draw;
            if(typeof original!=='function')return;
            const descriptor=Object.getOwnPropertyDescriptor(context,'draw');
            if(descriptor&&(!descriptor.configurable||!('value' in descriptor)))return;
            const sample={context,descriptor,frame,draws:0,programSwitches:0,vertexArraySwitches:0,passes:{},program:null,vertexArray:null};
            sample.wrapper=function(command,passState,shaderProgram,uniformMap){
                const program=shaderProgram??command?.shaderProgram,vao=command?.vertexArray,pass=command?.pass;
                const key=Number.isInteger(pass)&&pass>=0&&pass<=32?String(pass):'unknown';
                sample.draws++;sample.passes[key]=(sample.passes[key]??0)+1;
                if(program!==sample.program){sample.programSwitches++;sample.program=program;}
                if(vao!==sample.vertexArray){sample.vertexArraySwitches++;sample.vertexArray=vao;}
                return original.apply(this,arguments);
            };
            try{Object.defineProperty(context,'draw',{value:sample.wrapper,writable:true,configurable:true,enumerable:descriptor?.enumerable??false});active=sample;}catch(_){}
        }
        return {start,finish,lastSampledFrame:()=>latest?.frame,reset(){finish(false);latest=null;sampledFrames=0;},snapshot:frame=>({sampledFrames,latest,ageFrames:latest?Math.max(0,frame-latest.frame-1):null,ageMs:latest?Math.max(0,now()-latest.atMs):null})};
    }
    function rendererInfo(gl){
        let vendor=null,renderer=null,webglVersion=null,unmasked=false;
        try{
            const debug=gl?.getExtension?.('WEBGL_debug_renderer_info');
            const read=key=>key==null?null:gl?.getParameter?.(key)??null;
            vendor=read(debug?.UNMASKED_VENDOR_WEBGL)??read(gl?.VENDOR);
            renderer=read(debug?.UNMASKED_RENDERER_WEBGL)??read(gl?.RENDERER);
            unmasked=!!debug&&!!renderer;
            webglVersion=read(gl?.VERSION);
        }catch(_){}
        const ua=globalThis.navigator?.userAgent??'';
        // UA identifies the Chromium engine, not necessarily the WebView2 runtime.
        const engine=ua.match(/(?:Chrome|Chromium)\/([\d.]+)/)?.[1]??null;
        return {vendor,renderer,unmasked,webglVersion,chromiumVersion:engine};
    }
    function create(viewer,{now=()=>performance.now(),capacity=240,resources=()=>({}),hitchContext=()=>null,flightStage=()=>null,nativeRenderCounters=null,
        isContinuous=()=>false,isForeground=()=>globalThis.document?.visibilityState!=='hidden',gpuContext=()=>viewer.scene.context?._gl,
        Observer=globalThis.PerformanceObserver,visibilityTarget=globalThis.document,
        requestFrame=globalThis.requestAnimationFrame?.bind(globalThis),cancelFrame=globalThis.cancelAnimationFrame?.bind(globalThis),onAnimationGap=()=>{},onStart=()=>{}}={}){
        if(!Number.isSafeInteger(capacity)||capacity<16||capacity>MAX_SAMPLES)throw Error('Invalid frame sample limit');
        const scene=viewer.scene,drawSampler=drawSubmissionSampler(scene,now);
        const render=new Float64Array(capacity),interval=new Float64Array(capacity),physics=new Float64Array(capacity),gpu=new Float64Array(capacity);
        const update=new Float64Array(capacity),sceneCpu=new Float64Array(capacity),raf=new Float64Array(capacity),between=new Float64Array(capacity);
        let betweenCount=0,updateEnd=null;
        let gpuTimingEnabled=true,physicsPhaseTiming=true;
        let running=false,disposed=false,removePre=null,removePost=null,removeUpdate=null,removeUpdated=null,gpuSampler=null,gpuCount=0;
        let updateCount=0,sceneCount=0,rafCount=0,updateStart=null,sceneStart=null,lastRaf=null,rafHandle=null,rafGeneration=0,info=null;
        let longObserver=null,longSupported=false,longCount=0,longTotal=0,longMax=0,longStarted=0;
        const recentLongTasks=[];
        let visibleLast=null,hiddenTransitions=0;
        function noteVisibility(){
            const visible=isForeground()===true;
            if(running&&visible!==visibleLast){
                if(!visible){hiddenTransitions++;lastFrame=null;lastRaf=null;}
                visibleLast=visible;
            }
            return visible;
        }
        // Keep evidence sticky even if the application becomes visible
        // again before Flutter asks for the next measurement.
        function visibilityStatus(){return {visible:noteVisibility(),hiddenTransitions};}

        let pendingTerrain=null,terrainSince=null,terrainLastMs=null,terrainPeak=0,terrainBatches=0;
        let physicsCount=0,physicsTotalMs=0,physicsMaxMs=0;
        const physicsPhases=new Map();
        let renderCount=0,intervalCount=0,allFrames=0,lastFrame=null,frameStart=null;
        let snapshotCount=0,snapshotTotalMs=0,snapshotMaxMs=0;
        // Independent, non-overlapping events. A snapshot of the rolling
        // 240-frame maximum cannot identify the same pause across exports.
        let hitchCount=0,previousGapAt=null,hitchPeak=null,cadence=null,previousRender=null;
        const hitches=[];
        // Fixed thresholds count each continuous pre-render interval once.
        // Keep whole-pass totals even when the rolling sample buffer wraps.
        const stallBucket=()=>({intervals:0,wallMs:0,over20Ms:0,over33Ms:0,over50Ms:0,over100Ms:0,over200Ms:0,
            excessOver100Ms:0,maxGapMs:0,probeMsInLongGaps:0,probeDominant:0,renderDominant:0,
            pendingTerrain:0,withoutProbe:0,fastLongGaps:0,afterSnapshot:0,
            scenePreparationDominant:0,outsideSceneDominant:0,unknownScenePartition:0,
            preparationMsInLongGaps:0,outsideSceneMsInLongGaps:0,physicsMsInLongGaps:0,snapshotMsInLongGaps:0,microHitches:0,microCadenceNear1s:0,microCadenceNear2s:0});
        const stallTotals=()=>({total:stallBucket(),firstTurn:stallBucket(),reverse:stallBucket(),afterReverse:stallBucket()});
        let stalls=stallTotals(),previousStage=null,lastSnapshotAt=-Infinity,previousPhysicsTotal=0,previousSnapshotTotal=0;
        const renderNames=['buildings','structures','vegetation'];
        const renderMetrics=['tiles','commands','triangles'];
        const renderBucket=()=>({frames:0,comparableFrames:0,changedFrames:0,
            longGaps:0,longGapsAfterChange:0,layers:Object.fromEntries(renderNames.map(name=>[name,
                Object.fromEntries(renderMetrics.map(metric=>[metric,{samples:0,peak:null,changed:0,positiveDelta:0}]))]))});
        const renderTotals=()=>({total:renderBucket(),firstTurn:renderBucket(),reverse:renderBucket(),afterReverse:renderBucket()});
        let nativeRenderWork=renderTotals(),lastNativeCounts=null,lastNativeChange=null;
        // Reuse two independent records so postRender never overwrites
        // the adjacent frame used by the delta calculation.
        const renderBuffers=[{},{}];
        const renderBucketsByPhase=new Map();
        function renderBuckets(stage){
            const phase=stage==='speed-curve'?'firstTurn':stage==='speed-reverse'?'reverse':stage==='speed-west'?'afterReverse':null;
            if(!renderBucketsByPhase.has(phase))
                renderBucketsByPhase.set(phase,phase?[nativeRenderWork.total,nativeRenderWork[phase]]:[nativeRenderWork.total]);
            return renderBucketsByPhase.get(phase);
        }
        function observeNativeRender(){
            if(!nativeRenderCounters||!isContinuous()||lastFrame===null){lastNativeCounts=null;lastNativeChange=null;return;}
            let current;try{current=nativeRenderCounters(renderBuffers[lastNativeCounts===renderBuffers[0]?1:0]);}catch(_){lastNativeCounts=null;lastNativeChange=null;return;}
            if(!current){lastNativeCounts=null;lastNativeChange=null;return;}
            let comparable=false,changed=false;
            for(const bucket of renderBuckets(previousStage)){
                bucket.frames++;
                for(const name of renderNames)for(const metric of renderMetrics){
                    const v=current[name]?.[metric],old=lastNativeCounts?.[name]?.[metric],m=bucket.layers[name][metric];
                    if(!Number.isSafeInteger(v)||v<0)continue;
                    m.samples++;m.peak=Math.max(m.peak??0,v);
                    if(!Number.isSafeInteger(old)||old<0)continue;
                    comparable=true;
                    if(v!==old){changed=true;m.changed++;m.positiveDelta+=Math.max(0,v-old);}
                }
                if(comparable)bucket.comparableFrames++;
                if(changed)bucket.changedFrames++;
            }
            lastNativeCounts=current;lastNativeChange=comparable?changed:null;
        }
        // Cadence uses relatively slow frames, not every frame of a low-FPS run.
        // Count consecutive anomalous intervals only; this indicates recurrence,
        // not an attribution to a timer. Keep state outside exported buckets.
        let microAt=new Map();
        function accumulate(bucket,gap,context,partition,micro){
            if(gap>20)bucket.over20Ms++;
            if(gap>33.34)bucket.over33Ms++;
            if(micro){
                bucket.microHitches++;
                const previous=microAt.get(bucket);
                if(previous!==undefined){
                    const distance=lastFrame-previous;
                    if(distance>=800&&distance<=1200)bucket.microCadenceNear1s++;
                    if(distance>=1800&&distance<=2200)bucket.microCadenceNear2s++;
                }
                microAt.set(bucket,lastFrame);
            }
            bucket.intervals++;bucket.wallMs+=gap;bucket.maxGapMs=Math.max(bucket.maxGapMs,gap);
            if(gap>50)bucket.over50Ms++;
            if(gap<=100)return;
            bucket.over100Ms++;bucket.excessOver100Ms+=gap-100;
            if(gap>200)bucket.over200Ms++;
            const probes=context?.gpuProbes;
            bucket.probeMsInLongGaps+=probes?.ms??0;
            if(probes?.calls===0)bucket.withoutProbe++;
            if(probes?.ms>gap/2)bucket.probeDominant++;
            if(previousRender>gap/2)bucket.renderDominant++;
            if(partition.preparationMs===null)bucket.unknownScenePartition++;
            else {
                bucket.preparationMsInLongGaps+=partition.preparationMs;
                bucket.outsideSceneMsInLongGaps+=partition.outsideSceneMs;
                if(partition.preparationMs>gap/2)bucket.scenePreparationDominant++;
                if(partition.outsideSceneMs>gap/2)bucket.outsideSceneDominant++;
            }
            bucket.physicsMsInLongGaps+=partition.physicsMs;
            bucket.snapshotMsInLongGaps+=partition.snapshotMs;
            if(context?.pendingTerrain>0)bucket.pendingTerrain++;
            if(context?.horizontalSpeed>=30)bucket.fastLongGaps++;
            if(lastSnapshotAt>=lastFrame&&lastSnapshotAt<=lastFrame+gap)bucket.afterSnapshot++;
        }
        function noteGap(gap){
            // The interval ends at the *next* preRender. Previous render,
            // latest update/preparation and remaining wall time are disjoint.
            // Remaining time can include scheduler wait, earlier updates, GPU
            // probes, JS/GC etc; it is not proof of any one cause.
            const known=sceneStart!==null&&updateEnd!==null&&sceneStart>=lastFrame+previousRender-.11&&
                updateEnd>=sceneStart&&frameStart>=updateEnd;
            const prep=known?Math.min(Math.max(0,gap-previousRender),frameStart-sceneStart):null;
            const partition={preparationMs:prep===null?null:Math.round(prep*10)/10,
                updateMs:known?Math.round((updateEnd-sceneStart)*10)/10:null,
                outsideSceneMs:prep===null?null:Math.round(Math.max(0,gap-previousRender-prep)*10)/10,
                physicsMs:Math.round(Math.max(0,physicsTotalMs-previousPhysicsTotal)*10)/10,
                snapshotMs:Math.round(Math.max(0,snapshotTotalMs-previousSnapshotTotal)*10)/10};

            if(gap>100&&lastNativeChange!==null)for(const bucket of renderBuckets(previousStage)){
                bucket.longGaps++;if(lastNativeChange)bucket.longGapsAfterChange++;
            }
            const baseline=cadence??16.67;
            const hitch=gap>=Math.max(33.34,baseline*1.8);
            const context=hitch||gap>100?hitchContext({start:lastFrame,end:lastFrame+gap}):null;
            const micro=gap>=Math.max(20,baseline*1.8);
            accumulate(stalls.total,gap,context,partition,micro);
            if(previousStage==='speed-curve')accumulate(stalls.firstTurn,gap,context,partition,micro);
            if(previousStage==='speed-reverse')accumulate(stalls.reverse,gap,context,partition,micro);
            if(previousStage==='speed-west')accumulate(stalls.afterReverse,gap,context,partition,micro);
            if(hitch){
                const at=lastFrame-longStarted;
                const event={sequence:++hitchCount,frame:allFrames,atMs:Math.round(at),
                    gapMs:Math.round(gap*10)/10,renderMs:previousRender,...partition,
                    sincePreviousMs:previousGapAt===null?null:Math.round(at-previousGapAt),
                    endStep:context?.step??null,endApertureRevision:context?.apertureRevision??null,
                    gpuProbes:context?.gpuProbes??null,
                    firstTurn:previousStage==='speed-curve',reverse:previousStage==='speed-reverse',
                    afterReverse:previousStage==='speed-west',stage:previousStage,
                    pendingTerrain:context?.pendingTerrain??null,horizontalSpeed:context?.horizontalSpeed??null,
                    sprint:context?.sprint??false,
                    drawSampled:drawSampler.lastSampledFrame()===allFrames-1};
                previousGapAt=at;
                if(!hitchPeak||event.gapMs>hitchPeak.gapMs)hitchPeak=event;
                hitches[(hitchCount-1)%8]=event;
            }
            // Limit the influence of a single long stall on the baseline.
            cadence=baseline+.125*(Math.min(gap,baseline*2)-baseline);
        }
        const record=(buffer,count,value)=>{buffer[count%capacity]=value;};
        const samples=(buffer,count)=>Array.from(buffer.slice(0,Math.min(capacity,count)));
        function reset(){
            hitchCount=hitches.length=0;previousGapAt=hitchPeak=cadence=previousRender=null;
            stalls=stallTotals();nativeRenderWork=renderTotals();renderBucketsByPhase.clear();lastNativeCounts=null;lastNativeChange=null;microAt.clear();previousStage=null;lastSnapshotAt=-Infinity;previousPhysicsTotal=previousSnapshotTotal=0;
            drawSampler.reset();snapshotCount=snapshotTotalMs=snapshotMaxMs=0;renderCount=0;intervalCount=0;allFrames=0;lastFrame=null;frameStart=null;
            physicsCount=0;physicsTotalMs=0;physicsMaxMs=0;physicsPhases.clear();gpuCount=0;
            updateCount=sceneCount=rafCount=betweenCount=0;updateStart=updateEnd=sceneStart=lastRaf=null;
            pendingTerrain=terrainSince=terrainLastMs=null;terrainPeak=terrainBatches=0;
            longSupported=false;longCount=longTotal=longMax=0;recentLongTasks.length=0;visibleLast=null;hiddenTransitions=0;
        }
        function beforeUpdate(){sceneStart=updateStart=now();updateEnd=null;}
        function afterUpdate(){
            if(updateStart===null)return;
            updateEnd=now();const elapsed=updateEnd-updateStart;updateStart=null;
            if(Number.isFinite(elapsed)&&elapsed>=0&&elapsed<60000)record(update,updateCount++,elapsed);
        }
        function watchRaf(generation){
            if(!requestFrame||!running||generation!==rafGeneration)return;
            rafHandle=requestFrame(timestamp=>{
                if(!running||generation!==rafGeneration)return;
                rafHandle=null;
                if(noteVisibility()&&Number.isFinite(timestamp)){
                    const gap=lastRaf===null?null:timestamp-lastRaf;
                    if(gap!==null&&gap>=1&&gap<=250){record(raf,rafCount++,gap);onAnimationGap(gap);}
                    lastRaf=timestamp;
                }else lastRaf=null;
                watchRaf(generation);
            });
        }
        function recordTerrainProgress(pending){
            if(!running||!Number.isFinite(pending)||pending<0)return;
            pendingTerrain=pending;terrainPeak=Math.max(terrainPeak,pending);
            if(pending>0&&terrainSince===null)terrainSince=now();
            if(pending===0&&terrainSince!==null){terrainLastMs=Math.max(0,now()-terrainSince);terrainSince=null;terrainBatches++;}
        }
        function pre(){
            drawSampler.start(allFrames);gpuSampler?.pre();
            frameStart=now();
            if(!Number.isFinite(frameStart))frameStart=null;
            if(frameStart===null)return;
            if(updateEnd!==null&&frameStart>=updateEnd&&frameStart-updateEnd<60000)record(between,betweenCount++,frameStart-updateEnd);
            if(noteVisibility()&&lastFrame!==null){
                const gap=frameStart-lastFrame;
                // Request-render / background / paused periods must not be
                // mistaken for dropped frames during continuously rendered motion.
                const continuous=isContinuous();
                if(gap>=1&&(gap<=250||(continuous&&gap<60000)))record(interval,intervalCount++,gap);
                if(continuous&&previousRender!==null&&gap>=1&&gap<60000)noteGap(gap);
                else {lastNativeCounts=null;lastNativeChange=null;previousGapAt=cadence=null;microAt.clear();}
            }
            updateEnd=null;previousPhysicsTotal=physicsTotalMs;previousSnapshotTotal=snapshotTotalMs;
            previousRender=null;previousStage=flightStage();
            lastFrame=noteVisibility()&&Number.isFinite(frameStart)?frameStart:null;
            if(lastFrame===null){lastNativeCounts=null;lastNativeChange=null;previousGapAt=cadence=null;microAt.clear();}
        }
        function post(){
            drawSampler.finish(true);gpuSampler?.post();
            if(frameStart===null)return;
            const elapsed=now()-frameStart;frameStart=null;
            if(Number.isFinite(elapsed)&&elapsed>=0&&elapsed<60000){
                if(isContinuous()&&lastFrame!==null)previousRender=Math.round(elapsed*10)/10;
                record(render,renderCount++,elapsed);allFrames++;observeNativeRender();
                if(sceneStart!==null){const total=now()-sceneStart;if(Number.isFinite(total)&&total>=0&&total<60000)record(sceneCpu,sceneCount++,total);}
                sceneStart=null;
            }
        }
        function recordLongTasks(entries){
            for(const entry of entries){
                if(!Number.isFinite(entry.startTime)||entry.startTime<longStarted||!Number.isFinite(entry.duration)||entry.duration<50)continue;
                longCount++;longTotal+=entry.duration;longMax=Math.max(longMax,entry.duration);
                // Same time origin as frameHitches.atMs; not a causal attribution.
                recentLongTasks[(longCount-1)%16]={sequence:longCount,atMs:Math.round((entry.startTime-longStarted)*10)/10,durationMs:Math.round(entry.duration*10)/10};
            }
        }
        function stop(){
            if(!running)return;
            noteVisibility();visibilityTarget?.removeEventListener?.('visibilitychange',noteVisibility);
            running=false;drawSampler.finish(false);if(longObserver){recordLongTasks(longObserver.takeRecords?.()??[]);longObserver.disconnect();longObserver=null;}removePre?.();removePost?.();removeUpdate?.();removeUpdated?.();
            removePre=removePost=removeUpdate=removeUpdated=null;frameStart=updateStart=sceneStart=null;gpuSampler?.clear();
            rafGeneration++;if(rafHandle!==null)cancelFrame?.(rafHandle);rafHandle=null;lastRaf=null;
        }
        function start({gpuTiming=true,physicsPhases:phaseTiming=true}={}){
            if(disposed)throw Error('Scene timing is disposed');
            if(running)return;
            if(typeof gpuTiming!=='boolean')throw Error('Invalid GPU timing option');
            if(typeof phaseTiming!=='boolean')throw Error('Invalid physics timing option');
            gpuTimingEnabled=gpuTiming;physicsPhaseTiming=phaseTiming;reset();onStart();running=true;longStarted=now();
            visibilityTarget?.addEventListener?.('visibilitychange',noteVisibility);noteVisibility();
            if(Observer?.supportedEntryTypes?.includes('longtask'))try{
                const observer=new Observer(list=>{if(running&&longObserver===observer)recordLongTasks(list.getEntries());});
                observer.observe({type:'longtask',buffered:false});longObserver=observer;longSupported=true;
            }catch(_){longObserver=null;}
            const gl=gpuContext();info=rendererInfo(gl);
            gpuSampler=gpuTimingEnabled?gpuTimer(gl,ms=>record(gpu,gpuCount++,ms)):null;
            removeUpdate=scene.preUpdate?.addEventListener(beforeUpdate);
            removeUpdated=scene.postUpdate?.addEventListener(afterUpdate);
            removePre=scene.preRender.addEventListener(pre);
            removePost=scene.postRender.addEventListener(post);
            watchRaf(++rafGeneration);
        }
        function measurePhysicsStep(integrate,dt){
            if(!running)return integrate(dt);
            const started=now();
            try{return integrate(dt);}finally{
                const elapsed=now()-started;
                if(Number.isFinite(elapsed)&&elapsed>=0){record(physics,physicsCount++,elapsed);physicsTotalMs+=elapsed;physicsMaxMs=Math.max(physicsMaxMs,elapsed);}
            }
        }
        function measurePhysicsPhase(name,call){
            if(!running||!physicsPhaseTiming)return call();
            const started=now();try{return call();}finally{
                const elapsed=now()-started;
                if(Number.isFinite(elapsed)&&elapsed>=0){let p=physicsPhases.get(name);
                    if(!p&&physicsPhases.size<16){p={count:0,totalMs:0,maxMs:0};physicsPhases.set(name,p);}
                    if(p){p.count++;p.totalMs+=elapsed;p.maxMs=Math.max(p.maxMs,elapsed);}}
            }
        }
        function snapshot(){
            const snapshotStart=now();lastSnapshotAt=snapshotStart;
            if(longObserver)recordLongTasks(longObserver.takeRecords?.()??[]);
            const renderMs=samples(render,renderCount),intervalMs=samples(interval,intervalCount);
            const resourceStart=now(),resource=resources(),resourceMs=Math.max(0,now()-resourceStart),physicsMs=samples(physics,physicsCount),gpuMs=samples(gpu,gpuCount);
            const totalIntervalMs=intervalMs.reduce((sum,ms)=>sum+ms,0);
            const updateMs=samples(update,updateCount),sceneMs=samples(sceneCpu,sceneCount),rafMs=samples(raf,rafCount);
            const sortedRaf=rafMs.slice().sort((a,b)=>a-b),rafFast=sortedPercentile(sortedRaf,.1),rafMedian=sortedPercentile(sortedRaf,.5);
            const stats=summarize,physicsStats=stats(physicsMs),renderStats=stats(renderMs),gpuStats=stats(gpuMs),intervalStats=stats(intervalMs);
            const canvas=scene.canvas??viewer.canvas;
            const gl=running?gpuContext():null;
            if(running&&resource.pendingTerrainTiles!==pendingTerrain)recordTerrainProgress(resource.pendingTerrainTiles);
            const finite=v=>Number.isFinite(v)?v:null;
            const commands=scene.frameState?.commandList,passes={};
            // Observed list, not executed draw calls; cap analysis cost.
            const commandStart=now();
            if(Array.isArray(commands))for(let i=0,n=Math.min(8192,commands.length);i<n;i++){
                const pass=commands[i]?.pass,key=Number.isInteger(pass)&&pass>=0&&pass<=32?String(pass):'unknown';passes[key]=(passes[key]??0)+1;
            }
            const commandScanMs=Math.max(0,now()-commandStart);
            const result={running,rendererVisibility:visibilityStatus(),frames:allFrames,frameAgeMs:lastFrame===null?null:Math.max(0,now()-lastFrame),continuous:isContinuous(),renderFps:totalIntervalMs>0?1000*intervalMs.length/totalIntervalMs:null,renderSamples:renderMs.length,intervalSamples:intervalMs.length,
                renderer:info,graphicsRaster:{...resource.flightMsaa,resolutionScale:finite(viewer.resolutionScale),msaaSamples:finite(scene.msaaSamples)},canvas:{width:finite(canvas?.width),height:finite(canvas?.height),cssWidth:finite(canvas?.clientWidth),cssHeight:finite(canvas?.clientHeight),bufferWidth:finite(gl?.drawingBufferWidth),bufferHeight:finite(gl?.drawingBufferHeight),devicePixelRatio:finite(globalThis.devicePixelRatio),resolutionScale:finite(viewer.resolutionScale)},
                animationCadence:{samples:rafMs.length,fastHz:rafFast>0?1000/rafFast:null,medianHz:rafMedian>0?1000/rafMedian:null,p95Ms:sortedPercentile(sortedRaf,.95)},
                cpuUpdateMs:stats(updateMs),cpuSceneMs:stats(sceneMs),cpuBetweenUpdateAndRenderMs:stats(samples(between,betweenCount)),
                mainThreadLongTasks:{supported:longSupported,count:longCount,totalMs:longTotal,maxMs:longMax,recent:{...recentLongTasks}},
                radioRenderer:resource.radioRenderer??null,adaptiveRendering:resource.adaptiveRendering??null,infrastructure:resource.infrastructure??null,sceneTileLoading:resource.sceneTileLoading??null,bridgeSupports:resource.bridgeSupports??null,bridgeCommands:resource.bridgeCommands??null,
                // Command list is an observed Cesium list, not actual GPU draw calls.
                sceneCommands:{count:finite(commands?.length),observedPasses:passes,executedSample:drawSampler.snapshot(allFrames),passScanTruncated:Array.isArray(commands)&&commands.length>8192},
                terrainProvider:resource.terrainProvider??null,terrainRequests:resource.terrainRequests??null,layerStats:resource.layerStats??null,terrainStreaming:{pending:pendingTerrain,peak:terrainPeak,activeMs:terrainSince===null?null:Math.max(0,now()-terrainSince),lastBatchMs:terrainLastMs,batches:terrainBatches},
                physicsStep:{count:physicsCount,samples:physicsMs.length,totalMs:physicsTotalMs,
                    p50Ms:physicsStats.p50,p95Ms:physicsStats.p95,maxMs:physicsMaxMs},
                cpuRenderMs:{p50:renderStats.p50,p95:renderStats.p95,max:renderStats.max},
                gpuRenderMs:{enabled:gpuTimingEnabled,supported:gpuSampler?.supported??false,samples:gpuMs.length,p50:gpuStats.p50,p95:gpuStats.p95,max:gpuStats.max},
                physicsPhaseTiming,physicsHeightCache:resource.physicsHeightCache??null,activeFlightBenchmark:resource.activeFlightBenchmark??null,physicsPhases:Object.fromEntries([...physicsPhases].map(([name,p])=>[name,{...p}])),flightStartup:resource.flightStartup??null,
                pendingTerrainTiles:resource.pendingTerrainTiles??null,scenery:resource.scenery??null,flightPhysics:resource.flightPhysics??null,
                frameHitches:{count:hitchCount,peak:hitchPeak,recent:{...hitches}},
                nativeRenderWork:JSON.parse(JSON.stringify(nativeRenderWork)),
                frameStalls:{total:{...stalls.total},firstTurn:{...stalls.firstTurn},reverse:{...stalls.reverse},afterReverse:{...stalls.afterReverse}},
                framePacingMs:{p50:intervalStats.p50,p95:intervalStats.p95,max:intervalStats.max},
                over33Ms:intervalMs.filter(ms=>ms>33.34).length,
                over100Ms:intervalMs.filter(ms=>ms>100).length,
                // Cesium's tileset estimate does not include terrain or full GPU allocations.
                tilesets:{resident:resource.resident??0,visible:resource.visible??0,pending:resource.pending??0,
                    estimatedBytes:resource.estimatedTilesetBytes??0},
                caveat:'CPU callback timing is not GPU time; scene timing covers observed Cesium callbacks only, rAF cadence is not physical display refresh, terrain busy time is wall time not processing time; GPU samples require WebGL2 timer-query support. Frame pacing is not idle FPS. Memory is not full GPU allocation.'};
            const wallMs=Math.max(0,now()-snapshotStart);snapshotCount++;snapshotTotalMs+=wallMs;snapshotMaxMs=Math.max(snapshotMaxMs,wallMs);
            result.diagnosticCollection={count:snapshotCount,totalMs:snapshotTotalMs,maxMs:snapshotMaxMs,lastMs:wallMs,resourceMs,commandScanMs};
            return result;
        }
        return {start,stop,snapshot,visibilityStatus,measurePhysicsStep,measurePhysicsPhase,recordTerrainProgress,get running(){return running;},get detailedPhysics(){return running&&physicsPhaseTiming;},dispose(){if(disposed)return;stop();disposed=true;reset();}};
    }
    // Independent from Developer recording: bounded, non-overlapping frame windows.
    function adaptiveConfiguration(value={}){
        const enabled=value.adaptiveRendering??false,targetFps=value.adaptiveTargetFps??60,
            maxSse=value.adaptiveMaxStructuresSse??48,minScale=value.adaptiveMinRenderScale??null;
        if(typeof enabled!=='boolean'||![30,60,90,120].includes(targetFps)||![24,32,40,48,64].includes(maxSse)||
            (minScale!==null&&(!Number.isFinite(minScale)||minScale<.4||minScale>1)))throw Error('Invalid adaptive rendering settings');
        return {enabled,targetFps,maxSse,minScale};
    }
    function createAdaptive({now=()=>performance.now(),apply=()=>{}}={}){
        let cfg=adaptiveConfiguration(),level=0,reason='disabled',lastAdjustment=null,changes=0,frames=[],cadence=[],last=null,start=null,evaluated=null,
            bad=0,good=0,lastChange=-Infinity,loadingSince=null,lastLoading=null,fastHz=null,p50=null,p95=null,interruptions=null,effectiveTarget=60,
            cadenceSamples=0,loadingGrace=false,loadingRatio=null,peakLevel=0,degradations=0,recoveries=0;
        let thermalStatus=null,thermalAt=-Infinity,thermalPressure=0,thermalCoolSince=null,thermalChanges=0;
        function thermalSnapshot(){return {thermalStatus,thermalPressure,thermalAgeMs:thermalStatus===null?null:Math.max(0,now()-thermalAt),thermalTargetFps:thermalPressure===0?null:Math.min(cfg.targetFps,thermalPressure===1?60:30),thermalChanges};}
        function refreshThermal(timestamp){
            let next=thermalPressure;
            if(!cfg.enabled||thermalStatus===null||timestamp-thermalAt>15000){next=0;thermalCoolSince=null;}
            else if(thermalStatus>=2){next=thermalStatus>=3?2:Math.max(1,thermalPressure);thermalCoolSince=null;}
            else {thermalCoolSince??=timestamp;if(timestamp-thermalCoolSince>=15000)next=0;}
            if(next!==thermalPressure){thermalPressure=next;thermalChanges++;apply(level,cfg);}
        }
        function setThermalStatus(value){
            if(value!==null&&(!Number.isInteger(value)||value<0||value>6))throw Error('Invalid thermal status');
            thermalStatus=value;thermalAt=now();refreshThermal(thermalAt);
        }
        function resetWindow(){frames=[];cadence=[];last=start=evaluated=null;bad=good=0;loadingSince=lastLoading=null;loadingGrace=false;loadingRatio=null;}
        function configure(value){cfg=adaptiveConfiguration(value);level=0;changes=0;lastAdjustment=null;lastChange=now();fastHz=p50=p95=interruptions=null;cadenceSamples=peakLevel=degradations=recoveries=0;
            effectiveTarget=cfg.targetFps;reason=cfg.enabled?'baseline':'disabled';thermalStatus=null;thermalAt=-Infinity;thermalPressure=0;thermalCoolSince=null;thermalChanges=0;resetWindow();apply(level,cfg);}
        function suspend(){if(last!==null){resetWindow();if(cfg.enabled)reason='paused';}}
        function noteCadence(gap){
            if(!cfg.enabled||!Number.isFinite(gap)||gap<4||gap>250)return;
            cadence.push(gap);cadenceSamples++;if(cadence.length>96)cadence.shift();
            if(cadence.length<32||cadenceSamples%16!==0)return;
            // A busy device skips rAF slots. Require repeated fast intervals,
            // not a uniformly fast window, and never lower established evidence.
            const low=percentile(cadence,.1),cluster=cadence.filter(v=>v>=low*.85&&v<=low*1.15);
            if(low<=20&&cluster.length>=8){const hz=1000/percentile(cluster,.5);fastHz=Math.max(fastHz??0,hz);cadence=cadence.slice(-16);}
        }
        function observe(timestamp,{active=true,loading=false,cadenceMs=null,frameCap=null,maxLevel=4}={}){
            if(!cfg.enabled||!active){if(last!==null)suspend();return;}
            if(!Number.isFinite(timestamp))return;
            refreshThermal(timestamp);
            if(level>maxLevel){level=maxLevel;changes++;reason=lastAdjustment='quality-limit-changed';lastChange=timestamp;bad=good=0;apply(level,cfg);}
            if(loading){if(lastLoading===null||timestamp-lastLoading>=10000)loadingSince=timestamp;lastLoading=timestamp;}
            noteCadence(cadenceMs);
            if(last===null){last=start=evaluated=timestamp;return;}
            const gap=timestamp-last;if(gap<1)return;last=timestamp;
            frames.push({at:timestamp,gap:Math.min(gap,60000),loading});
            while(frames.length>600||(frames.length>1&&frames[0].at<timestamp-3000))frames.shift();
            if(timestamp-start<3000||timestamp-evaluated<1000||frames.length<2)return;
            evaluated=timestamp;
            effectiveTarget=Math.min(cfg.targetFps,Number.isFinite(frameCap)&&frameCap>0?frameCap:Infinity,
                fastHz===null?Infinity:Math.max(1,Math.round(fastHz/5)*5));
            effectiveTarget=Math.min(effectiveTarget,thermalSnapshot().thermalTargetFps??Infinity);
            const budget=1000/effectiveTarget,values=frames.map(f=>f.gap);p50=percentile(values,.5);p95=percentile(values,.95);
            interruptions=values.filter(v=>v>Math.max(33.34,budget*2)).length/values.length;
            loadingRatio=frames.filter(f=>f.loading).length/frames.length;
            loadingGrace=loadingRatio>.15&&loadingSince!==null&&timestamp-loadingSince<3000;
            const overloaded=p50>budget*1.15||p95>budget*1.8||interruptions>.08;
            const recovering=p50<=budget*1.05&&p95<=budget*1.25&&interruptions<=.02;
            const thermalFloor=Math.min(maxLevel,thermalPressure);
            if(level<thermalFloor&&timestamp-lastChange>=5000){level++;changes++;degradations++;peakLevel=Math.max(peakLevel,level);reason=lastAdjustment='thermal-pressure';lastChange=timestamp;bad=good=0;apply(level,cfg);return;}
            if(loadingGrace){bad=good=0;reason='loading-grace';return;}
            bad=overloaded?bad+1:0;good=recovering?good+1:0;
            if(bad>=3&&level<maxLevel&&timestamp-lastChange>=5000){level++;reason='sustained-load';}
            else if(good>=15&&level>thermalFloor&&timestamp-lastChange>=10000){level--;reason='recovery';}
            else {reason=overloaded?(level>=maxLevel?'quality-limit':'load-observed'):recovering?'headroom':'stable';return;}
            changes++;if(reason==='sustained-load')degradations++;else recoveries++;peakLevel=Math.max(peakLevel,level);lastAdjustment=reason;lastChange=timestamp;bad=good=0;apply(level,cfg);
        }
        return {configure,suspend,observe,noteCadence,setThermalStatus,thermalSnapshot,settings:()=>cfg,level:()=>level,
            snapshot:()=>({policyVersion:3,...thermalSnapshot(),enabled:cfg.enabled,level,peakLevel,reason,lastAdjustment,changes,degradations,recoveries,targetFps:cfg.targetFps,effectiveTargetFps:effectiveTarget,
                cadenceHz:fastHz,cadenceSamples,loadingGrace,loadingRatio,p50Ms:p50,p95Ms:p95,interruptionRatio:interruptions,overloadWindows:bad,recoveryWindows:good,
                maxStructuresSse:cfg.maxSse,minRenderScale:cfg.minScale})};
    }
    // Pure policy. Native depth-pick collision consumes rendered source geometry.
    // Do not change its tileset detail or framebuffer resolution while enabled.
    function adaptiveOverrides(level,cfg,{baselineSse,baselineScale,depthCollision=true,terrainCollision=true}){
        const maxSse=Math.max(baselineSse,cfg.maxSse),minScale=Math.min(baselineScale,cfg.minScale??baselineScale);
        const canScale=!depthCollision&&!terrainCollision&&minScale<baselineScale;
        const canSse=!depthCollision&&maxSse>baselineSse;
        return {maxLevel:canScale?4:canSse?3:2,discoveryPressure:level>=1?Math.min(2,level):0,obstaclePressure:level>=1?Math.min(2,level):0,
            structuresSse:depthCollision||level<3?baselineSse:Math.min(maxSse,baselineSse*(level===3?1.5:2)),
            renderScale:depthCollision||terrainCollision||level<4?baselineScale:Math.max(minScale,baselineScale-.1),depthCollisionLocked:depthCollision,renderScaleLocked:!canScale};
    }
    // Cooperative admission for optional infrastructure work. Critical work
    // is never queued here: its measured cost reduces the next optional budget.
    // Network/RF reservations are bounded, and each optional lane ages so
    // continuous radio work cannot permanently prevent initial discovery.
    function createInfrastructureScheduler({now=()=>performance.now(),active=()=>true,
        frameMs=()=>16.7,frameGapMs=frameMs,targetFps=()=>60,pressure=()=>0,hasBridgeGeometry=()=>true,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
        const lanes=['bridgePick','bridgeGeometry','obstacleGeometry','terrainRefinement','bridgeTerrain'];
        const waiting=new Map(), costs=new Map(),admittedLanes=new Set(),gaps=[];let gapP95=null,checks=0;let used=0,admitted=0,headroom=0,fastFrames=0,rf=0,urgentRf=0,rfSince=0,radioGraceUntil=-Infinity,criticalAt=-Infinity,metrics=null;
        function beginFrame(){used=0;admitted=0;admittedLanes.clear();
            if(!active()){radioGraceUntil=-Infinity;headroom=fastFrames=checks=0;gapP95=null;gaps.length=0;waiting.clear();return;}
            const target=1000/Math.max(30,Math.min(120,targetFps()||60)),frame=frameMs();
            const gap=frameGapMs();if(Number.isFinite(gap)&&gap>0){gaps.push(gap);if(gaps.length>60)gaps.shift();}
            if(++checks%10===0&&gaps.length>=20)gapP95=percentile(gaps,.95);
            if(Number.isFinite(frame)&&frame<target*.8)fastFrames=Math.min(60,fastFrames+1);
            else fastFrames=Math.max(0,fastFrames-4);
            if(frame>target*1.1||fastFrames<8||(gapP95!=null&&gapP95>target*1.5))headroom=0;
            else if(fastFrames>=20)headroom=frame<target*.65?2:1;
        }
        function count(key,n=1){if(metrics)metrics[key]=(metrics[key]??0)+n;}
        function reserveRadio(urgent=false){if(!rf)rfSince=now();rf++;if(urgent){urgentRf++;count('urgentRadioReservations');}count('radioReservations');let released=false;
            return ()=>{if(released)return;released=true;rf=Math.max(0,rf-1);if(urgent){urgentRf=Math.max(0,urgentRf-1);if(!rf&&!headroom)radioGraceUntil=now()+40;}};}
        function critical(cost){criticalAt=now();used+=Math.max(0,cost||0);count('criticalCalls');count('criticalMs',Math.max(0,cost||0));}
        function admit(lane){if(!lanes.includes(lane))throw Error('Unknown infrastructure lane');
            if(!active()){waiting.delete(lane);return true;}
            const time=now();for(const [key,w] of waiting)if(time-w.last>500)waiting.delete(key);
            const w=waiting.get(lane)??{since:time,last:time};w.last=time;waiting.set(lane,w);
            const age=time-w.since,oldest=Math.min(...[...waiting.values()].map(x=>x.since));
            const target=1000/Math.max(30,Math.min(120,targetFps()||60));
            const budget=Math.max(1,Math.min(headroom?8:6,target-Math.min(target-1,Math.max(0,frameMs()-8))))/(1+Math.max(0,pressure())*.5);
            const predicted=costs.get(lane)??1;
            const initialBridge=lane==='bridgePick'&&!hasBridgeGeometry();
            const motionReserve=urgentRf>0&&!headroom&&!initialBridge;
            const deadline=initialBridge?(headroom?40:100):(headroom?100:motionReserve?350:250);
            const reserved=rf>0&&time-rfSince<(motionReserve?350:250)&&age<deadline;
            const recentCritical=time-criticalAt<8&&age<deadline;
            const publishingGrace=!initialBridge&&time<radioGraceUntil&&age<deadline;
            if(publishingGrace)count('radioPublicationGraceDeferrals');
            if(admitted>=1+headroom||admittedLanes.has(lane)||reserved||recentCritical||publishingGrace||w.since>oldest||
                (admitted>0&&used+predicted>budget)||(used+predicted>budget&&age<deadline)){
                count(lane+'Deferred');return false;}
            waiting.delete(lane);admitted++;admittedLanes.add(lane);count(lane+'Admitted');count(lane+'WaitMs',age);return true;
        }
        function record(lane,cost){cost=Math.max(0,Number.isFinite(cost)?cost:0);used+=cost;costs.set(lane,(costs.get(lane)??cost)*.75+cost*.25);count(lane+'Ms',cost);}
        async function wait(lane,signal){const start=now();try{while(true){signal?.throwIfAborted?.();if(admit(lane))return Math.max(0,now()-start);await sleep(12);}}finally{if(signal?.aborted)waiting.delete(lane);}}
        // A single low-priority tile may be warmed during steady fast
        // motion even when the frame target has no spare rendering capacity.
        // Never compete with a reserved RF call, an optional queue or a stall.
        function canWarmMotionTile(){
            const time=now(),frame=frameMs();
            return active()&&rf===0&&time>=radioGraceUntil&&time-criticalAt>=8&&
                pressure()===0&&waiting.size===0&&admitted===0&&used===0&&
                gapP95!==null&&gapP95<=100&&frame>0&&frame<=60&&frameGapMs()<=85;
        }
        return {beginFrame,admit,record,wait,critical,canWarmMotionTile,anticipateCritical(){criticalAt=now();},reserveRadio,canPrefetchRadio(){return active()&&rf===0&&now()>=radioGraceUntil&&headroom>0&&waiting.size===0&&pressure()===0;},setDiagnosticsEnabled(v){if(v)metrics??=Object.fromEntries(['radioReservations','urgentRadioReservations','radioPublicationGraceDeferrals','criticalCalls','criticalMs',...lanes.flatMap(l=>['Admitted','Deferred','WaitMs','Ms'].map(k=>l+k))].map(k=>[k,0]));else metrics=null;},
            diagnostics(){return metrics?{...metrics,radioActive:rf,urgentRadioActive:urgentRf,waitingLanes:waiting.size,headroom,admissionLimit:1+headroom,fastFrames,frameGapP95Ms:gapP95}:null;}};
    }
    return {create,percentile,gpuTimer,createAdaptive,adaptiveConfiguration,adaptiveOverrides,createInfrastructureScheduler};
});
