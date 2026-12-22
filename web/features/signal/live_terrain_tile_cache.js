// Transient, provider-scoped cache of *highest available* Cesium terrain tiles.
// Unlike exact-position memoization, a decoded tile can answer new coordinates
// on the moving flight ray without another network request. Never persisted.
(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVLiveTerrainTileCache=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    // A worker-local latitude index for immutable meshes. Store triangle
    // offsets in source order so shared edges and overlaps keep first-hit
    // semantics. Oversized or very long triangles can defeat subdivision.
    function indexQuantized(vertices,indices,budget){
        const n=vertices.length/3,offsets=new Uint32Array(17);
        if(!Number.isInteger(n)||indices.length%3||indices.length<1536||
            budget<offsets.byteLength+indices.length/3*4)return null;
        const limit=Math.min(indices.length,Math.floor((budget-offsets.byteLength)/4));
        let total=0,refs;
        for(let pass=0;pass<2;pass++){
            const cursor=pass?offsets.slice():null;
            for(let j=0;j<indices.length;j+=3){
                const a=vertices[n+indices[j]],b=vertices[n+indices[j+1]],c=vertices[n+indices[j+2]];
                const lo=Math.min(a,b,c)>>>11,hi=Math.max(a,b,c)>>>11;
                if(hi>15)return null;
                if(!pass&&(total+=hi-lo+1)>limit)return null;
                for(let k=lo;k<=hi;k++){
                    if(pass)refs[cursor[k]++]=j;
                    else offsets[k+1]++;
                }
            }
            if(!pass){
                for(let k=1;k<=16;k++)offsets[k]+=offsets[k-1];
                refs=new Uint32Array(total);
            }
        }
        return {offsets,refs,bytes:offsets.byteLength+refs.byteLength};
    }
    // Pinned Cesium 1.145 unmeshed QuantizedMeshTerrainData interpolation.
    // Same triangle order, UV clamp, barycentric epsilon and height lerp as
    // interpolateHeight. No approximation, extrapolation or lower LOD.
    // Cesium is Apache-2.0 licensed; see web/cesium/LICENSE.md.
    function interpolateQuantized({vertices,indices,min,max,rect,points,index=null}){
        const n=vertices?.length/3;
        if(!(vertices instanceof Uint16Array)||!Number.isInteger(n)||n<3||n>250000||
            !(indices instanceof Uint16Array||indices instanceof Uint32Array)||indices.length%3||indices.length>1500000||
            !Number.isFinite(min)||!Number.isFinite(max)||max<min||!rect||
            ![rect.west,rect.south,rect.width,rect.height].every(Number.isFinite)||rect.width<=0||rect.height<=0||
            !(points instanceof Float64Array)||points.length%2||points.length>2048)throw Error('Unsupported quantized RF tile');
        const result=new Float64Array(points.length/2);result.fill(NaN);
        for(let i=0;i<points.length;i+=2){
            if(!Number.isFinite(points[i])||!Number.isFinite(points[i+1]))continue;
            const u=Math.min(Math.max((points[i]-rect.west)/rect.width,0),1)*32767;
            const v=Math.min(Math.max((points[i+1]-rect.south)/rect.height,0),1)*32767;
            const band=v>>>11,end=index?index.offsets[band+1]:indices.length;
            for(let k=index?index.offsets[band]:0;k<end;k+=index?1:3){
                const j=index?index.refs[k]:k;
                const a=indices[j],b=indices[j+1],c=indices[j+2];
                const ax=vertices[a],ay=vertices[n+a],bx=vertices[b],by=vertices[n+b],cx=vertices[c],cy=vertices[n+c];
                if(!(u>=Math.min(ax,bx,cx)&&u<=Math.max(ax,bx,cx)&&v>=Math.min(ay,by,cy)&&v<=Math.max(ay,by,cy)))continue;
                const l=ax-cx,f=cx-bx,d=by-cy,p=ay-cy,g=1/(d*l+f*p),m=v-cy,y=u-cx;
                const wa=(d*y+f*m)*g,wb=(-p*y+l*m)*g,wc=1-wa-wb;
                if(wa>=-1e-15&&wb>=-1e-15&&wc>=-1e-15){
                    const t=(wa*vertices[2*n+a]+wb*vertices[2*n+b]+wc*vertices[2*n+c])/32767;
                    result[i/2]=(1-t)*min+t*max;break;
                }
            }
        }
        return result;
    }
    const interpolationWorkerUrl=typeof document!=='undefined'&&document.currentScript?.src?
        new URL('./live_terrain_interpolation_worker.js',document.currentScript.src).href:null;
    function createInterpolationWorker({C,workerFactory=interpolationWorkerUrl&&typeof Worker==='function'&&
        !/Android|iPhone|iPad|iPod/i.test(globalThis.navigator?.userAgent??'')&&
        !(globalThis.navigator?.platform==='MacIntel'&&(globalThis.navigator?.maxTouchPoints??0)>1)&&
        !(Number.isFinite(globalThis.navigator?.deviceMemory)&&globalThis.navigator.deviceMemory<=4)?
        ()=>new Worker(interpolationWorkerUrl):null,minWork=2000000,maxMeshBytes=8*1024*1024,maxMeshes=32,jobTimeoutMs=500,clock=()=>performance.now(),timers={setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)}}={}){
        if(!Number.isSafeInteger(minWork)||minWork<1||!Number.isSafeInteger(maxMeshBytes)||maxMeshBytes<0||!Number.isSafeInteger(maxMeshes)||maxMeshes<0||!Number.isFinite(jobTimeoutMs)||jobTimeoutMs<=0)throw Error('Invalid interpolation worker budget');
        let worker=null,sequence=0,idle=null,meshSequence=0,meshBytes=0;
        const pending=new Map(),resident=new Map();let meshIdentity=new WeakMap();
        // Keep only sample-only (immutable, provider-scoped) mesh snapshots.
        // FIFO worker messages make eviction safe even for queued samples.
        function forget(id,dropped){
            const entry=resident.get(id);if(!entry)return;
            resident.delete(id);meshBytes-=entry.bytes;dropped.push(id);stats.workerMeshEvictions++;
            stats.workerMeshBytes=meshBytes;stats.workerMeshEntries=resident.size;
        }
        const stats={workerSupported:!!workerFactory&&C?.VERSION==='1.145.0',workerIndexedJobs:0,workerJobs:0,workerCompleted:0,workerFallbacks:0,workerBusyFallbacks:0,workerPoints:0,workerComputeMs:0,workerWallMs:0,workerCopiedBytes:0,workerCheapFallbacks:0,workerMeshHits:0,workerMeshUploads:0,workerMeshEvictions:0,workerMeshBytes:0,workerMeshEntries:0,workerMeshPeakBytes:0};
        function stop(){
            if(idle!==null)timers.clearTimeout(idle);idle=null;
            const old=worker;worker=null;try{old?.terminate();}catch(_){}
            resident.clear();meshIdentity=new WeakMap();meshBytes=0;stats.workerMeshBytes=stats.workerMeshEntries=0;
            for(const job of pending.values()){timers.clearTimeout(job.timer);stats.workerFallbacks++;job.resolve(null);}pending.clear();
        }
        function run(tile,rect,points){
            // Never bypass a quarantine/custom interpolation override or use
            // pre-mesh heights for a tile Cesium has already meshed.
            if(!stats.workerSupported||!C.QuantizedMeshTerrainData||(!(tile instanceof C.QuantizedMeshTerrainData)&&tile.fpvRfOnlyQuantized!==true)||
                tile.interpolateHeight!==C.QuantizedMeshTerrainData.prototype.interpolateHeight||tile._mesh||
                !(tile._quantizedVertices instanceof Uint16Array)||!(tile._indices instanceof Uint16Array||tile._indices instanceof Uint32Array)||
                tile._quantizedVertices.length>750000||tile._indices.length>1500000||points.length>1024)return null;
            // Build 173 measured ~30 ms worker wall time per sub-ms compute
            // job. Preserve the exact in-process Cesium path for small jobs.
            if(tile._indices.length*points.length<minWork){stats.workerCheapFallbacks++;return null;}
            if(pending.size>=4){stats.workerBusyFallbacks++;return null;}
            if(idle!==null)timers.clearTimeout(idle);idle=null;
            try{
                if(!worker){
                    const current=worker=workerFactory();
                    current.onmessage=({data})=>{
                        if(worker!==current)return;const job=pending.get(data?.id);if(!job)return;
                        pending.delete(data.id);timers.clearTimeout(job.timer);
                        const heights=data.heights,valid=heights instanceof Float64Array&&heights.length===job.length&&heights.every(h=>Number.isFinite(h)&&Math.abs(h)<=100000);
                        if(valid){if(data.indexed)stats.workerIndexedJobs++;stats.workerCompleted++;stats.workerComputeMs+=Number.isFinite(data.computeMs)?Math.max(0,data.computeMs):0;stats.workerWallMs+=Math.max(0,clock()-job.start);}
                        else{
                            stats.workerFallbacks++;job.resolve(null);
                            // A malformed reply (including a cache miss) cannot
                            // leave the mirrored residency table out of sync.
                            stop();return;
                        }
                        job.resolve(heights);
                        if(!pending.size)idle=timers.setTimeout(stop,10000);
                    };
                    current.onerror=()=>{if(worker===current)stop();};
                    current.onmessageerror=current.onerror;
                }
                const coordinates=new Float64Array(points.length*2),dropped=[];
                points.forEach((point,i)=>{coordinates[2*i]=point.longitude;coordinates[2*i+1]=point.latitude;});
                const bytes=tile._quantizedVertices.byteLength+tile._indices.byteLength;
                const cacheable=tile.fpvRfOnlyQuantized===true&&Object.isFrozen(tile)&&bytes<=maxMeshBytes&&maxMeshes>0;
                let entry=cacheable?meshIdentity.get(tile):null,meshId=null,vertices,indices;
                if(entry&&resident.has(entry.id)){
                    meshId=entry.id;resident.delete(meshId);resident.set(meshId,entry);stats.workerMeshHits++;
                }else{
                    vertices=tile._quantizedVertices.slice();indices=tile._indices.slice();
                    stats.workerCopiedBytes+=bytes;
                    if(cacheable){
                        while(resident.size>=maxMeshes||meshBytes+bytes>maxMeshBytes)forget(resident.keys().next().value,dropped);
                        meshId=++meshSequence;entry={id:meshId,bytes};meshIdentity.set(tile,entry);
                        resident.set(meshId,entry);meshBytes+=bytes;stats.workerMeshUploads++;
                        stats.workerMeshBytes=meshBytes;stats.workerMeshEntries=resident.size;stats.workerMeshPeakBytes=Math.max(meshBytes,stats.workerMeshPeakBytes);
                    }
                }
                const id=++sequence;stats.workerJobs++;stats.workerPoints+=points.length;stats.workerCopiedBytes+=coordinates.byteLength;
                const transfer=[coordinates.buffer];if(vertices)transfer.push(vertices.buffer,indices.buffer);
                return new Promise(resolve=>{
                    pending.set(id,{resolve,length:points.length,start:clock(),timer:timers.setTimeout(stop,jobTimeoutMs)});
                    try{worker.postMessage({id,meshId,dropped,vertices,indices,min:tile._minimumHeight,max:tile._maximumHeight,rect:{west:rect.west,south:rect.south,width:rect.width,height:rect.height},points:coordinates},transfer);}
                    catch(_){stop();}
                });
            }catch(_){stop();stats.workerFallbacks++;return null;}
        }
        return {run,reset:stop,stats};
    }
    // Closures preserve native Window timer receiver semantics; injected clocks still work.
    function create({C,capacity=128,ttlMs=120000,immutableTtlMs=ttlMs,clock=()=>performance.now(),tileTimeoutMs=12000,maxEstimatedBytes=48*1024*1024,
        timers={setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)},interpolationWorker=null}={}){
        if(!Number.isInteger(capacity)||capacity<1||capacity>256||!Number.isFinite(ttlMs)||ttlMs<1000)
            throw Error('Invalid live terrain tile cache limits');
        if(!Number.isFinite(immutableTtlMs)||immutableTtlMs<ttlMs)throw Error('Invalid immutable terrain cache TTL');
        if(!Number.isFinite(tileTimeoutMs)||tileTimeoutMs<=0)throw Error('Invalid live terrain tile timeout');
        if(!Number.isFinite(maxEstimatedBytes)||maxEstimatedBytes<65536)throw Error('Invalid live terrain cache byte budget');
        const interpolator=interpolationWorker??createInterpolationWorker({C,clock,timers});
        const tiles=new Map(),stationTiles=new Map(),speculativeTiles=new Map(),inFlight=new Map();
        // Four workers per profile; at most eight admitted foreground tile jobs
        // across overlapping/cancelled profiles of this provider generation.
        const foregroundLimit=8;
        let residentBytes=0;
        const stationCapacity=Math.min(32,Math.floor(capacity/4)),stationRadiusM=500;
        let station=null,stationEpoch=0;
        function setStation(point){
            const next=point&&Number.isFinite(point.longitude)&&Number.isFinite(point.latitude)&&Math.abs(point.longitude)<=180&&Math.abs(point.latitude)<=90?{longitude:point.longitude*Math.PI/180,latitude:point.latitude*Math.PI/180}:null;
            if(next?.longitude===station?.longitude&&next?.latitude===station?.latitude)return;
            station=next;stationEpoch++;
            // Moving or temporarily clearing the pilot changes eviction priority.
            // Retain provider-scoped geometry at its original age, never ray results.
            for(const [key,entry] of stationTiles){
                if(expired(entry)){remove(stationTiles,key);continue;}
                stationTiles.delete(key);entry.demoted=true;tiles.set(key,entry);
                counts.stationDemotions++;
            }
        }
        function nearStation(p){
            if(!station||!stationCapacity)return false;
            const dy=(p.latitude-station.latitude)*6371009,dx=(((p.longitude-station.longitude+3*Math.PI)%(2*Math.PI))-Math.PI)*6371009*Math.cos(station.latitude);
            return dx*dx+dy*dy<=stationRadiusM*stationRadiusM;
        }
        let generation=0,source=null,generationController=new AbortController();
        const counts={localIndexBuilds:0,localIndexedGroups:0,localIndexedPoints:0,localIndexRejected:0,tileRequests:0,tileCacheHits:0,fallbackSamples:0,nativeFallbackBatches:0,nativeFallbackTimeouts:0,nativeFallbackActive:0,nativeFallbackPeak:0,requestCancels:0,timeouts:0,byteEvictions:0,motionPrefetchRequests:0,prefetchRequests:0,prefetchStored:0,prefetchCancelled:0,prefetchSkipped:0,prefetchHits:0,prefetchPromotions:0,prefetchPromotionTimeouts:0,prefetchStoredAfterPressure:0,prefetchExpiredRefreshes:0,stationDemotions:0,stationReuseHits:0,foregroundJoins:0,foregroundWaits:0,foregroundPeak:0,completedAdmissions:0};
        function reset(){++generation;interpolator.reset();generationController.abort(terrainError('SUPERSEDED','Live terrain provider changed'));generationController=new AbortController();tiles.clear();stationTiles.clear();speculativeTiles.clear();inFlight.clear();residentBytes=0;source=null;}
        function usable(){return tiles.size+stationTiles.size;}
        const delay=ms=>new Promise(resolve=>timers.setTimeout(resolve,ms));
        function terrainError(category,message){const error=Error(`${category}: ${message}`);error.category=category;return error;}
        // A caller can stop waiting without discarding useful shared tile I/O.
        // Shared I/O has its own finite budget, so a stalled promise cannot stay
        // in the cache and poison every following flight profile until TTL.
        function wait(work,signals=[],timeoutMs=null,speculative=false){
            return new Promise((resolve,reject)=>{
                const cleanups=[];let timer=null,settled=false;
                const finish=(fn,value)=>{
                    if(settled)return;settled=true;if(timer!==null)timers.clearTimeout(timer);
                    for(const cleanup of cleanups)cleanup();fn(value);
                };
                Promise.resolve(work).then(value=>finish(resolve,value),error=>finish(reject,error));
                for(const signal of signals){
                    if(!signal)continue;
                    const abort=()=>finish(reject,signal.reason?.category?signal.reason:terrainError('SUPERSEDED','Live terrain request cancelled'));
                    if(signal.aborted){abort();break;}
                    signal.addEventListener('abort',abort,{once:true});cleanups.push(()=>signal.removeEventListener('abort',abort));
                }
                if(!settled&&timeoutMs!==null)timer=timers.setTimeout(()=>{
                    if(!speculative)counts.timeouts++;finish(reject,terrainError('TIMEOUT','Detailed terrain tile timed out'));
                },timeoutMs);
            });
        }
        async function nativeSample(provider,positions,signal,epoch,batchSize=32){
            // Availability discovery and unreadable tiles still use the native
            // highest-detail sampler, but never launch an entire long ray at once.
            const result=[];
            for(let offset=0;offset<positions.length;offset+=batchSize){
                check(signal,epoch);
                const batch=positions.slice(offset,offset+batchSize);
                counts.fallbackSamples+=batch.length;counts.nativeFallbackBatches++;
                let sampled;
                const work=Promise.resolve(C.sampleTerrainMostDetailed(provider,batch,true));
                counts.nativeFallbackActive++;counts.nativeFallbackPeak=Math.max(counts.nativeFallbackPeak,counts.nativeFallbackActive);
                work.then(()=>counts.nativeFallbackActive--,()=>counts.nativeFallbackActive--);
                try{sampled=await wait(work,[signal,generationController.signal],tileTimeoutMs);}
                catch(error){if(error?.category==='TIMEOUT')counts.nativeFallbackTimeouts++;throw error;}
                check(signal,epoch);
                if(!Array.isArray(sampled)||sampled.length!==batch.length||sampled.some(p=>!Number.isFinite(p?.height)||Math.abs(p.height)>100000))
                    throw Error('Incomplete detailed terrain fallback');
                result.push(...sampled);
            }
            return result;
        }
        function check(signal,epoch){
            signal?.throwIfAborted?.();
            if(epoch!==generation)throw terrainError('SUPERSEDED','Live terrain provider changed');
        }
        function supported(provider){
            return typeof provider?.requestTileGeometry==='function'&&
                typeof provider?.availability?.computeMaximumLevelAtPosition==='function'&&
                typeof provider?.tilingScheme?.positionToTileXY==='function'&&
                typeof provider?.tilingScheme?.tileXYToRectangle==='function';
        }
        // Only the provider-owned sample-only immutable representation can
        // retain its decoded mesh longer. Availability and provider generation
        // are still checked per request; this never extends observation freshness.
        function expired(entry,now=clock()){
            const tile=entry.tile;
            const ttl=sampleOnly&&tile?.fpvRfOnlyQuantized===true&&Object.isFrozen(tile)&&!tile._mesh&&
                tile.interpolateHeight===C.QuantizedMeshTerrainData?.prototype.interpolateHeight?immutableTtlMs:ttlMs;
            return now-entry.at>=ttl;
        }
        function estimatedBytes(){return residentBytes;}
        function remove(target,key){const entry=target.get(key);if(entry){residentBytes-=entry.bytes;target.delete(key);}}
        function estimateTileBytes(tile){
            // Conservative JS-side floor plus known typed buffers, not a claim
            // about GPU or total native memory. Count shared buffers only once.
            const buffers=new Set();let bytes=65536;
            for(const object of [tile,tile?._mesh]){
                if(!object)continue;
                for(const value of Object.values(object)){
                    const buffer=ArrayBuffer.isView(value)?value.buffer:value instanceof ArrayBuffer?value:null;
                    if(buffer&&!buffers.has(buffer)){buffers.add(buffer);bytes+=buffer.byteLength;}
                }
            }
            return bytes;
        }
        function trim(){
            // Crossing the station quota only removes eviction protection.
            // Keep the original timestamp, index and byte accounting intact.
            while(stationTiles.size>stationCapacity){
                const [key,entry]=stationTiles.entries().next().value;
                stationTiles.delete(key);entry.demoted=true;tiles.set(key,entry);
                counts.stationDemotions++;
            }
            while(usable()>capacity)remove(tiles,tiles.keys().next().value);
            while(residentBytes>maxEstimatedBytes&&usable()){
                const target=tiles.size?tiles:stationTiles,key=target.keys().next().value;
                remove(target,key);counts.byteEvictions++;
            }
        }
        function remember(key,entry,near){
            const pinned=near||stationTiles.has(key);
            remove(tiles,key);remove(stationTiles,key);
            const target=pinned?stationTiles:tiles;target.set(key,entry);residentBytes+=entry.bytes;trim();
        }
        // Speculative I/O never returns terrain heights and never evicts a
        // foreground tile. Only completed highest-available tiles are admitted.
        let prefetchBusy=false;
        async function prefetch(provider,positions,signal,canContinue=()=>true,maxRequests=2){
            if(prefetchBusy||inFlight.size||source!==provider||!supported(provider)||signal?.aborted){counts.prefetchSkipped++;return 0;}
            const epoch=generation,stationVersion=stationEpoch;
            const room=()=>usable()<capacity-2&&residentBytes+2*1024*1024<=maxEstimatedBytes;
            if(!room()){
                // Expired, unprotected entries cannot serve a ray. Reclaim
                // them before refusing optional work in a long flight.
                const now=clock();
                for(const [key,entry] of tiles)if(expired(entry,now))remove(tiles,key);
                if(!room()){counts.prefetchSkipped++;return 0;}
            }
            prefetchBusy=true;let stored=0,attempts=0;
            try{
                for(const point of positions.slice(0,32)){
                    if(attempts>=(maxRequests===1?1:2)||inFlight.size||!room()||signal?.aborted||!canContinue()||epoch!==generation||stationVersion!==stationEpoch)break;
                    const level=provider.availability.computeMaximumLevelAtPosition(point);
                    if(!Number.isInteger(level)||level<=0)continue;
                    const xy=provider.tilingScheme.positionToTileXY(point,level);
                    if(!xy||!Number.isInteger(xy.x)||!Number.isInteger(xy.y))continue;
                    const key=`${level}/${xy.x}/${xy.y}`;
                    if(speculativeTiles.has(key)||inFlight.has(key))continue;
                    const resident=stationTiles.get(key)??tiles.get(key);
                    if(resident){
                        if(!expired(resident))continue;
                        // An expired tile cannot serve a foreground ray.
                        // Warm its replacement before that ray arrives instead
                        // of skipping it until foreground access removes it.
                        remove(tiles,key);remove(stationTiles,key);
                        counts.prefetchExpiredRefreshes++;
                    }
                    attempts++;counts.prefetchRequests++;if(maxRequests===1)counts.motionPrefetchRequests++;
                    // Optional Cesium request priority, never retry a rejected
                    // scheduler admission or fall back to native bulk sampling.
                    const request=typeof C?.Request==='function'?new C.Request({throttle:true,throttleByServer:true,priorityFunction:()=>1e8,type:C.RequestType?.TERRAIN}):undefined;
                    if(request){request.fpvLiveTerrain=true;if(sampleOnly)request.fpvLiveTerrainSampleOnly=true;}
                    let speculative;
                    try{
                        const pending=provider.requestTileGeometry(xy.x,xy.y,level,request);
                        if(pending===undefined)continue;
                        speculative={started:clock(),work:wait(pending,[generationController.signal],2000,true),claimed:false,request,epoch};
                        speculativeTiles.set(key,speculative);
                        const tile=await wait(speculative.work,[signal,generationController.signal]);
                        // Admission pressure gates *new* requests. A completed,
                        // unclaimed tile can still enter unused cache space while
                        // another ray is active. The foreground owns promotions.
                        if(signal?.aborted||epoch!==generation||stationVersion!==stationEpoch||source!==provider)break;
                        if(speculative.claimed||inFlight.has(key))continue;
                        if(typeof tile?.interpolateHeight!=='function'||provider.availability.computeMaximumLevelAtPosition(point)!==level||tiles.has(key)||stationTiles.has(key))continue;
                        const bytes=estimateTileBytes(tile);
                        if(!room()||residentBytes+bytes>maxEstimatedBytes)continue;
                        remember(key,{at:clock(),tile,bytes,prefetched:true},false);
                        stored++;counts.prefetchStored++;
                        if(!canContinue()){counts.prefetchStoredAfterPressure++;break;}
                    }catch(_){if(!speculative?.claimed)request?.cancel?.();if(signal?.aborted||epoch!==generation){counts.prefetchCancelled++;break;}}
                    finally{if(speculativeTiles.get(key)===speculative)speculativeTiles.delete(key);}
                }
            }finally{prefetchBusy=false;}
            return stored;
        }
        function getTile(provider,group,epoch,signal){
            check(signal,epoch);
            // A pending tile may have been evicted by the resident LRU. Do not
            // start duplicate I/O, even when the previous profile was cancelled.
            const shared=inFlight.get(group.key);
            if(shared){counts.foregroundJoins++;return wait(shared,[signal,generationController.signal]);}
            const now=clock();
            const cached=stationTiles.get(group.key)??tiles.get(group.key);
            if(cached&&!expired(cached,now)){
                counts.tileCacheHits++;
                if(cached.demoted){counts.stationReuseHits++;cached.demoted=false;}
                if(cached.prefetched){counts.prefetchHits++;cached.prefetched=false;}remember(group.key,cached,group.near&&group.stationEpoch===stationEpoch);
                return cached.tile;
            }
            if(inFlight.size>=foregroundLimit){
                counts.foregroundWaits++;
                return wait(Promise.race([...inFlight.values()].map(work=>work.then(()=>null,()=>null))),[signal,generationController.signal])
                    .then(()=>getTile(provider,group,epoch,signal));
            }
            remove(tiles,group.key);remove(stationTiles,group.key);
            let activeRequest=null;
            const tileController=new AbortController();
            const raw=(async()=>{
                let tile;
                const speculative=speculativeTiles.get(group.key);
                if(speculative?.epoch===epoch){
                    speculative.claimed=true;counts.prefetchPromotions++;
                    // Do not inherit the entire two-second speculative timeout
                    // on a live ray. After one urgent interval, relinquish the
                    // throttled job and use the normal foreground request path.
                    try{
                        // Charge time already spent in the speculative queue
                        // against the same 120 ms promotion deadline.
                        const remaining=120-Math.max(0,clock()-speculative.started);
                        if(remaining<=0)throw terrainError('TIMEOUT','Speculative deadline passed');
                        tile=await wait(speculative.work,[tileController.signal,generationController.signal],Math.ceil(remaining),true);
                    }
                    catch(error){
                        if(error?.category==='TIMEOUT'&&!tileController.signal.aborted&&epoch===generation){
                            counts.prefetchPromotionTimeouts++;
                            try{speculative.request?.cancel?.();}catch(_){}
                        }
                    }
                    check(undefined,epoch);
                    if(typeof tile?.interpolateHeight==='function')return tile;
                    tile=null;
                }
                for(let attempt=0;attempt<4;attempt++){
                    check(tileController.signal,epoch);
                    counts.tileRequests++;
                    activeRequest=typeof C?.Request==='function'?new C.Request({throttle:false,throttleByServer:false,type:C.RequestType?.TERRAIN}):null;
                    if(activeRequest){activeRequest.fpvLiveTerrain=true;if(sampleOnly)activeRequest.fpvLiveTerrainSampleOnly=true;}
                    const request=provider.requestTileGeometry(group.x,group.y,group.level,activeRequest??undefined);
                    if(request!==undefined){tile=await request;break;}
                    // Cesium returns undefined while its request scheduler is full.
                    await delay(40*(attempt+1));
                }
                check(tileController.signal,epoch);
                if(!tile||typeof tile.interpolateHeight!=='function')
                    throw Error('Detailed terrain tile unavailable');
                return tile;
            })();
            const work=wait(raw,[generationController.signal],tileTimeoutMs);
            work.catch(error=>{tileController.abort(error);if(activeRequest?.cancel){try{activeRequest.cancel();counts.requestCancels++;}catch(_){}}});
            inFlight.set(group.key,work);counts.foregroundPeak=Math.max(counts.foregroundPeak,inFlight.size);
            const release=()=>{if(inFlight.get(group.key)===work)inFlight.delete(group.key);};
            work.then(release,release);
            // Pending work lives only in the bounded admission pool. Do not
            // evict decoded terrain for a request that may fail or be cancelled.
            work.then(tile=>{
                if(epoch!==generation)return;
                const bytes=estimateTileBytes(tile);
                if(bytes>maxEstimatedBytes)return;
                remember(group.key,{at:clock(),tile,bytes},group.near&&group.stationEpoch===stationEpoch);
                counts.completedAdmissions++;
            },()=>{});
            return wait(work,[signal,generationController.signal]);
        }
        // The Swiss provider can hand us an immutable, RF-only tile even
        // without Worker support. Never index a mutable Cesium render tile.
        const sampleOnly=C?.VERSION==='1.145.0'&&typeof C.QuantizedMeshTerrainData?.prototype.interpolateHeight==='function';
        function indexedHeights(tile,rect,group,positions,admission){
            if(!sampleOnly||tile.fpvRfOnlyQuantized!==true||!Object.isFrozen(tile)||tile._mesh||
                tile.interpolateHeight!==C.QuantizedMeshTerrainData.prototype.interpolateHeight)return null;
            const entry=stationTiles.get(group.key)??tiles.get(group.key);
            if(!entry||entry.tile!==tile||entry.index===null)return null;
            const vertices=tile._quantizedVertices,indices=tile._indices;
            if(!entry.index){
                entry.uses=(entry.uses??0)+1;
                if(entry.uses<3||admission.used)return null;
                if(!(vertices instanceof Uint16Array)||!(indices instanceof Uint16Array||indices instanceof Uint32Array)||
                    indices.length<1536||indices.length>49152||vertices.length>750000)return null;
                // At most one build per profile. Index bytes share the LRU
                // budget, and building an index cannot displace terrain.
                admission.used=true;
                entry.index=indexQuantized(vertices,indices,Math.min(131072,maxEstimatedBytes-residentBytes));
                if(!entry.index){counts.localIndexRejected++;return null;}
                entry.bytes+=entry.index.bytes;residentBytes+=entry.index.bytes;counts.localIndexBuilds++;
            }
            if(group.indices.length>1024)return null;
            const points=new Float64Array(group.indices.length*2);
            for(let j=0;j<group.indices.length;j++){
                const point=positions[group.indices[j]];
                points[2*j]=point.longitude;points[2*j+1]=point.latitude;
            }
            try{
                const heights=interpolateQuantized({vertices,indices,rect,points,index:entry.index,
                    min:tile._minimumHeight,max:tile._maximumHeight});
                if(!heights.every(Number.isFinite))return null;
                counts.localIndexedGroups++;counts.localIndexedPoints+=heights.length;
                return heights;
            }catch(_){return null;}
        }
        async function sample(provider,positions,signal){
            if(!provider?.availability||typeof C?.sampleTerrainMostDetailed!=='function')
                throw Error('Detailed live terrain unavailable');
            if(source!==provider){reset();source=provider;}
            // Custom providers without decoded tile APIs keep their established
            // single native request (including fused near-field profiles).
            if(!supported(provider))return nativeSample(provider,positions,signal,generation,positions.length);
            // Keep highest-available decoded tile reuse at every distance.
            // A fixed pilot and a moving aircraft often share most of the ray.
            // The previous >7 km native bulk switch discarded that locality.
            const epoch=generation,groups=new Map(),unknownIndices=[];
            for(let i=0;i<positions.length;i++){
                const point=positions[i];
                const level=provider.availability.computeMaximumLevelAtPosition(point);
                if(!Number.isInteger(level)||level<=0){unknownIndices.push(i);continue;}
                const tile=provider.tilingScheme.positionToTileXY(point,level);
                if(!tile||!Number.isInteger(tile.x)||!Number.isInteger(tile.y)){unknownIndices.push(i);continue;}
                const key=`${level}/${tile.x}/${tile.y}`;
                let group=groups.get(key);
                if(!group){group={key,level,x:tile.x,y:tile.y,indices:[],stationEpoch};groups.set(key,group);}
                group.indices.push(i);group.near=group.near||nearStation(point);
            }
            const result=new Array(positions.length),sampledLevels=new Array(positions.length);
            // Long corridors can intersect more high-detail tiles than our RAM
            // budget. Process warm tiles FIRST: streaming the ray from the fixed
            // station to the drone otherwise evicts cached tail tiles before
            // reaching them on every subsequent flight update (LRU scan thrash).
            const pending=[...groups.values()].sort((a,b)=>
                Number(tiles.has(b.key)||stationTiles.has(b.key))-Number(tiles.has(a.key)||stationTiles.has(a.key)));
            let cursor=0;
            const fallbackGroups=[],indexAdmission={used:false};
            // Four workers cap request pressure. A batch of 256 positions on
            // one terrain tile creates only one tile request, not 256.
            const worker=async()=>{
                while(cursor<pending.length){
                    check(signal,epoch);
                    const group=pending[cursor++];
                    try{
                        const value=getTile(provider,group,epoch,signal);
                        const tile=typeof value.interpolateHeight==='function'?value:await value;
                        check(signal,epoch);
                        const rect=provider.tilingScheme.tileXYToRectangle(group.x,group.y,group.level);
                        const offthread=interpolator.stats.workerSupported?interpolator.run(tile,rect,group.indices.map(i=>positions[i])):null;
                        const heights=offthread?await wait(offthread,[signal,generationController.signal]):
                            indexedHeights(tile,rect,group,positions,indexAdmission);
                        check(signal,epoch);
                        for(let j=0;j<group.indices.length;j++){
                            const i=group.indices[j],point=positions[i];
                            // If Cesium created a mesh while the worker was
                            // running, honor its current interpolation path.
                            const height=heights&&!tile._mesh&&tile.interpolateHeight===C.QuantizedMeshTerrainData?.prototype.interpolateHeight?
                                heights[j]:tile.interpolateHeight(rect,point.longitude,point.latitude);
                            if(!Number.isFinite(height)||Math.abs(height)>100000)
                                throw Error('Incomplete detailed terrain tile interpolation');
                            result[i]={...point,height};sampledLevels[i]=group.level;
                        }
                    }catch(error){
                        check(signal,epoch);
                        // One missing tile must not discard the other, already
                        // decoded and reusable high-detail tiles along the ray.
                        // Only this group requires Cesium's native fallback.
                        fallbackGroups.push(group);
                    }
                }
            };
            await Promise.all(Array.from({length:Math.min(4,pending.length)},worker));
            check(signal,epoch);
            // Recheck availability after each fallback wave, including tiles
            // already interpolated. New availability may reveal finer neighbours.
            // If discovery never settles, fail closed rather than claim detail.
            let required=[...new Set([...unknownIndices,...fallbackGroups.flatMap(group=>group.indices)])];
            for(let round=0;round<4;round++){
                const indices=[...new Set([...required,...positions.flatMap((p,i)=>
                    !Object.is(sampledLevels[i],provider.availability.computeMaximumLevelAtPosition(p))?[i]:[])])];
                if(!indices.length)break;
                // Verify each bounded batch immediately; a later batch can
                // reveal finer availability, detected again on the next wave.
                for(let offset=0;offset<indices.length;offset+=32){
                    const batch=indices.slice(offset,offset+32);
                    const finer=await nativeSample(provider,batch.map(i=>positions[i]),signal,epoch);
                    check(signal,epoch);
                    for(let n=0;n<batch.length;n++){
                        const i=batch[n];result[i]=finer[n];
                        sampledLevels[i]=provider.availability.computeMaximumLevelAtPosition(positions[i]);
                    }
                }
                required=[];
            }
            check(signal,epoch);
            if(positions.some((p,i)=>!Number.isFinite(result[i]?.height)||Math.abs(result[i].height)>100000||
                !Object.is(sampledLevels[i],provider.availability.computeMaximumLevelAtPosition(p))))
                throw Error('Incomplete detailed terrain profile');
            return result;
        }
        return {sample,prefetch,reset,setStation,diagnostics:()=>({...counts,...interpolator.stats,cachedTiles:usable(),stationCachedTiles:stationTiles.size,estimatedBytes:estimatedBytes(),capacity,maxEstimatedBytes,generation,foregroundActive:inFlight.size,foregroundLimit}),get cachedTiles(){return usable();}};
    }
    return {create,indexQuantized,interpolateQuantized,createInterpolationWorker};
});
