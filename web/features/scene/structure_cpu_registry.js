// Experimental shadow registry: CPU geometry is scoped to the exact native
// tile object and published only after both validated BVH and tileLoad exist.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuRegistry=api;})(globalThis,function(){
    'use strict';
    const workerUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('./structure_cpu_worker.js',document.currentScript.src).href:null;
    function create({mobile=false,workerFactory=workerUrl&&typeof Worker!=='undefined'?()=>new Worker(workerUrl):null,
        budgetBytes=(mobile?24:48)*1048576,maxPending=mobile?2:4,timeoutMs=30000,loadTimeoutMs=60000}={}){
        const records=new Map(),queue=[];let active=null,disposed=false,bytes=0;
        const counters={staged:0,started:0,built:0,published:0,failed:0,cancelled:0,budgetDeferred:0,unsupported:0,peakBytes:0,peakPending:0,copyTotalMs:0,copyMaxMs:0,workerTotalMs:0,workerMaxMs:0,lastError:null};
        const pending=()=>Array.from(records.values()).filter(r=>!r.mesh).length;
        function account(delta){bytes+=delta;counters.peakBytes=Math.max(counters.peakBytes,bytes);}
        function stop(r){if(r.timer!=null)clearTimeout(r.timer);r.timer=null;if(r.worker){r.worker.onmessage=r.worker.onerror=r.worker.onmessageerror=null;r.worker.terminate();r.worker=null;}if(active===r)active=null;}
        function remove(r,cancel=false){if(records.get(r.tile)!==r)return;records.delete(r.tile);const i=queue.indexOf(r);if(i>=0)queue.splice(i,1);stop(r);clearTimeout(r.loadTimer);account(-r.bytes);r.bytes=0;r.buffer=null;r.mesh=null;if(cancel)counters.cancelled++;}
        function publish(r){if(r.loaded&&r.mesh&&!r.published){r.published=true;clearTimeout(r.loadTimer);r.loadTimer=null;counters.published++;}}
        function fail(r,error){counters.failed++;counters.lastError=String(error?.message??error).slice(0,512);remove(r);drain();}
        function drain(){if(disposed||active)return;const r=queue.shift();if(!r)return;if(records.get(r.tile)!==r){drain();return;}
            active=r;counters.started++;r.startedAt=performance.now();
            try{
                const w=r.worker=workerFactory();
                w.onmessage=({data})=>{if(active!==r||records.get(r.tile)!==r)return;
                    try{
                        if(data?.error)throw Error(data.error);
                        const b=data?.buffer,s=r.source;if(!(b instanceof ArrayBuffer)||b.byteLength<16||b.byteLength>r.outputReserve)throw Error('CPU worker output size');
                        const h=new DataView(b),v=h.getUint32(4,true),t=h.getUint32(8,true),n=h.getUint32(12,true),err=data.maxCollisionEncodingM;
                        if(h.getUint32(0,true)!==0x31435046||v!==s.vertices||t!==s.triangles||!n||n>2*t||16+12*v+12*t+32*n!==b.byteLength||!Number.isFinite(err)||err<0||err+s.maxEncodingM>.02||err+s.maxBoundM>.1)throw Error('CPU worker result header/precision');
                        // The worker has fully validated FPC1 before transfer.
                        r.mesh={vertices:new Float32Array(b,16,3*v),indices:new Uint32Array(b,16+12*v,3*t),bounds:new Float32Array(b,16+12*v+12*t,6*n),children:new Int32Array(b,16+12*v+12*t+24*n,2*n),triangleCount:t,nodeCount:n,byteLength:b.byteLength};
                        r.maxCollisionEncodingM=err;const wall=performance.now()-r.startedAt;counters.workerTotalMs+=wall;counters.workerMaxMs=Math.max(counters.workerMaxMs,wall);account(b.byteLength-r.bytes);r.bytes=b.byteLength;stop(r);counters.built++;publish(r);drain();
                    }catch(error){fail(r,error);}
                };
                w.onerror=()=>{if(active===r)fail(r,Error('CPU geometry worker unavailable'));};
                w.onmessageerror=()=>{if(active===r)fail(r,Error('CPU geometry worker message invalid'));};
                r.timer=setTimeout(()=>{if(active===r)fail(r,Error('CPU geometry worker timeout'));},timeoutMs);
                const buffer=r.buffer;r.buffer=null;w.postMessage({buffer,source:r.source},[buffer]);
            }catch(error){fail(r,error);}
        }
        function stage(tile,url,result){
            if(disposed||!workerFactory){counters.unsupported++;return null;}
            // A new import on the same tile object invalidates the previous content.
            if(records.has(tile)){remove(records.get(tile),true);drain();}
            const s=result?.cpuSource,b=result?.buffer;
            if(!s||!Array.isArray(s.sourceToEcef)||s.sourceToEcef.length!==16||!Array.isArray(s.enuToEcef)||s.enuToEcef.length!==16||!(b instanceof ArrayBuffer)||b.byteLength<28||b.byteLength>16*1048576||!Number.isInteger(s.vertices)||s.vertices<1||s.vertices>200000||!Number.isInteger(s.triangles)||s.triangles<1||s.triangles>200000){counters.unsupported++;return null;}
            // Balanced median splitting yields at most this many nodes. Reserve
            // both transferred source bytes and the maximum encoded FPC bytes.
            const n=2*Math.pow(2,Math.max(0,Math.ceil(Math.log2(s.triangles/16))))-1;
            const outputReserve=16+12*s.vertices+12*s.triangles+32*n,reserve=b.byteLength+outputReserve;
            if(pending()>=maxPending||bytes+reserve>budgetBytes){counters.budgetDeferred++;return null;}
            try{const copyStart=performance.now(),copy=b.slice(0),copyMs=performance.now()-copyStart;counters.copyTotalMs+=copyMs;counters.copyMaxMs=Math.max(counters.copyMaxMs,copyMs);const r={tile,url,source:s,buffer:copy,bytes:reserve,outputReserve,loaded:false,mesh:null,committed:false,published:false};records.set(tile,r);account(reserve);r.loadTimer=setTimeout(()=>{if(records.get(tile)===r&&!r.published){remove(r,true);drain();}},loadTimeoutMs);counters.staged++;counters.peakPending=Math.max(counters.peakPending,pending());return r;}
            catch(error){counters.failed++;counters.lastError=String(error);return null;}
        }
        function commit(r){if(!r||records.get(r.tile)!==r||r.committed)return;r.committed=true;queue.push(r);drain();}
        function cancel(r){if(r){remove(r,true);drain();}}
        function residency(tile,loaded){const r=records.get(tile);if(!r)return;if(loaded){r.loaded=true;publish(r);}else{remove(r,!r.mesh);drain();}}
        const uriKey=url=>{try{const u=new URL(url);return u.origin+u.pathname;}catch(_){return url;}};
        function failed(url){for(const r of Array.from(records.values()))if(uriKey(r.url)===uriKey(url))remove(r,!r.mesh);drain();}
        function get(tile){const r=records.get(tile);if(!r?.loaded||!r.mesh||!r.published||tile.contentReady===false)return null;
            const m=tile.computedTransform,expected=r.source.sourceToEcef;
            if(!m||expected.some((x,i)=>Math.abs(x-m[i])>1e-6||!Number.isFinite(m[i])))return null;
            return {mesh:r.mesh,enuToEcef:r.source.enuToEcef,maxCollisionEncodingM:r.maxCollisionEncodingM};
        }
        function status(){let resident=0,awaitingLoad=0,triangles=0,retainedBytes=0;for(const r of records.values())if(r.mesh){retainedBytes+=r.bytes;if(get(r.tile)){resident++;triangles+=r.mesh.triangleCount;}else awaitingLoad++;}
            return {...counters,supported:!!workerFactory,disposed,budgetBytes,maxPending,accountedBytes:bytes,retainedBytes,resident,awaitingLoad,triangles,pending:pending(),workerActive:!!active,queued:queue.length,productionApproved:false};}
        function dispose(){if(disposed)return;disposed=true;for(const r of Array.from(records.values()))remove(r,!r.mesh);}
        return {stage,commit,cancel,residency,failed,get,status,dispose};
    }
    return {create};
});
