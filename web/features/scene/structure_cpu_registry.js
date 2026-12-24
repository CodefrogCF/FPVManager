// Experimental native CPU registry: geometry is scoped to the exact native
// tile object and published only after both validated BVH and tileLoad exist.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuRegistry=api;})(globalThis,function(){
    'use strict';
    // Hierarchical ECEF broad phase. Immutable validated mesh bounds are
    // tighter than source spheres (especially long infrastructure tiles).
    // Unknown bounds remain conservative; broad phase never certifies coverage.
    function meshWorldBounds(mesh,m){
        if(!mesh?.bounds||mesh.bounds.length<6||!m||m.length!==16)return null;
        const b=mesh.bounds,lo=[],hi=[];
        for(let i=0;i<3;i++){
            let min=m[12+i],max=min;
            for(let j=0;j<3;j++){const a=m[4*j+i]*b[j],z=m[4*j+i]*b[j+3];min+=Math.min(a,z);max+=Math.max(a,z);}
            lo.push(min-.1);hi.push(max+.1);
        }
        return [...lo,...hi].every(Number.isFinite)?{lo,hi}:null;
    }
    function createSpatialIndex(cellSize=64){
        const levels=[1,4,16,64].map(scale=>({size:cellSize*scale,cells:new Map(),members:new Set()})),members=new Map(),overflow=new Set();
        const counters={spatialQueries:0,spatialCandidates:0,spatialBroadRejected:0,spatialFallbackQueries:0};
        function keys(box,size){
            if(!box)return null;
            const lo=box.lo.map(v=>Math.floor(v/size)),hi=box.hi.map(v=>Math.floor(v/size));
            if(![...lo,...hi].every(Number.isSafeInteger)||hi.reduce((n,v,i)=>n*(v-lo[i]+1),1)>64)return null;
            const out=[];for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)out.push(`${x}:${y}:${z}`);return out;
        }
        function sphereBox(c,r){return c&&[c.x,c.y,c.z,r].every(Number.isFinite)&&r>=0?{lo:[c.x-r,c.y-r,c.z-r],hi:[c.x+r,c.y+r,c.z+r]}:null;}
        const overlaps=(a,b)=>!a||!b||a.lo.every((v,i)=>v<=b.hi[i]&&a.hi[i]>=b.lo[i]);
        function remove(tile){const old=members.get(tile);if(old?.level){for(const k of old.keys){const set=old.level.cells.get(k);set.delete(tile);if(!set.size)old.level.cells.delete(k);}old.level.members.delete(tile);}members.delete(tile);overflow.delete(tile);}
        function add(tile,mesh=null,m=null){
            remove(tile);const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,box=meshWorldBounds(mesh,m)??sphereBox(sphere?.center,sphere?.radius);
            for(const level of levels){const k=keys(box,level.size);if(!k)continue;
                members.set(tile,{level,keys:k,box});level.members.add(tile);for(const id of k){if(!level.cells.has(id))level.cells.set(id,new Set());level.cells.get(id).add(tile);}return;
            }
            members.set(tile,{box});overflow.add(tile);
        }
        function near(point,radius){
            counters.spatialQueries++;const box=sphereBox(point,radius),set=new Set(overflow);
            for(const level of levels){const k=keys(box,level.size);if(!k){counters.spatialFallbackQueries++;for(const tile of level.members)set.add(tile);}else for(const id of k)for(const tile of level.cells.get(id)??[])set.add(tile);}
            const result=[];for(const tile of set){if(overlaps(members.get(tile)?.box,box))result.push(tile);else counters.spatialBroadRejected++;}counters.spatialCandidates+=result.length;return result;
        }
        return {add,remove,near,status:()=>({...counters,spatialCells:levels.reduce((n,l)=>n+l.cells.size,0),spatialIndexed:members.size,spatialOverflow:overflow.size,spatialLevels:Object.fromEntries(levels.map(l=>[l.size,{members:l.members.size,cells:l.cells.size}]))})};
    }
    // A separate global index for a complete depth-four cut of each large
    // validated tree. Bounds are transformed conservatively; when admission
    // fails, the original mesh-level candidate remains. No coverage claim.
    function createSegmentSpatialIndex({limit=2048,minTriangles=50000}={}){
        const grid=createSpatialIndex(),members=new Map();let count=0,rejected=0,queries=0,filtered=0;
        function remove(tile){const old=members.get(tile);if(!old)return;for(const entry of old)grid.remove(entry);count-=old.length;members.delete(tile);}
        function add(tile,mesh,m){
            remove(tile);
            if(!mesh||mesh.triangleCount<minTriangles||!mesh.children||!mesh.bounds)return false;
            const roots=[];
            function visit(node,depth){const l=mesh.children[2*node],r=mesh.children[2*node+1];
                if(!Number.isInteger(node)||node<0||node>=mesh.nodeCount||!Number.isInteger(l)||!Number.isInteger(r))return false;
                if(depth===4||l<0){roots.push(node);return true;}return visit(l,depth+1)&&visit(r,depth+1);
            }
            if(!visit(0,0)||count+roots.length>limit){rejected++;return false;}
            const entries=roots.map(node=>({tile,bounds:mesh.bounds.subarray(6*node,6*node+6)}));
            if(entries.some(entry=>!meshWorldBounds(entry,m))){rejected++;return false;}
            for(const entry of entries)grid.add(entry,entry,m);
            members.set(tile,entries);count+=entries.length;return true;
        }
        function filter(tiles,point,radius){
            if(!members.size||!tiles.length)return tiles;
            queries++;const nearby=new Set(grid.near(point,radius).map(entry=>entry.tile));
            const result=tiles.filter(tile=>!members.has(tile)||nearby.has(tile));filtered+=tiles.length-result.length;return result;
        }
        return {add,remove,filter,status:()=>({segmentIndexedTiles:members.size,segmentEntries:count,segmentAdmissionRejected:rejected,segmentQueries:queries,segmentFilteredTiles:filtered,segmentCells:grid.status().spatialCells})};
    }
    function declaredGeometry(buffer,offset=0){
        try{
            const v=new DataView(buffer,offset),u=n=>v.getUint32(n,true);let start=0;
            if(u(0)!==0x46546c67){if(u(0)!==0x6d643362||u(4)!==1||u(8)!==v.byteLength)return null;start=28+u(12)+u(16)+u(20)+u(24);}
            if(u(start)!==0x46546c67||u(start+4)!==2||u(start+8)!==v.byteLength-start||u(start+16)!==0x4e4f534a)return null;
            const length=u(start+12);if(!length||length>256*1024||start+20+length>v.byteLength)return null;
            const d=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,offset+start+20,length)).replace(/\0+$/g,''));
            if(!Array.isArray(d.meshes)||d.meshes.length>4096)return null;
            let vertices=0,triangles=0,primitives=0;
            for(const mesh of d.meshes){if(!Array.isArray(mesh.primitives))return null;for(const p of mesh.primitives){
                if(++primitives>4096||(p.mode??4)!==4)return null;
                const pos=d.accessors?.[p.attributes?.POSITION]?.count,idx=p.indices===undefined?pos:d.accessors?.[p.indices]?.count;
                if(!Number.isSafeInteger(pos)||pos<=0||!Number.isSafeInteger(idx)||idx<=0||idx%3)return null;
                vertices+=pos;triangles+=idx/3;if(!Number.isSafeInteger(vertices)||!Number.isSafeInteger(triangles))return null;
            }}
            return vertices&&triangles?{vertices,triangles}:null;
        }catch(_){return null;}
    }
    const workerUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('./structure_cpu_worker.js',document.currentScript.src).href:null;
    function create({mobile=false,workerFactory=workerUrl&&typeof Worker!=='undefined'?()=>new Worker(workerUrl):null,
        budgetBytes=(mobile?24:48)*1048576,maxPending=mobile?2:4,timeoutMs=30000,loadTimeoutMs=60000,building=false,reuseWorker=building,priority=()=>Infinity,deferredBudgetBytes=0,prioritized=false,maximumBudgetBytes=budgetBytes,maximumDeferredBudgetBytes=deferredBudgetBytes,reloadCacheBytes=0,headerGeometryLimit=200000,protectedTile=()=>false,interestedTile=()=>true}={}){
        headerGeometryLimit=headerGeometryLimit===400000?400000:200000;
        const qualifiedReloadBudget=value=>mobile&&building&&Number.isSafeInteger(value)&&value>=0?Math.min(value,64*1048576):0;
        reloadCacheBytes=qualifiedReloadBudget(reloadCacheBytes);
        // Only immutable worker output and exact compressed input proofs are
        // retained here. No Cesium tile, GPU object or old residency survives.
        const reloadCache=new Map();let reloadBytes=0;

        const records=new Map(),queue=[],deferred=new Map(),spatial=createSpatialIndex(),segments=createSegmentSpatialIndex();let active=null,idleWorker=null,disposed=false,bytes=0,deferredBytes=0,nextRetry=0;
        const counters={headerDeclaredPreflights:0,headerDeclaredRejected:0,headerDeclaredDeferredForProtection:0,headerExtendedAdmissions:0,headerDeclaredMaxVertices:0,headerDeclaredMaxTriangles:0,budgetGrowths:0,exactReloadReuses:0,exactReloadRetained:0,exactReloadRejected:0,exactReloadProofBytes:0,exactReloadProofAdmissions:0,exactCrossTileReloadReuses:0,reloadCacheLookups:0,reloadCacheHits:0,reloadCacheRejected:0,reloadCacheBudgetDeferred:0,reloadCacheRetained:0,reloadCacheEvictions:0,reloadCachePeakBytes:0,segmentedBuilds:0,maxSegments:0,focusDeferred:0,focusFallback:0,focusReadmitted:0,deferredRetained:0,deferredReadmitted:0,deferredParked:0,deferredRestored:0,deferredDropped:0,deferredPeakBytes:0,workerFailureReasons:{},workerSizeFailureReasons:{},evictedForNear:0,workerReuses:0,staged:0,started:0,built:0,published:0,failed:0,cancelled:0,budgetDeferred:0,unsupported:0,headerStaged:0,headerStarted:0,headerBuilt:0,headerPublished:0,headerFailed:0,headerCancelled:0,headerDeferred:0,headerWorkerTotalMs:0,headerDecodeSamples:0,headerDecodeTotalMs:0,headerDecodeMaxMs:0,peakBytes:0,peakPending:0,copyTotalMs:0,copyMaxMs:0,workerTotalMs:0,workerMaxMs:0,workerComputeSamples:0,workerComputeTotalMs:0,workerComputeMaxMs:0,workerOverheadMaxMs:0,workerExtractMaxMs:0,workerExtractTotalMs:0,workerBvhMaxMs:0,workerBvhTotalMs:0,workerValidateMaxMs:0,workerValidateTotalMs:0,slowestWorker:null,lastError:null};
        function grow(required,header=false){
            if(disposed||!prioritized)return;
            const headerBytes=header?[...records.values()].filter(r=>r.source.headerCorrected).reduce((sum,r)=>sum+r.bytes,0):0;
            const demand=Math.max(bytes+required,header?2*(headerBytes+required):0);
            if(demand<=budgetBytes||budgetBytes>=maximumBudgetBytes)return;
            budgetBytes=Math.min(maximumBudgetBytes,Math.max(demand,Math.ceil(budgetBytes*1.5)));
            deferredBudgetBytes=Math.min(maximumDeferredBudgetBytes,Math.max(deferredBudgetBytes,Math.ceil(budgetBytes/4)));
            counters.budgetGrowths++;
        }
        function configureBudget({initial,maximum,deferredInitial,deferredMaximum,reloadCacheBytes:reloadLimit=reloadCacheBytes,headerGeometryLimit:limit=headerGeometryLimit}={}){
            if(![initial,maximum,deferredInitial,deferredMaximum].every(Number.isSafeInteger)||initial<=0||maximum<initial||deferredInitial<0||deferredMaximum<deferredInitial)return;
            maximumBudgetBytes=maximum;maximumDeferredBudgetBytes=deferredMaximum;headerGeometryLimit=limit===400000?400000:200000;
            reloadCacheBytes=qualifiedReloadBudget(reloadLimit);trimReloadCache();
            budgetBytes=Math.min(maximum,Math.max(initial,budgetBytes));deferredBudgetBytes=Math.min(deferredMaximum,Math.max(deferredInitial,deferredBudgetBytes));
            // Profile change is an explicit budget reduction. Active jobs can
            // be cancelled here; regular admission never cancels an active job.
            if(bytes>budgetBytes)for(const r of [...records.values()].sort((a,b)=>priority(b.tile)-priority(a.tile))){if(bytes<=budgetBytes)break;remove(r,!r.mesh);}
            if(deferredBytes>deferredBudgetBytes)for(const r of [...deferred.values()].sort((a,b)=>priority(b.tile)-priority(a.tile))){if(deferredBytes<=deferredBudgetBytes)break;dropDeferred(r);}
            drain();
        }
        const pending=()=>Array.from(records.values()).filter(r=>!r.mesh).length;
        function account(delta){bytes+=delta;counters.peakBytes=Math.max(counters.peakBytes,bytes);}
        function stop(r,reuse=false){if(r.timer!=null)clearTimeout(r.timer);r.timer=null;if(r.worker){r.worker.onmessage=r.worker.onerror=r.worker.onmessageerror=null;
            if(reuse&&reuseWorker&&!disposed)idleWorker=r.worker;else r.worker.terminate();r.worker=null;}if(active===r)active=null;}
        function remove(r,cancel=false){if(records.get(r.tile)!==r)return;records.delete(r.tile);spatial.remove(r.tile);segments.remove(r.tile);const i=queue.indexOf(r);if(i>=0)queue.splice(i,1);stop(r);clearTimeout(r.loadTimer);account(-r.bytes);r.bytes=0;r.buffer=null;r.mesh=null;r.proof=null;if(cancel){counters.cancelled++;if(r.source.headerCorrected)counters.headerCancelled++;}}
        function publish(r){if(r.committed&&r.loaded&&r.mesh&&!r.published){r.published=true;r.worldBounds=meshWorldBounds(r.mesh,r.source.enuToEcef);spatial.add(r.tile,r.mesh,r.source.enuToEcef);if(!mobile)segments.add(r.tile,r.mesh,r.source.enuToEcef);clearTimeout(r.loadTimer);r.loadTimer=null;counters.published++;if(r.source.headerCorrected)counters.headerPublished++;}}
        function fail(r,error){counters.failed++;if(r.source.headerCorrected)counters.headerFailed++;counters.lastError=String(error?.message??error).slice(0,512);const reason=counters.lastError.toLowerCase();const reasons=counters.workerFailureReasons,key=/timeout/.test(reason)?'timeout':/draco|decoder|wasm/.test(reason)?'decoder':/precision|encoding/.test(reason)?'precision':/limit|size|budget|too large/.test(reason)?'size':/unsupported|extension|format/.test(reason)?'unsupported':/header|gltf|glb|b3dm|index|vertex|triangle|buffer/.test(reason)?'invalidGeometry':/unavailable|message invalid/.test(reason)?'worker':'other';reasons[key]=(reasons[key]??0)+1;if(key==='size'){const detail=/worker output size/.test(reason)?'outputReserve':/declared geometry budget/.test(reason)?'declaredGeometry':/geometry budget/.test(reason)?'bvhGeometry':/b3dm size/.test(reason)?'sourceBytes':/precision/.test(reason)?'precision':'other';counters.workerSizeFailureReasons[detail]=(counters.workerSizeFailureReasons[detail]??0)+1;}remove(r);drain();}
        function drain(){if(disposed||active)return;const index=building||prioritized?queue.reduce((best,r,i)=>best<0||(!building&&r.source.headerCorrected!==queue[best].source.headerCorrected?!r.source.headerCorrected:priority(r.tile)<priority(queue[best].tile))?i:best,-1):queue.findIndex(r=>!r.source.headerCorrected),r=queue.splice(index<0?0:index,1)[0];if(!r)return;if(records.get(r.tile)!==r){drain();return;}
            active=r;counters.started++;if(r.source.headerCorrected)counters.headerStarted++;r.startedAt=performance.now();
            try{
                const w=r.worker=idleWorker??workerFactory();if(idleWorker){idleWorker=null;counters.workerReuses++;}
                w.onmessage=({data})=>{if(active!==r||records.get(r.tile)!==r)return;
                    try{
                        if(data?.error)throw Error(data.error);
                        const b=data?.buffer,s=r.source;if(!(b instanceof ArrayBuffer)||b.byteLength<16||b.byteLength>r.outputReserve)throw Error('CPU worker output size');
                        const h=new DataView(b),v=h.getUint32(4,true),t=h.getUint32(8,true),n=h.getUint32(12,true),err=data.maxCollisionEncodingM;
                        if((s.declaredVertices!==undefined&&v!==s.declaredVertices)||(s.declaredTriangles!==undefined&&t!==s.declaredTriangles)||h.getUint32(0,true)!==0x31435046||(s.headerCorrected?(!v||v>(s.headerGeometryLimit??200000)||!t||t>(s.headerGeometryLimit??200000)):(v!==s.vertices||t!==s.triangles))||!n||n>2*t||16+12*v+12*t+32*n!==b.byteLength||!Number.isFinite(err)||err<0||err+s.maxEncodingM>.02||err+s.maxBoundM>.1)throw Error('CPU worker result header/precision');
                        // The worker has fully validated FPC1 before transfer.
                        r.mesh={vertices:new Float32Array(b,16,3*v),indices:new Uint32Array(b,16+12*v,3*t),bounds:new Float32Array(b,16+12*v+12*t,6*n),children:new Int32Array(b,16+12*v+12*t+24*n,2*n),triangleCount:t,nodeCount:n,byteLength:b.byteLength};
                        if(Number.isInteger(data.segments)&&data.segments>0){counters.maxSegments=Math.max(counters.maxSegments,data.segments);if(data.segments>1)counters.segmentedBuilds++;}
                        r.maxCollisionEncodingM=err;const wall=performance.now()-r.startedAt;counters.workerTotalMs+=wall;counters.workerMaxMs=Math.max(counters.workerMaxMs,wall);if(s.headerCorrected)counters.headerWorkerTotalMs+=wall;
                        const timing=data.timing;
                        if(s.headerCorrected&&Number.isFinite(timing?.headerDecodeMs)&&timing.headerDecodeMs>=0){counters.headerDecodeSamples++;counters.headerDecodeTotalMs+=timing.headerDecodeMs;counters.headerDecodeMaxMs=Math.max(counters.headerDecodeMaxMs,timing.headerDecodeMs);}
                        const validTiming=timing&&[timing.extractMs,timing.bvhMs,timing.validateMs].every(x=>Number.isFinite(x)&&x>=0);
                        if(validTiming){
                            const compute=timing.extractMs+timing.bvhMs+timing.validateMs;
                            counters.workerComputeSamples++;counters.workerComputeTotalMs+=compute;counters.workerComputeMaxMs=Math.max(counters.workerComputeMaxMs,compute);
                            counters.workerOverheadMaxMs=Math.max(counters.workerOverheadMaxMs,wall-compute);
                            counters.workerExtractTotalMs+=timing.extractMs;counters.workerBvhTotalMs+=timing.bvhMs;counters.workerValidateTotalMs+=timing.validateMs;
                            counters.workerExtractMaxMs=Math.max(counters.workerExtractMaxMs,timing.extractMs);counters.workerBvhMaxMs=Math.max(counters.workerBvhMaxMs,timing.bvhMs);counters.workerValidateMaxMs=Math.max(counters.workerValidateMaxMs,timing.validateMs);
                        }
                        if(wall>=counters.workerMaxMs)counters.slowestWorker={wallMs:wall,headerCorrected:s.headerCorrected===true,headerDecodeMs:Number.isFinite(timing?.headerDecodeMs)?timing.headerDecodeMs:null,vertices:v,triangles:t,inputBytes:r.bytes-r.outputReserve-(r.proof?.byteLength??0),outputBytes:b.byteLength,
                            extractMs:validTiming?timing.extractMs:null,bvhMs:validTiming?timing.bvhMs:null,validateMs:validTiming?timing.validateMs:null,
                            overheadMs:validTiming?Math.max(0,wall-timing.extractMs-timing.bvhMs-timing.validateMs):null};
                        const retained=b.byteLength+(r.proof?.byteLength??0);account(retained-r.bytes);r.bytes=retained;stop(r,true);counters.built++;if(r.source.headerCorrected)counters.headerBuilt++;publish(r);drain();
                    }catch(error){fail(r,error);}
                };
                w.onerror=()=>{if(active===r)fail(r,Error('CPU geometry worker unavailable'));};
                w.onmessageerror=()=>{if(active===r)fail(r,Error('CPU geometry worker message invalid'));};
                r.timer=setTimeout(()=>{if(active===r)fail(r,Error('CPU geometry worker timeout'));},timeoutMs);
                const buffer=r.buffer;r.buffer=null;w.postMessage({buffer,source:r.source,reuseDecoder:reuseWorker},[buffer]);
            }catch(error){fail(r,error);}
        }
        function dropDeferred(r,dropped=true){if(deferred.get(r.tile)!==r)return;deferred.delete(r.tile);deferredBytes-=r.size;if(dropped)counters.deferredDropped++;}
        function makeDeferredRoom(tile,size){
            if(protectedTile(tile)&&deferredBytes+size>deferredBudgetBytes&&deferredBudgetBytes<maximumDeferredBudgetBytes){
                deferredBudgetBytes=Math.min(maximumDeferredBudgetBytes,Math.max(deferredBytes+size,Math.ceil(deferredBudgetBytes*1.5)));
                counters.deferredBudgetGrowths=(counters.deferredBudgetGrowths??0)+1;
            }
            if(!deferredBudgetBytes||size>deferredBudgetBytes)return false;
            if(deferredBytes+size<=deferredBudgetBytes&&deferred.size<(maximumDeferredBudgetBytes>8*1048576?256:64))return true;
            const score=priority(tile);
            let remaining=deferredBytes,count=deferred.size;const victims=[],limit=maximumDeferredBudgetBytes>8*1048576?256:64;
            const protect=protectedTile(tile),farther=[...deferred.values()].filter(r=>!protectedTile(r.tile)||protect).map(r=>({r,score:priority(r.tile)})).filter(x=>x.score>score).sort((a,b)=>b.score-a.score).map(x=>x.r);
            for(const far of farther){if(remaining+size<=deferredBudgetBytes&&count<limit)break;victims.push(far);remaining-=far.size;count--;}
            if(remaining+size>deferredBudgetBytes||count>=limit)return false;
            for(const far of victims)dropDeferred(far);return true;
        }
        function storeDeferred(r){deferred.set(r.tile,r);deferredBytes+=r.size;counters.deferredRetained++;counters.deferredPeakBytes=Math.max(counters.deferredPeakBytes,deferredBytes);return r;}
        function rememberDeferred(tile,url,s,b,offset){
            const size=b.byteLength-offset;if(!makeDeferredRoom(tile,size))return null;
            try{return storeDeferred({tile,url,source:s,buffer:b.slice(offset),size,deferred:true,committed:false,loaded:false,created:performance.now()});}catch(_){return null;}
        }
        const reloadEntryLimit=64,reloadProofLimit=256*1024;
        function reloadIdentity(url,source){
            if(typeof url!=='string'||!url.length||url.length>4096)return null;
            try{const signature=JSON.stringify(source);return typeof signature==='string'&&signature.length<=4096?signature:null;}catch(_){return null;}
        }
        function removeReloadEntry(url,evicted=false){
            const entry=reloadCache.get(url);if(!entry)return;
            reloadCache.delete(url);reloadBytes-=entry.size;if(evicted)counters.reloadCacheEvictions++;
        }
        function trimReloadCache(extra=0){
            while(reloadCache.size&&(reloadBytes+extra>reloadCacheBytes||reloadCache.size>=(extra?reloadEntryLimit:reloadEntryLimit+1)))
                removeReloadEntry(reloadCache.keys().next().value,true);
        }
        function retainReload(r){
            if(!reloadCacheBytes||!r.mesh||!(r.proof instanceof Uint8Array)||r.proof.byteLength>reloadProofLimit||!(r.published||r.parked))return false;
            const signature=reloadIdentity(r.url,r.source),size=r.mesh.byteLength+r.proof.byteLength;
            if(signature===null||!Number.isSafeInteger(size)||size<=0||size>reloadCacheBytes)return false;
            removeReloadEntry(r.url);trimReloadCache(size);
            reloadCache.set(r.url,{signature,mesh:r.mesh,proof:r.proof,maxCollisionEncodingM:r.maxCollisionEncodingM,size});
            reloadBytes+=size;counters.reloadCacheRetained++;counters.reloadCachePeakBytes=Math.max(counters.reloadCachePeakBytes,reloadBytes);return true;
        }
        // Undefined means no matching proof; null means exact match but no
        // available CPU residency slot. Never rebuild a known cached mesh
        // merely because its smaller retained output cannot be admitted yet.
        function adoptReload(tile,url,s,b,offset,retry){
            if(!reloadCacheBytes||b.byteLength-offset>reloadProofLimit)return undefined;
            const signature=reloadIdentity(url,s);if(signature===null)return undefined;
            counters.reloadCacheLookups++;
            const entry=reloadCache.get(url);if(!entry)return undefined;
            if(entry.signature!==signature||entry.proof.byteLength!==b.byteLength-offset){
                removeReloadEntry(url);counters.reloadCacheRejected++;return undefined;
            }
            const input=new Uint8Array(b,offset);
            for(let i=0;i<input.length;i++)if(input[i]!==entry.proof[i]){
                removeReloadEntry(url);counters.reloadCacheRejected++;return undefined;
            }
            // The new content's source transform is independently required by
            // get(); reject adoption before publication if already inconsistent.
            if(!matchesTransform({tile,source:s})){counters.reloadCacheRejected++;return undefined;}
            let total=bytes+entry.size;const victims=[];
            if(total>budgetBytes){
                const score=priority(tile);
                for(const far of [...records.values()].filter(r=>r.published&&r.mesh&&(!protectedTile(r.tile)||protectedTile(tile))&&priority(r.tile)>score+25).sort((a,b)=>priority(b.tile)-priority(a.tile))){
                    if(total<=budgetBytes)break;victims.push(far);total-=far.bytes;
                }
            }
            if(total>budgetBytes){
                counters.reloadCacheBudgetDeferred++;
                return retry?null:rememberDeferred(tile,url,s,b,offset);
            }
            removeReloadEntry(url);for(const far of victims){park(far);remove(far);counters.evictedForNear++;}
            const r={tile,url,source:s,mesh:entry.mesh,proof:entry.proof,bytes:entry.size,maxCollisionEncodingM:entry.maxCollisionEncodingM,loaded:false,committed:false,published:false};
            records.set(tile,r);account(r.bytes);r.loadTimer=setTimeout(()=>{if(records.get(tile)===r&&!r.published)remove(r,true);},loadTimeoutMs);
            counters.reloadCacheHits++;return r;
        }
        function park(r){
            // Preserve a small, already validated decoded working set when
            // admission displaces a distant resident. No re-download/decode.
            if(!r.loaded||!r.published||!get(r.tile))return;
            if(!makeDeferredRoom(r.tile,r.bytes)){retainReload(r);return;}
            storeDeferred({tile:r.tile,url:r.url,source:r.source,size:r.bytes,mesh:r.mesh,proof:r.proof,maxCollisionEncodingM:r.maxCollisionEncodingM,content:r.content,deferred:true,parked:true,committed:true,loaded:true,created:performance.now()});counters.deferredParked++;
        }
        function matchesTransform(r){const m=r.tile.computedTransform;return !!m&&r.source.sourceToEcef.every((x,i)=>Number.isFinite(m[i])&&Math.abs(x-m[i])<=1e-6);}
        function pump(now=performance.now()){
            if(disposed||now<nextRetry||!deferred.size)return;nextRetry=now+250;
            for(const r of [...deferred.values()])if(r.loaded?(r.tile.content!==r.content||r.tile.contentReady===false||!matchesTransform(r)):now-r.created>loadTimeoutMs)dropDeferred(r);
            const list=[...deferred.values()].filter(r=>!r.reloadOnly&&r.committed&&r.loaded&&r.tile.contentReady===true&&(!r.waitingProtection||protectedTile(r.tile))&&interestedTile(r.tile)).map(r=>({r,score:priority(r.tile)})).sort((a,b)=>a.score-b.score).map(x=>x.r);
            for(const r of list.slice(0,12)){
                if(r.parked){
                    if(protectedTile(r.tile))grow(r.size,!building&&r.source.headerCorrected);
                    const headerBytes=[...records.values()].filter(x=>x.source.headerCorrected).reduce((sum,x)=>sum+x.bytes,0);
                    if(records.has(r.tile))continue;
                    let total=bytes+r.size,header=headerBytes+(r.source.headerCorrected?r.size:0);const victims=[];
                    const fits=()=>total<=budgetBytes&&(building||!r.source.headerCorrected||header<=budgetBytes/2);
                    // A decoded near mesh can displace only meaningfully more
                    // distant published meshes; never cancel an active job.
                    if(!fits())for(const far of [...records.values()].filter(x=>x.published&&x.mesh&&(building||x.source.headerCorrected)&&(!protectedTile(x.tile)||protectedTile(r.tile))&&priority(x.tile)>priority(r.tile)+25).sort((a,b)=>priority(b.tile)-priority(a.tile))){if(fits())break;victims.push(far);total-=far.bytes;if(far.source.headerCorrected)header-=far.bytes;}
                    if(!fits())continue;
                    dropDeferred(r,false);for(const far of victims){park(far);remove(far);counters.evictedForNear++;}
                    records.set(r.tile,{...r,deferred:false,parked:false,published:true,bytes:r.size,buffer:null,worldBounds:meshWorldBounds(r.mesh,r.source.enuToEcef)});account(r.size);spatial.add(r.tile,r.mesh,r.source.enuToEcef);if(!mobile)segments.add(r.tile,r.mesh,r.source.enuToEcef);counters.deferredRestored++;break;
                }
                if(pending()>=maxPending)continue;
                const admitted=stage(r.tile,r.url,{cpuSource:r.source,buffer:r.buffer},true);
                if(!admitted)continue;dropDeferred(r,false);admitted.loaded=true;admitted.content=r.content;if(r.waitingFocus)counters.focusReadmitted++;counters.deferredReadmitted++;commit(admitted);break;
            }
        }
        function stage(tile,url,result,retry=false){
            if(disposed||!workerFactory){counters.unsupported++;return null;}
            // A reload may reuse a decoded mesh only after exact byte and source-frame comparison.
            let previous=!retry?deferred.get(tile):null;
            if(previous)dropDeferred(previous,false);
            if(records.has(tile)){if(retry)return null;remove(records.get(tile),true);drain();}
            const raw=result?.cpuSource,b=result?.buffer,offset=result?.offset??0,header=raw?.headerCorrected===true;
            let s=header?{...raw,headerGeometryLimit}:raw;
            if(!s||!Array.isArray(s.sourceToEcef)||s.sourceToEcef.length!==16||!Array.isArray(s.enuToEcef)||s.enuToEcef.length!==16||!(b instanceof ArrayBuffer)||!Number.isSafeInteger(offset)||offset<0||b.byteLength-offset<28||b.byteLength-offset>16*1048576||!Number.isFinite(s.maxBoundM)||s.maxBoundM<0||s.maxBoundM>.1||!Number.isFinite(s.maxEncodingM)||s.maxEncodingM<0||s.maxEncodingM>.02||(!header&&(!Number.isInteger(s.vertices)||s.vertices<1||s.vertices>200000||!Number.isInteger(s.triangles)||s.triangles<1||s.triangles>200000))){counters.unsupported++;return null;}
            // Rendering and datum correction have already been admitted independently.
            // Retain compressed/input bytes within the existing deferred budget;
            // decode optional physics geometry when it enters a protected corridor.
            if(!interestedTile(tile)){
                if(retry)return null;
                // Keep exact, validated reload proofs on their normal path.
                if(!previous?.reloadOnly){
                    const r=rememberDeferred(tile,url,s,b,offset);
                    if(r){r.waitingFocus=true;counters.focusDeferred++;return r;}
                    // If the deferred store cannot retain exact source bytes,
                    // keep the previous admission path and its existing cap.
                    counters.focusFallback++;
                }
            }
            const memo=adoptReload(tile,url,s,b,offset,retry);
            if(memo!==undefined)return memo;
            const declaration=header&&!building&&!mobile?declaredGeometry(b,offset):null;
            if(declaration){
                counters.headerDeclaredPreflights++;
                counters.headerDeclaredMaxVertices=Math.max(counters.headerDeclaredMaxVertices,declaration.vertices);
                counters.headerDeclaredMaxTriangles=Math.max(counters.headerDeclaredMaxTriangles,declaration.triangles);
                const size=Math.max(declaration.vertices,declaration.triangles);
                const eligibleExtended=headerGeometryLimit===400000&&size>400000&&size<=600000;
                const extended=eligibleExtended&&protectedTile(tile);
                if(eligibleExtended&&!extended){
                    if(!retry){counters.headerDeclaredDeferredForProtection++;const r=rememberDeferred(tile,url,s,b,offset);if(r)r.waitingProtection=true;return r;}
                    return null;
                }
                if(size>headerGeometryLimit&&!extended){counters.headerDeclaredRejected++;return null;}
                s={...s,headerGeometryLimit:extended?600000:headerGeometryLimit,declaredVertices:declaration.vertices,declaredTriangles:declaration.triangles};
            }
            // The streamed hierarchy can recreate a tile object. The deferred
            // store already caps the search at 64/256 records. Never reuse by
            // URL alone, and only adopt an unloaded, fully proven mesh.
            if(!previous&&!retry&&!mobile&&!building&&prioritized&&protectedTile(tile)){
                const signature=JSON.stringify(s);
                for(const candidate of deferred.values()){
                    if(!candidate.reloadOnly||!candidate.proof||candidate.url!==url||candidate.proof.byteLength!==b.byteLength-offset||JSON.stringify(candidate.source)!==signature)continue;
                    previous=candidate;break;
                }
            }
            if(previous?.reloadOnly&&previous.proof&&previous.url===url&&previous.proof.byteLength===b.byteLength-offset&&JSON.stringify(previous.source)===JSON.stringify(s)){
                const input=new Uint8Array(b,offset),proof=previous.proof;
                let same=true;for(let i=0;i<input.length;i++)if(input[i]!==proof[i]){same=false;break;}
                const headerBytes=!building&&header?[...records.values()].filter(r=>r.source.headerCorrected).reduce((sum,r)=>sum+r.bytes,0):0;
                if(same&&bytes+previous.size<=budgetBytes&&(building||!header||headerBytes+previous.size<=budgetBytes/2)){
                    if(previous.tile!==tile){dropDeferred(previous,false);counters.exactCrossTileReloadReuses++;}
                    const r={tile,url,source:s,mesh:previous.mesh,proof,bytes:previous.size,maxCollisionEncodingM:previous.maxCollisionEncodingM,loaded:false,committed:false,published:false};
                    records.set(tile,r);account(r.bytes);r.loadTimer=setTimeout(()=>{if(records.get(tile)===r&&!r.published)remove(r,true);},loadTimeoutMs);counters.exactReloadReuses++;return r;
                }
                counters.exactReloadRejected++;
            }
            // Balanced median splitting yields at most this many nodes. Reserve
            // both transferred source bytes and the maximum encoded FPC bytes.
            const v=header?(declaration?.vertices??s.headerGeometryLimit):s.vertices,t=header?(declaration?.triangles??s.headerGeometryLimit):s.triangles;
            const n=2*Math.pow(2,Math.max(0,Math.ceil(Math.log2(t/16))))-1;
            const outputReserve=16+12*v+12*t+32*n;
            // Retain a small byte-for-byte proof only when budgeted, never rely
            // on URL identity or a hash collision to reuse changed source data.
            // Native infrastructure tiles frequently exceed the old 256 KiB
            // proof limit. Protected desktop and bounded mobile building
            // proofs are charged to the existing active memory budget.
            const proofLimit=building?256*1024:1024*1024;
            const desktopProof=!mobile&&prioritized&&deferredBudgetBytes>0&&protectedTile(tile);
            const mobileProof=reloadCacheBytes>0&&reloadIdentity(url,s)!==null;
            const proofBytes=(desktopProof||mobileProof)&&b.byteLength-offset<=proofLimit?b.byteLength-offset:0;
            const reserve=b.byteLength-offset+outputReserve+proofBytes;
            if(pending()<maxPending&&protectedTile(tile))grow(reserve,!building&&header);
            if(reserve>budgetBytes||prioritized&&!building&&header&&reserve>budgetBytes/2){counters.budgetDeferred++;if(header)counters.headerDeferred++;return null;}
            // Preserve a pending slot and half of the payload budget for the
            // already qualified vertex-corrected pilot. Header work is best effort.
            if(!building&&header&&prioritized&&[...records.values()].filter(r=>r.source.headerCorrected&&!r.mesh).length>=Math.max(1,Math.min(2,maxPending-1))){
                if(!retry){counters.budgetDeferred++;counters.headerDeferred++;return rememberDeferred(tile,url,s,b,offset);}return null;
            }
            if(building||prioritized&&header){
                const distance=priority(tile);
                // Never preempt an active worker; evict only meaningfully more
                // distant queued/resident records and preserve the hard cap.
                let total=bytes+reserve,count=pending(),headerBytes=[...records.values()].filter(r=>r.source.headerCorrected).reduce((sum,r)=>sum+r.bytes,0)+(header?reserve:0);
                const fits=()=>count<maxPending&&total<=budgetBytes&&(building||!header||headerBytes<=budgetBytes/2);
                const victims=[];
                if(!fits())for(const r of [...records.values()].filter(r=>r!==active&&(building||r.source.headerCorrected)&&(!protectedTile(r.tile)||protectedTile(tile))&&priority(r.tile)>distance+25).sort((a,b)=>priority(b.tile)-priority(a.tile))){
                    if(fits())break;if(count>=maxPending&&r.mesh)continue;
                    victims.push(r);total-=r.bytes;if(!r.mesh)count--;if(r.source.headerCorrected)headerBytes-=r.bytes;
                }
                if(fits())for(const r of victims){park(r);remove(r,!r.mesh);counters.evictedForNear++;}
            }
            const headerRecords=header&&!building?[...records.values()].filter(r=>r.source.headerCorrected):[];
            const headerLimit=prioritized?Math.max(1,Math.min(2,maxPending-1)):1;
            const headerBytes=prioritized?headerRecords.reduce((sum,r)=>sum+r.bytes,0):bytes;
            if(pending()>=maxPending||bytes+reserve>budgetBytes||!building&&header&&(headerRecords.filter(r=>!r.mesh).length>=headerLimit||pending()>=Math.max(1,maxPending-1)||headerBytes+reserve>budgetBytes/2)){
                if(!retry){counters.budgetDeferred++;if(header)counters.headerDeferred++;return rememberDeferred(tile,url,s,b,offset);}return null;
            }
            try{const copyStart=performance.now(),copy=b.slice(offset),copyMs=performance.now()-copyStart;counters.copyTotalMs+=copyMs;counters.copyMaxMs=Math.max(counters.copyMaxMs,copyMs);const r={tile,url,source:s,buffer:copy,proof:proofBytes?new Uint8Array(copy.slice(0)):null,bytes:reserve,outputReserve,loaded:false,mesh:null,committed:false,published:false};records.set(tile,r);account(reserve);r.loadTimer=setTimeout(()=>{if(records.get(tile)===r&&!r.published){remove(r,true);drain();}},loadTimeoutMs);counters.staged++;if(proofBytes){counters.exactReloadProofAdmissions++;counters.exactReloadProofBytes+=proofBytes;}if(header)counters.headerStaged++;if(s.headerGeometryLimit===600000)counters.headerExtendedAdmissions++;counters.peakPending=Math.max(counters.peakPending,pending());return r;}
            catch(error){counters.failed++;counters.lastError=String(error);return null;}
        }
        function commit(r){if(r?.deferred){if(deferred.get(r.tile)===r)r.committed=true;return;}if(!r||records.get(r.tile)!==r||r.committed)return;r.committed=true;if(r.mesh){publish(r);return;}queue.push(r);drain();}
        function cancel(r){if(r?.deferred){dropDeferred(r);return;}if(r){remove(r,true);drain();}}
        function residency(tile,loaded){const d=deferred.get(tile);if(d){if(loaded){if(!d.reloadOnly){d.loaded=true;d.content=tile.content;}}else if(!d.reloadOnly){
            if(d.parked&&d.proof&&retainReload(d))dropDeferred(d,false);
            else if(d.parked&&d.proof&&!mobile){d.reloadOnly=true;d.loaded=false;d.content=null;d.created=performance.now();}
            else dropDeferred(d);
        }}const r=records.get(tile);if(!r)return;if(loaded){r.loaded=true;r.content=tile.content;publish(r);}else{
            if(!retainReload(r)&&!mobile&&r.published&&r.mesh&&r.proof&&makeDeferredRoom(tile,r.bytes)){
                storeDeferred({tile,url:r.url,source:r.source,proof:r.proof,mesh:r.mesh,maxCollisionEncodingM:r.maxCollisionEncodingM,size:r.bytes,reloadOnly:true,parked:true,deferred:true,committed:true,loaded:false,created:performance.now()});counters.exactReloadRetained++;
            }
            remove(r,!r.mesh);drain();
        }}
        const uriKey=url=>{try{const u=new URL(url);return u.origin+u.pathname;}catch(_){return url;}};
        function failed(url){for(const key of reloadCache.keys())if(uriKey(key)===uriKey(url))removeReloadEntry(key);for(const r of [...deferred.values()])if(uriKey(r.url)===uriKey(url))dropDeferred(r);for(const r of Array.from(records.values()))if(uriKey(r.url)===uriKey(url))remove(r,!r.mesh);drain();}
        function get(tile){const r=records.get(tile);if(!r?.loaded||!r.mesh||!r.published||tile.contentReady===false||tile.content!==r.content)return null;
            if(!matchesTransform(r))return null;
            return {mesh:r.mesh,enuToEcef:r.source.enuToEcef,worldBounds:r.worldBounds,maxCollisionEncodingM:r.maxCollisionEncodingM,headerCorrected:r.source.headerCorrected===true};
        }
        function status(){let resident=0,headerResident=0,awaitingLoad=0,triangles=0,retainedBytes=0;for(const r of records.values())if(r.mesh){retainedBytes+=r.bytes;if(get(r.tile)){resident++;if(r.source.headerCorrected)headerResident++;triangles+=r.mesh.triangleCount;}else awaitingLoad++;}
            return {...counters,...spatial.status(),...segments.status(),workerFailureReasons:{...counters.workerFailureReasons},workerSizeFailureReasons:{...counters.workerSizeFailureReasons},reloadCacheBytes:reloadBytes,reloadCacheBudgetBytes:reloadCacheBytes,reloadCacheCount:reloadCache.size,deferredBytes,deferredBudgetBytes,deferredCount:deferred.size,supported:!!workerFactory,disposed,budgetBytes,maximumBudgetBytes,maximumDeferredBudgetBytes,headerGeometryLimit,maxPending,accountedBytes:bytes,retainedBytes,resident,headerResident,awaitingLoad,triangles,pending:pending(),workerActive:!!active,queued:queue.length,productionApproved:false};}
        function dispose(){if(disposed)return;disposed=true;for(const key of reloadCache.keys())removeReloadEntry(key);for(const r of [...deferred.values()])dropDeferred(r);idleWorker?.terminate();idleWorker=null;for(const r of Array.from(records.values()))remove(r,!r.mesh);}
        return {stage,commit,cancel,residency,failed,get,status,dispose,pump,configureBudget,nearResidentTiles:(point,radius)=>segments.filter(spatial.near(point,radius),point,radius).filter(tile=>!!get(tile)),residentTiles:()=>Array.from(records.values()).filter(r=>r.published&&r.loaded).map(r=>r.tile)};
    }
    // Bounded sweep of the supplied native tiles. Positive-only callers can
    // hard-stop on a proven triangle contact; no mode infers complete coverage
    // from a cached CPU subset.
    function shadowSweep(tiles,get,from,to,radius,{now=()=>performance.now(),budgetMs=2,maxNodes=1024,maxTriangles=256,maxTiles=512,allowInitialEscape=false,positiveOnly=false,preferredTile=null}={}){
        const start=now(),deadline=start+budgetMs,stats={nodes:0,triangles:0};
        let candidates=0,tested=0,missing=0,unknownBounds=0,best=null,found=false,limited=false,headerTested=0,headerTriangles=0,headerHit=false,contact=null,broadRejected=0,preferredTileTested=false;
        const result=()=>({state:limited?'budget':!tested&&!found?'unavailable':missing||unknownBounds?'partial':'sampled',
            candidates,tested,missing,unknownBounds,broadRejected,partitionRejects:stats.partitionRejects??0,partitionRootsTested:stats.partitionRootsTested??0,partitionRootsSelected:stats.partitionRootsSelected??0,preferredTileTested,nodes:stats.nodes,triangles:stats.triangles,headerTested,headerTriangles,headerHit,
            hit:found?true:tested>0&&!limited?false:null,fraction:best,...(contact&&(positiveOnly||!limited)?{contact}:{}),completeCoverage:false,durationMs:Math.max(0,now()-start)});
        if(!Array.isArray(tiles)||!tiles.length||!from||!to||![from.x,from.y,from.z,to.x,to.y,to.z,radius].every(Number.isFinite)||radius<=0||radius>1)return result();
        const capped=tiles.length>maxTiles;
        if(capped&&!positiveOnly){limited=true;return result();}
        const Collision=typeof module==='object'&&module.exports?require('../scenery/scenery_collision.js'):globalThis.FPVSceneryCollision;
        if(!Collision?.sweep)return result();
        const p=[from.x,from.y,from.z],q=[to.x,to.y,to.z],d=q.map((v,i)=>v-p[i]),length2=d.reduce((sum,v)=>sum+v*v,0);
        if(length2>225)return result();
        const seen=new Set();
        // An existing exact native ray is a useful candidate order hint only.
        // Do not add a foreign tile or relax LOD/portal/transform checks.
        const ordered=preferredTile&&tiles.includes(preferredTile)?[preferredTile,...tiles.filter(t=>t!==preferredTile)]:tiles;
        for(const tile of (capped?ordered.slice(0,maxTiles):ordered)){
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
            const worldBounds=entry.worldBounds??meshWorldBounds(entry.mesh,m);
            if(worldBounds&&worldBounds.lo.some((v,i)=>Math.max(p[i],q[i])+radius<v||Math.min(p[i],q[i])-radius>worldBounds.hi[i])){
                broadRejected++;tested++;if(entry.headerCorrected)headerTested++;if(tile===preferredTile)preferredTileTested=true;continue;
            }
            const local=a=>{const x=a[0]-m[12],y=a[1]-m[13],z=a[2]-m[14];return [m[0]*x+m[1]*y+m[2]*z,m[4]*x+m[5]*y+m[6]*z,m[8]*x+m[9]*y+m[10]*z];};
            const before=stats.triangles,hit=Collision.sweep(entry.mesh,local(p),local(q),radius,'double',stats,{now,deadline,nodes:maxNodes,triangles:maxTriangles,allowInitialEscape,positiveOnly});
            if(entry.headerCorrected){headerTriangles+=stats.triangles-before;if(hit)headerHit=true;}
            if(hit){found=true;if(!positiveOnly&&(best===null||hit.fraction<best)){best=hit.fraction;
                const tri=triangleAt(entry.mesh,hit.triangle);contact={key:tileKey(tile),triangle:hit.triangle,signature:triangleSignature(tri),world:worldPoint(m,tri[0].map((x,k)=>(x+tri[1][k]+tri[2][k])/3))};
            }}
            if(hit&&positiveOnly){const tri=triangleAt(entry.mesh,hit.triangle);contact={key:tileKey(tile),triangle:hit.triangle,signature:triangleSignature(tri),world:worldPoint(m,tri[0].map((x,k)=>(x+tri[1][k]+tri[2][k])/3))};tested++;if(entry.headerCorrected)headerTested++;return result();}
            if(stats.incomplete){limited=true;break;}
            if(tile===preferredTile)preferredTileTested=true;
            tested++;if(entry.headerCorrected)headerTested++;
        }
        if(capped)limited=true;
        return result();
    }
    const collisionApi=()=>typeof module==='object'&&module.exports?require('../scenery/scenery_collision.js'):globalThis.FPVSceneryCollision;
    const tunnelApi=()=>typeof module==='object'&&module.exports?require('./scene_environment.js').FPVTunnelFlythrough:globalThis.FPVTunnelFlythrough;
    const localPoint=(m,p)=>{const x=p.x-m[12],y=p.y-m[13],z=p.z-m[14];return [m[0]*x+m[1]*y+m[2]*z,m[4]*x+m[5]*y+m[6]*z,m[8]*x+m[9]*y+m[10]*z];};
    const worldPoint=(m,p)=>({x:m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],y:m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],z:m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]});
    const triangleSignature=tri=>JSON.stringify(tri.map(p=>p.map(x=>Math.round(x*1000))).sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]));
    const triangleAt=(mesh,i)=>[0,1,2].map(j=>Array.from(mesh.vertices.subarray(3*mesh.indices[3*i+j],3*mesh.indices[3*i+j]+3)));
    function tileKey(tile){try{const u=new URL(tile._contentResource?.url??tile.content?.url);return u.protocol==='https:'?u.origin+u.pathname:null;}catch(_){return null;}}
    const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
    function targetCandidates(tiles,get,origin,{maxTiles=32,maxTrianglesPerTile=768,maxDistance=420,orientation="wall",maxFacesPerTile=4,maxTargets=48,diversify=false}={}){
        const candidates=[...new Set(tiles)].map(tile=>({tile,key:tileKey(tile),sphere:tile.boundingSphere??tile.boundingVolume?.boundingSphere}))
            .filter(x=>x.key&&x.sphere?.center&&Number.isFinite(x.sphere.radius)&&gap(x.sphere.center,origin)<=maxDistance+x.sphere.radius)
            .sort((a,b)=>Math.max(0,gap(a.sphere.center,origin)-a.sphere.radius)-Math.max(0,gap(b.sphere.center,origin)-b.sphere.radius)||a.key.localeCompare(b.key)).slice(0,256);
        const output=[];let readyTiles=0;
        for(const {tile,key} of candidates){const entry=get(tile),mesh=entry?.mesh,m=entry?.enuToEcef;if(!mesh||!m)continue;if(++readyTiles>maxTiles)break;const buckets=new Map();
            const stride=Math.max(1,Math.ceil(mesh.triangleCount/maxTrianglesPerTile));
            for(let start=0;start<mesh.triangleCount;start+=stride){const i=Math.min(mesh.triangleCount-1,start+(Math.floor(start/stride)%stride));const t=triangleAt(mesh,i),u=t[1].map((v,k)=>v-t[0][k]),v=t[2].map((x,k)=>x-t[0][k]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n);
                // A substantial wall triangle, rather than a bounding box or a
                // narrow edge: reject horizontal and degenerate surfaces.
                if(length<.5||(orientation==="horizontal"?Math.abs(n[2])/length<.85:Math.abs(n[2])/length>.35))continue;
                const center=t[0].map((x,k)=>(x+t[1][k]+t[2][k])/3),world=worldPoint(m,center),distance=gap(world,origin);
                if(distance<10||distance>maxDistance)continue;
                const margin=length/(3*Math.max(Math.hypot(...u),Math.hypot(...v),Math.hypot(...u.map((x,k)=>x-v[k]))));
                // Prefer a face whose centroid is sufficiently far from its edges.
                // Narrow facets remain possible, but rank behind robust targets.
                const score=distance+Math.max(0,.7-margin)*100, bucket=center.map(x=>Math.floor(x/8)).join(":")+":"+Math.floor(Math.atan2(n[1],n[0])*4/Math.PI);
                const best=buckets.get(bucket);if(!best||score<best.score)buckets.set(bucket,{key,triangle:i,world,marginMeters:margin,normal:{x:m[0]*n[0]/length+m[4]*n[1]/length+m[8]*n[2]/length,y:m[1]*n[0]/length+m[5]*n[1]/length+m[9]*n[2]/length,z:m[2]*n[0]/length+m[6]*n[1]/length+m[10]*n[2]/length},score,signature:triangleSignature(t)});
            }
            const faces=[...buckets.values()].sort((a,b)=>a.score-b.score||a.triangle-b.triangle);
            let chosen=faces;
            if(diversify){
                // A long tile can span an entire valley. Keep different
                // spatial bands represented before filling from local detail.
                const bands=new Map();for(const face of faces){const w=face.world,key=[w.x,w.y,w.z].map(x=>Math.floor(x/32)).join(':');if(!bands.has(key))bands.set(key,face);}
                const first=[...bands.values()],used=new Set(first);chosen=[...first,...faces.filter(x=>!used.has(x))];
            }
            output.push(...chosen.slice(0,maxFacesPerTile).map((face,rank)=>({...face,rank})));
        }
        return output.sort((a,b)=>a.rank-b.rank||a.score-b.score||a.key.localeCompare(b.key)||a.triangle-b.triangle).slice(0,maxTargets);
    }
    function adjacentSurfaceSignatures(a,b){
        let x,y;try{x=JSON.parse(a);y=JSON.parse(b);}catch(_){return false;}
        const valid=t=>Array.isArray(t)&&t.length===3&&t.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isSafeInteger));
        if(!valid(x)||!valid(y))return false;
        const key=p=>p.join(','),shared=new Set(x.map(key).filter(k=>y.some(p=>key(p)===k)));
        if(shared.size!==2)return false;
        const sub=(p,q)=>p.map((v,i)=>v-q[i]),dot=(p,q)=>p.reduce((v,n,i)=>v+n*q[i],0),normal=t=>{const u=sub(t[1],t[0]),v=sub(t[2],t[0]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n);return length>1?n.map(k=>k/length):null;};
        const nx=normal(x),ny=normal(y);if(!nx||!ny||Math.abs(dot(nx,ny))<.9998)return false;
        // Millimetre signatures: every vertex within 5 mm of the other plane.
        return x.every(p=>Math.abs(dot(sub(p,y[0]),ny))<=5)&&y.every(p=>Math.abs(dot(sub(p,x[0]),nx))<=5);
    }
    // Only the first surface among currently resident validated geometry.
    // Filter the source bounds before applying the traversal cap. Unknown
    // bounds remain candidates; a budget stop never identifies a first face.
    function firstSurface(tiles,get,from,to,{radius=.25,now=()=>performance.now(),budgetMs=12,maxNodes=16384,maxTriangles=8192,maxTiles=512}={}){
        const start=now(),d=[to.x-from.x,to.y-from.y,to.z-from.z],len2=d.reduce((s,v)=>s+v*v,0),near=[];
        if(!Number.isFinite(len2)||len2>225||len2<=0)return {state:'unavailable',contact:null};
        for(const tile of tiles){
            if(now()-start>=budgetMs)return {state:'budget',contact:null};
            const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
            if(c&&[c.x,c.y,c.z,sphere.radius].every(Number.isFinite)&&sphere.radius>=0){
                const delta=[c.x-from.x,c.y-from.y,c.z-from.z],f=Math.max(0,Math.min(1,delta.reduce((sum,v,i)=>sum+v*d[i],0)/len2));
                if(Math.hypot(...delta.map((v,i)=>v-f*d[i]))>sphere.radius+radius+.1)continue;
            }
            near.push(tile);
        }
        near.sort((a,b)=>(tileKey(a)??'').localeCompare(tileKey(b)??''));
        const report=shadowSweep(near,get,from,to,radius,{now,budgetMs:Math.max(0,budgetMs-(now()-start)),maxNodes,maxTriangles,maxTiles});
        return {...report,contact:report.state==='budget'?null:report.contact??null};
    }
    function targetContact(tiles,get,from,to,target,radius=.25){
        if(!target||!Number.isInteger(target.triangle)||target.triangle<0)return false;
        for(const tile of tiles){if(tileKey(tile)!==target.key)continue;const entry=get(tile),mesh=entry?.mesh,m=entry?.enuToEcef;
            if(!mesh||!m||target.triangle>=mesh.triangleCount)continue;
            const tri=triangleAt(mesh,target.triangle),signature=triangleSignature(tri);
            if(signature!==target.signature)continue;
            const center=worldPoint(m,tri[0].map((x,k)=>(x+tri[1][k]+tri[2][k])/3));
            if(gap(center,target.world)>.02)continue;
            if(tunnelApi()?.sweptSphereHitsTriangle(localPoint(m,from),localPoint(m,to),tri,radius*radius))return true;
        }return false;
    }
    // RF shadow evidence: the same resident BVHs can prove a surface crossing.
    // Never infer a clear path, attenuation or survey completeness from this subset.
    function rfShadow(tiles,get,from,to,{now=()=>performance.now(),budgetMs=1,maxTiles=64,maxNodes=1024,maxTriangles=512}={}){
        const start=now(),budget={clock:now,deadline:start+budgetMs,nodes:maxNodes,triangles:maxTriangles};
        const result={complete:false,state:'unavailable',crossing:false,candidates:0,tested:0,missing:0,nodes:0,triangles:0,durationMs:0};
        const d=[to.x-from.x,to.y-from.y,to.z-from.z],len2=d.reduce((s,v)=>s+v*v,0);
        if(!Number.isFinite(len2)||len2<1||len2>50000**2)return result;
        const api=collisionApi(),near=[];
        let scanned=0,scanLimited=false;
        for(const tile of tiles){if(++scanned>2048||now()>=budget.deadline){scanLimited=true;break;}const sphere=tile.boundingSphere??tile.boundingVolume?.boundingSphere,c=sphere?.center;if(!c||!Number.isFinite(sphere.radius)){result.missing++;continue;}
            const delta=[c.x-from.x,c.y-from.y,c.z-from.z],f=Math.max(0,Math.min(1,delta.reduce((s,v,i)=>s+v*d[i],0)/len2));
            if(Math.hypot(...delta.map((v,i)=>v-f*d[i]))<=sphere.radius+.1)near.push({tile,f});}
        near.sort((a,b)=>a.f-b.f);result.candidates=near.length;
        for(const {tile} of near.slice(0,maxTiles)){
            if(now()>=budget.deadline||budget.nodes<=0||budget.triangles<=0){result.state='budget';break;}
            const entry=get(tile),m=entry?.enuToEcef;if(!entry?.mesh||!m){result.missing++;continue;}
            const trace=api.rfTrace(entry.mesh,localPoint(m,from),localPoint(m,to),1,868,0,budget);result.tested++;
            if(trace.hits.length){result.crossing=true;result.state='crossing';break;}
            if(!trace.complete){result.state='budget';break;}result.state='partial';
        }
        if(!result.crossing&&(scanLimited||near.length>maxTiles))result.state='budget';
        result.nodes=maxNodes-budget.nodes;result.triangles=maxTriangles-budget.triangles;result.durationMs=Math.max(0,now()-start);return result;
    }
    return {create,createSpatialIndex,createSegmentSpatialIndex,meshWorldBounds,declaredGeometry,shadowSweep,firstSurface,targetCandidates,targetContact,adjacentSurfaceSignatures,rfShadow};
});
