// Experimental native CPU registry: geometry is scoped to the exact native
// tile object and published only after both validated BVH and tileLoad exist.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuRegistry=api;})(globalThis,function(){
    'use strict';
    const workerUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('./structure_cpu_worker.js',document.currentScript.src).href:null;
    function create({mobile=false,workerFactory=workerUrl&&typeof Worker!=='undefined'?()=>new Worker(workerUrl):null,
        budgetBytes=(mobile?24:48)*1048576,maxPending=mobile?2:4,timeoutMs=30000,loadTimeoutMs=60000,building=false,reuseWorker=building,priority=()=>Infinity}={}){
        const records=new Map(),queue=[];let active=null,idleWorker=null,disposed=false,bytes=0;
        const counters={evictedForNear:0,workerReuses:0,staged:0,started:0,built:0,published:0,failed:0,cancelled:0,budgetDeferred:0,unsupported:0,headerStaged:0,headerStarted:0,headerBuilt:0,headerPublished:0,headerFailed:0,headerCancelled:0,headerDeferred:0,headerWorkerTotalMs:0,headerDecodeSamples:0,headerDecodeTotalMs:0,headerDecodeMaxMs:0,peakBytes:0,peakPending:0,copyTotalMs:0,copyMaxMs:0,workerTotalMs:0,workerMaxMs:0,workerComputeSamples:0,workerComputeTotalMs:0,workerComputeMaxMs:0,workerOverheadMaxMs:0,workerExtractMaxMs:0,workerBvhMaxMs:0,workerValidateMaxMs:0,slowestWorker:null,lastError:null};
        const pending=()=>Array.from(records.values()).filter(r=>!r.mesh).length;
        function account(delta){bytes+=delta;counters.peakBytes=Math.max(counters.peakBytes,bytes);}
        function stop(r,reuse=false){if(r.timer!=null)clearTimeout(r.timer);r.timer=null;if(r.worker){r.worker.onmessage=r.worker.onerror=r.worker.onmessageerror=null;
            if(reuse&&reuseWorker&&!disposed)idleWorker=r.worker;else r.worker.terminate();r.worker=null;}if(active===r)active=null;}
        function remove(r,cancel=false){if(records.get(r.tile)!==r)return;records.delete(r.tile);const i=queue.indexOf(r);if(i>=0)queue.splice(i,1);stop(r);clearTimeout(r.loadTimer);account(-r.bytes);r.bytes=0;r.buffer=null;r.mesh=null;if(cancel){counters.cancelled++;if(r.source.headerCorrected)counters.headerCancelled++;}}
        function publish(r){if(r.loaded&&r.mesh&&!r.published){r.published=true;clearTimeout(r.loadTimer);r.loadTimer=null;counters.published++;if(r.source.headerCorrected)counters.headerPublished++;}}
        function fail(r,error){counters.failed++;if(r.source.headerCorrected)counters.headerFailed++;counters.lastError=String(error?.message??error).slice(0,512);remove(r);drain();}
        function drain(){if(disposed||active)return;const index=building?queue.reduce((best,r,i)=>best<0||priority(r.tile)<priority(queue[best].tile)?i:best,-1):queue.findIndex(r=>!r.source.headerCorrected),r=queue.splice(index<0?0:index,1)[0];if(!r)return;if(records.get(r.tile)!==r){drain();return;}
            active=r;counters.started++;if(r.source.headerCorrected)counters.headerStarted++;r.startedAt=performance.now();
            try{
                const w=r.worker=idleWorker??workerFactory();if(idleWorker){idleWorker=null;counters.workerReuses++;}
                w.onmessage=({data})=>{if(active!==r||records.get(r.tile)!==r)return;
                    try{
                        if(data?.error)throw Error(data.error);
                        const b=data?.buffer,s=r.source;if(!(b instanceof ArrayBuffer)||b.byteLength<16||b.byteLength>r.outputReserve)throw Error('CPU worker output size');
                        const h=new DataView(b),v=h.getUint32(4,true),t=h.getUint32(8,true),n=h.getUint32(12,true),err=data.maxCollisionEncodingM;
                        if(h.getUint32(0,true)!==0x31435046||(s.headerCorrected?(!v||v>200000||!t||t>200000):(v!==s.vertices||t!==s.triangles))||!n||n>2*t||16+12*v+12*t+32*n!==b.byteLength||!Number.isFinite(err)||err<0||err+s.maxEncodingM>.02||err+s.maxBoundM>.1)throw Error('CPU worker result header/precision');
                        // The worker has fully validated FPC1 before transfer.
                        r.mesh={vertices:new Float32Array(b,16,3*v),indices:new Uint32Array(b,16+12*v,3*t),bounds:new Float32Array(b,16+12*v+12*t,6*n),children:new Int32Array(b,16+12*v+12*t+24*n,2*n),triangleCount:t,nodeCount:n,byteLength:b.byteLength};
                        r.maxCollisionEncodingM=err;const wall=performance.now()-r.startedAt;counters.workerTotalMs+=wall;counters.workerMaxMs=Math.max(counters.workerMaxMs,wall);if(s.headerCorrected)counters.headerWorkerTotalMs+=wall;
                        const timing=data.timing;
                        if(s.headerCorrected&&Number.isFinite(timing?.headerDecodeMs)&&timing.headerDecodeMs>=0){counters.headerDecodeSamples++;counters.headerDecodeTotalMs+=timing.headerDecodeMs;counters.headerDecodeMaxMs=Math.max(counters.headerDecodeMaxMs,timing.headerDecodeMs);}
                        const validTiming=timing&&[timing.extractMs,timing.bvhMs,timing.validateMs].every(x=>Number.isFinite(x)&&x>=0);
                        if(validTiming){
                            const compute=timing.extractMs+timing.bvhMs+timing.validateMs;
                            counters.workerComputeSamples++;counters.workerComputeTotalMs+=compute;counters.workerComputeMaxMs=Math.max(counters.workerComputeMaxMs,compute);
                            counters.workerOverheadMaxMs=Math.max(counters.workerOverheadMaxMs,wall-compute);
                            counters.workerExtractMaxMs=Math.max(counters.workerExtractMaxMs,timing.extractMs);counters.workerBvhMaxMs=Math.max(counters.workerBvhMaxMs,timing.bvhMs);counters.workerValidateMaxMs=Math.max(counters.workerValidateMaxMs,timing.validateMs);
                        }
                        if(wall>=counters.workerMaxMs)counters.slowestWorker={wallMs:wall,headerCorrected:s.headerCorrected===true,headerDecodeMs:Number.isFinite(timing?.headerDecodeMs)?timing.headerDecodeMs:null,vertices:v,triangles:t,inputBytes:r.bytes-r.outputReserve,outputBytes:b.byteLength,
                            extractMs:validTiming?timing.extractMs:null,bvhMs:validTiming?timing.bvhMs:null,validateMs:validTiming?timing.validateMs:null,
                            overheadMs:validTiming?Math.max(0,wall-timing.extractMs-timing.bvhMs-timing.validateMs):null};
                        account(b.byteLength-r.bytes);r.bytes=b.byteLength;stop(r,true);counters.built++;if(r.source.headerCorrected)counters.headerBuilt++;publish(r);drain();
                    }catch(error){fail(r,error);}
                };
                w.onerror=()=>{if(active===r)fail(r,Error('CPU geometry worker unavailable'));};
                w.onmessageerror=()=>{if(active===r)fail(r,Error('CPU geometry worker message invalid'));};
                r.timer=setTimeout(()=>{if(active===r)fail(r,Error('CPU geometry worker timeout'));},timeoutMs);
                const buffer=r.buffer;r.buffer=null;w.postMessage({buffer,source:r.source,reuseDecoder:reuseWorker},[buffer]);
            }catch(error){fail(r,error);}
        }
        function stage(tile,url,result){
            if(disposed||!workerFactory){counters.unsupported++;return null;}
            // A new import on the same tile object invalidates the previous content.
            if(records.has(tile)){remove(records.get(tile),true);drain();}
            const s=result?.cpuSource,b=result?.buffer,offset=result?.offset??0,header=s?.headerCorrected===true;
            if(!s||!Array.isArray(s.sourceToEcef)||s.sourceToEcef.length!==16||!Array.isArray(s.enuToEcef)||s.enuToEcef.length!==16||!(b instanceof ArrayBuffer)||!Number.isSafeInteger(offset)||offset<0||b.byteLength-offset<28||b.byteLength-offset>16*1048576||!Number.isFinite(s.maxBoundM)||s.maxBoundM<0||s.maxBoundM>.1||!Number.isFinite(s.maxEncodingM)||s.maxEncodingM<0||s.maxEncodingM>.02||(!header&&(!Number.isInteger(s.vertices)||s.vertices<1||s.vertices>200000||!Number.isInteger(s.triangles)||s.triangles<1||s.triangles>200000))){counters.unsupported++;return null;}
            // Balanced median splitting yields at most this many nodes. Reserve
            // both transferred source bytes and the maximum encoded FPC bytes.
            const v=header?200000:s.vertices,t=header?200000:s.triangles;
            const n=2*Math.pow(2,Math.max(0,Math.ceil(Math.log2(t/16))))-1;
            const outputReserve=16+12*v+12*t+32*n,reserve=b.byteLength-offset+outputReserve;
            if(reserve>budgetBytes){counters.budgetDeferred++;if(header)counters.headerDeferred++;return null;}
            // Preserve a pending slot and half of the payload budget for the
            // already qualified vertex-corrected pilot. Header work is best effort.
            if(building){
                const distance=priority(tile);
                // Never preempt an active worker; evict only meaningfully more
                // distant queued/resident records and preserve the hard cap.
                while(pending()>=maxPending||bytes+reserve>budgetBytes){
                    const candidates=Array.from(records.values()).filter(r=>r!==active&&priority(r.tile)>distance+25&&(pending()<maxPending||!r.mesh));
                    candidates.sort((a,b)=>priority(b.tile)-priority(a.tile));
                    if(!candidates.length)break;
                    remove(candidates[0],!candidates[0].mesh);counters.evictedForNear++;
                }
            }
            if(pending()>=maxPending||bytes+reserve>budgetBytes||!building&&header&&(Array.from(records.values()).some(r=>r.source.headerCorrected&&!r.mesh)||pending()>=Math.max(1,maxPending-1)||bytes+reserve>budgetBytes/2)){counters.budgetDeferred++;if(header)counters.headerDeferred++;return null;}
            try{const copyStart=performance.now(),copy=b.slice(offset),copyMs=performance.now()-copyStart;counters.copyTotalMs+=copyMs;counters.copyMaxMs=Math.max(counters.copyMaxMs,copyMs);const r={tile,url,source:s,buffer:copy,bytes:reserve,outputReserve,loaded:false,mesh:null,committed:false,published:false};records.set(tile,r);account(reserve);r.loadTimer=setTimeout(()=>{if(records.get(tile)===r&&!r.published){remove(r,true);drain();}},loadTimeoutMs);counters.staged++;if(header)counters.headerStaged++;counters.peakPending=Math.max(counters.peakPending,pending());return r;}
            catch(error){counters.failed++;counters.lastError=String(error);return null;}
        }
        function commit(r){if(!r||records.get(r.tile)!==r||r.committed)return;r.committed=true;queue.push(r);drain();}
        function cancel(r){if(r){remove(r,true);drain();}}
        function residency(tile,loaded){const r=records.get(tile);if(!r)return;if(loaded){r.loaded=true;r.content=tile.content;publish(r);}else{remove(r,!r.mesh);drain();}}
        const uriKey=url=>{try{const u=new URL(url);return u.origin+u.pathname;}catch(_){return url;}};
        function failed(url){for(const r of Array.from(records.values()))if(uriKey(r.url)===uriKey(url))remove(r,!r.mesh);drain();}
        function get(tile){const r=records.get(tile);if(!r?.loaded||!r.mesh||!r.published||tile.contentReady===false||tile.content!==r.content)return null;
            const m=tile.computedTransform,expected=r.source.sourceToEcef;
            if(!m||expected.some((x,i)=>Math.abs(x-m[i])>1e-6||!Number.isFinite(m[i])))return null;
            return {mesh:r.mesh,enuToEcef:r.source.enuToEcef,maxCollisionEncodingM:r.maxCollisionEncodingM,headerCorrected:r.source.headerCorrected===true};
        }
        function status(){let resident=0,headerResident=0,awaitingLoad=0,triangles=0,retainedBytes=0;for(const r of records.values())if(r.mesh){retainedBytes+=r.bytes;if(get(r.tile)){resident++;if(r.source.headerCorrected)headerResident++;triangles+=r.mesh.triangleCount;}else awaitingLoad++;}
            return {...counters,supported:!!workerFactory,disposed,budgetBytes,maxPending,accountedBytes:bytes,retainedBytes,resident,headerResident,awaitingLoad,triangles,pending:pending(),workerActive:!!active,queued:queue.length,productionApproved:false};}
        function dispose(){if(disposed)return;disposed=true;idleWorker?.terminate();idleWorker=null;for(const r of Array.from(records.values()))remove(r,!r.mesh);}
        return {stage,commit,cancel,residency,failed,get,status,dispose,residentTiles:()=>Array.from(records.values()).filter(r=>r.published&&r.loaded).map(r=>r.tile)};
    }
    // Bounded sweep of the supplied native tiles. Positive-only callers can
    // hard-stop on a proven triangle contact; no mode infers complete coverage
    // from a cached CPU subset.
    function shadowSweep(tiles,get,from,to,radius,{now=()=>performance.now(),budgetMs=2,maxNodes=1024,maxTriangles=256,maxTiles=512,allowInitialEscape=false,positiveOnly=false}={}){
        const start=now(),deadline=start+budgetMs,stats={nodes:0,triangles:0};
        let candidates=0,tested=0,missing=0,unknownBounds=0,best=null,found=false,limited=false,headerTested=0,headerTriangles=0,headerHit=false;
        const result=()=>({state:limited?'budget':!tested&&!found?'unavailable':missing||unknownBounds?'partial':'sampled',
            candidates,tested,missing,unknownBounds,nodes:stats.nodes,triangles:stats.triangles,headerTested,headerTriangles,headerHit,
            hit:found?true:tested>0&&!limited?false:null,fraction:best,completeCoverage:false,durationMs:Math.max(0,now()-start)});
        if(!Array.isArray(tiles)||!tiles.length||!from||!to||![from.x,from.y,from.z,to.x,to.y,to.z,radius].every(Number.isFinite)||radius<=0||radius>1)return result();
        if(tiles.length>maxTiles){limited=true;return result();}
        const Collision=typeof module==='object'&&module.exports?require('../scenery/scenery_collision.js'):globalThis.FPVSceneryCollision;
        if(!Collision?.sweep)return result();
        const p=[from.x,from.y,from.z],q=[to.x,to.y,to.z],d=q.map((v,i)=>v-p[i]),length2=d.reduce((sum,v)=>sum+v*v,0);
        if(length2>225)return result();
        const seen=new Set();
        for(const tile of tiles){
            if(now()>=deadline){limited=true;break;}
            if(seen.has(tile))continue;seen.add(tile);
            const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
            if(c&&[c.x,c.y,c.z,sphere.radius].every(Number.isFinite)&&sphere.radius>=0){
                const delta=[c.x-p[0],c.y-p[1],c.z-p[2]],f=length2?Math.max(0,Math.min(1,delta.reduce((sum,v,i)=>sum+v*d[i],0)/length2)):0;
                // The native sphere is a broad-phase only, never coverage evidence.
                if(Math.hypot(...delta.map((v,i)=>v-f*d[i]))>sphere.radius+radius+.1)continue;
            }else unknownBounds++;
            candidates++;
            const entry=tile?.contentReady===true?get(tile):null,m=entry?.enuToEcef;
            if(!entry?.mesh||!m||m.length!==16||!Array.from(m).every(Number.isFinite)){missing++;continue;}
            const local=a=>{const x=a[0]-m[12],y=a[1]-m[13],z=a[2]-m[14];return [m[0]*x+m[1]*y+m[2]*z,m[4]*x+m[5]*y+m[6]*z,m[8]*x+m[9]*y+m[10]*z];};
            const before=stats.triangles,hit=Collision.sweep(entry.mesh,local(p),local(q),radius,'double',stats,{now,deadline,nodes:maxNodes,triangles:maxTriangles,allowInitialEscape,positiveOnly});
            if(entry.headerCorrected){headerTriangles+=stats.triangles-before;if(hit)headerHit=true;}
            if(hit){found=true;if(!positiveOnly)best=best===null?hit.fraction:Math.min(best,hit.fraction);}
            if(hit&&positiveOnly){tested++;if(entry.headerCorrected)headerTested++;return result();}
            if(stats.incomplete){limited=true;break;}
            tested++;if(entry.headerCorrected)headerTested++;
        }
        return result();
    }
    return {create,shadowSweep};
});
