'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Worker}=require('node:worker_threads');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js');
const Registry=require('../../web/features/scene/structure_cpu_registry.js'),Loader=require('../../web/features/scene/scene_tile_loading.js');
const {build}=require('../../web/features/scene/structure_cpu_bvh.js'),S=require('../../web/features/scenery/scenery_collision.js');
const {manifest,fixtureDocument}=require('./support/structure_draco_fixture.cjs');
const M=C.Matrix4,identity=M.pack(M.IDENTITY,[]),tile=()=>({computedTransform:identity.slice()});
const source={vertices:3,triangles:1,sourceToEcef:identity,enuToEcef:identity,ecefToEnu:identity,upAxis:'Z',maxEncodingM:0,maxBoundM:0};
const result=()=>({buffer:new ArrayBuffer(32),cpuSource:source});
const fakeMesh=()=>build({positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2])}).buffer;
function controlled(){const workers=[];return {workers,factory(){const w={terminated:false,postMessage(data){this.data=data;},terminate(){this.terminated=true;},finish(data={buffer:fakeMesh(),maxCollisionEncodingM:0}){this.onmessage?.({data});}};workers.push(w);return w;}};}
const wait=async(fn,ms=10000)=>{const end=Date.now()+ms;while(!fn()){if(Date.now()>end)throw Error('CPU test wait timeout');await new Promise(r=>setTimeout(r,5));}};

test('CPU admission is bounded, independent of render readiness, and releases on unload',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,budgetBytes:10000,maxPending:2});
    const a=tile(),b=tile(),c=tile();try{
        const x=r.stage(a,'https://test/a',result()),y=r.stage(b,'https://test/b',result());assert.ok(x&&y);assert.equal(r.stage(c,'https://test/c',result()),null);assert.equal(r.status().budgetDeferred,1);
        assert.equal(w.workers.length,0);r.commit(x);r.commit(y);assert.equal(w.workers.length,1);assert.equal(r.status().queued,1);assert.equal(r.get(a),null);
        r.residency(a,true);assert.equal(r.get(a),null);w.workers[0].finish();assert.ok(r.get(a));assert.equal(w.workers.length,2);assert.equal(r.status().resident,1);
        w.workers[1].finish();assert.equal(r.get(b),null);assert.equal(r.status().awaitingLoad,1);r.residency(b,true);assert.ok(r.get(b));
        a.contentReady=false;assert.equal(r.get(a),null);a.contentReady=true;assert.ok(r.get(a));a.computedTransform[12]=1;assert.equal(r.get(a),null);r.residency(a,false);assert.equal(r.status().resident,1);assert.equal(r.status().retainedBytes,fakeMesh().byteLength);
        r.failed('https://test/b?v=2');assert.equal(r.status().accountedBytes,0);assert.equal(r.get(b),null);assert.ok(w.workers.every(x=>x.terminated));
    }finally{r.dispose();}
});
test('CPU cancellation rejects late work, replacement on the same tile cannot reuse stale geometry',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory});const a=tile(),b=tile();try{
        const x=r.stage(a,'same',result());r.commit(x);const late=w.workers[0].onmessage;
        const y=r.stage(b,'same',result());r.commit(y);r.residency(a,false);assert.ok(w.workers[0].terminated);assert.equal(w.workers.length,2);
        late({data:{buffer:fakeMesh(),maxCollisionEncodingM:0}});assert.equal(r.status().built,0);assert.equal(r.get(a),null);
        r.residency(b,true);w.workers[1].finish();assert.ok(r.get(b));
        const next=r.stage(b,'same',result());assert.ok(next);assert.equal(r.get(b),null);r.cancel(next);assert.equal(r.status().accountedBytes,0);
        const z=r.stage(a,'same',result());r.commit(z);const afterDispose=w.workers[2].onmessage;r.dispose();afterDispose({data:{buffer:fakeMesh(),maxCollisionEncodingM:0}});assert.equal(r.status().accountedBytes,0);assert.equal(r.status().built,1);
    }finally{r.dispose();}
});
test('CPU worker failures, size rejection and native load expiry never publish geometry',async()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,timeoutMs:20,loadTimeoutMs:100,budgetBytes:1000});const a=tile(),b=tile();try{
        const tooBig={...result(),buffer:new ArrayBuffer(1024)};assert.equal(r.stage(a,'a',tooBig),null);assert.equal(r.status().budgetDeferred,1);
        r.commit(r.stage(a,'a',result()));r.residency(a,true);w.workers[0].finish({buffer:fakeMesh(),maxCollisionEncodingM:.03});assert.equal(r.status().failed,1);assert.equal(r.get(a),null);
        r.commit(r.stage(a,'a',result()));await wait(()=>r.status().failed===2);assert.equal(r.status().accountedBytes,0);
        r.commit(r.stage(b,'b',result()));w.workers[2].finish();assert.equal(r.status().awaitingLoad,1);await wait(()=>r.status().accountedBytes===0);assert.equal(r.get(b),null);
        assert.equal(r.status().published,0);
    }finally{r.dispose();}
    const unsupported=Registry.create({workerFactory:null});try{assert.equal(unsupported.stage(a,'a',result()),null);assert.equal(unsupported.status().supported,false);}finally{unsupported.dispose();}
});
// Execute the actual classic browser worker and its importScripts graph in an
// isolated Node worker thread. Real transferable ArrayBuffers, no GPU claims.
function nodeWorker(){
    const entry=path.resolve('web/features/scene/structure_cpu_worker.js');
    const w=new Worker(`const {parentPort,workerData}=require('node:worker_threads'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
        const ctx=vm.createContext({ArrayBuffer,Float32Array,Float64Array,Uint32Array,Int32Array,Uint8Array,DataView,TextDecoder,TextEncoder,performance});ctx.self=ctx;
        ctx.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
        ctx.importScripts=(...names)=>names.forEach(name=>vm.runInContext(fs.readFileSync(path.resolve(path.dirname(workerData),name),'utf8'),ctx));
        vm.runInContext(fs.readFileSync(workerData,'utf8'),ctx);parentPort.on('message',data=>ctx.onmessage({data}));`,{eval:true,workerData:entry});
    const a={postMessage:(data,transfer)=>w.postMessage(data,transfer),terminate:()=>w.terminate()};
    w.on('message',data=>a.onmessage?.({data}));w.on('error',error=>a.onerror?.(error));w.on('messageerror',error=>a.onmessageerror?.(error));return a;
}
test('marked native import builds worker FPC from real corrected render bytes, cache reloads and native events gate access', {timeout:30000}, async()=>{
    const entry=manifest.files.find(x=>x.file==='5-15-5.b3dm'),doc=fixtureDocument(entry),headerUrl=entry.manifest,uri=new URL(entry.uri,headerUrl).href;
    const raw=fs.readFileSync(path.join('test/fixtures/vertical_reference/meshes',entry.file)),buffer=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
    const gb=fs.readFileSync('assets/geo/chgeo2004_ln02.bin'),grid=V.swissHeightGrid(gb.buffer.slice(gb.byteOffset,gb.byteOffset+gb.byteLength));
    const exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true}),fixed=exp.rewrite(doc,M.IDENTITY,headerUrl);assert.equal(fixed.root.extras.fpvStructureMeshCorrection,true);
    const native={_modelUpAxis:C.Axis.Y,_modelForwardAxis:C.Axis.X,show:true,tileLoad:new C.Event(),tileUnload:new C.Event(),tileFailed:new C.Event(),destroy(){}};
    const factory={externalTileset(){},async b3dm(_ts,_tile,_resource,b){assert.notDeepEqual(new Uint8Array(b),new Uint8Array(buffer));return {ready:true};}};
    const runtime={...C,Cesium3DTileContentFactory:factory,Cesium3DTileset:{async fromUrl(){return native;}}};
    const pilot=Registry.create({workerFactory:nodeWorker}),loader=Loader.create(runtime),tile={_header:fixed.root,computedTransform:M.unpack(doc.root.transform),_contentResource:new C.Resource(uri)};
    try{
        const ts=await loader.load(headerUrl,{},null,null,{prepareMesh:exp.prepareMesh,finishMesh:exp.finishMesh,cpuPilot:pilot});
        for(let i=0;i<2;i++){
            await factory.b3dm(ts,tile,tile._contentResource,buffer,0);assert.equal(loader.nativeCpuForTile(ts,tile),null);
            await wait(()=>pilot.status().built===i+1);assert.equal(pilot.status().awaitingLoad,1);assert.equal(loader.nativeCpuForTile(ts,tile),null);
            native.tileLoad.raiseEvent(tile);const got=loader.nativeCpuForTile(ts,tile);assert.ok(got);assert.equal(got.mesh.triangleCount,26668);assert.equal(got.mesh.vertices.length/3,29520);assert.ok(got.maxCollisionEncodingM<.001);
            // Actual mesh views are usable by the same scenery CPU algorithms.
            const p=Array.from(got.mesh.vertices.subarray(0,3));assert.ok(S.sweep(got.mesh,p,p,.01));
            // Live shadow query uses the exact loaded tile and ECEF -> ENU frame.
            const world=M.multiplyByPoint(M.unpack(got.enuToEcef),new C.Cartesian3(...p),new C.Cartesian3());
            tile.contentReady=true;tile.boundingSphere={center:world,radius:100};
            const shadow=Registry.shadowSweep([tile],t=>loader.nativeCpuForTile(ts,t),world,world,.01,{now:()=>0,maxNodes:1e6,maxTriangles:1e6});
            assert.equal(shadow.state,'sampled');assert.equal(shadow.hit,true);assert.equal(shadow.completeCoverage,false);
            tile.contentReady=false;assert.equal(Registry.shadowSweep([tile],t=>loader.nativeCpuForTile(ts,t),world,world,.01,{now:()=>0}).state,'unavailable');tile.contentReady=true;
            native.show=false;assert.equal(loader.nativeCpuForTile(ts,tile),null);native.show=true;
            if(i===0)native.tileUnload.raiseEvent(tile);else native.tileFailed.raiseEvent({url:uri,message:'late native error'});
            assert.equal(loader.nativeCpuForTile(ts,tile),null);assert.equal(pilot.status().accountedBytes,0);
        }
        assert.equal(exp.stats.meshCacheHits,1);assert.equal(exp.stats.meshFailed,0);assert.equal(pilot.status().failed,0);assert.equal(pilot.status().published,2);assert.equal(pilot.status().workerComputeSamples,2);assert.ok(pilot.status().workerComputeTotalMs>0);assert.equal(pilot.status().slowestWorker.vertices,29520);assert.equal(pilot.status().slowestWorker.wallMs,pilot.status().workerMaxMs);assert.ok(pilot.status().slowestWorker.bvhMs>=0);
        ts.destroy();assert.equal(pilot.status().disposed,true);assert.equal(native.tileLoad.numberOfListeners,0);
    }finally{loader.dispose();pilot.dispose();}
});

test('native import failure and optional CPU worker failure are independent',async()=>{
    const w=controlled(),pilot=Registry.create({workerFactory:w.factory}),native={_modelUpAxis:C.Axis.Y,_modelForwardAxis:C.Axis.X,show:true,tileLoad:new C.Event(),tileUnload:new C.Event(),tileFailed:new C.Event(),destroy(){}};
    let rejectNative=false,accepted=0,rejected=0;
    const factory={externalTileset(){},async b3dm(){if(rejectNative)throw Error('native import rejected');return {renderReady:true};}};
    const runtime={...C,Cesium3DTileContentFactory:factory,Cesium3DTileset:{async fromUrl(){return native;}}};
    const loader=Loader.create(runtime),a={...tile(),_header:{extras:{fpvStructureMeshCorrection:true}}},b={...tile(),_header:{extras:{fpvStructureMeshCorrection:true}}},resource=new C.Resource('https://test/fixture.b3dm');
    try{
        const ts=await loader.load(resource.url,{},null,null,{prepareMesh:async()=>result(),finishMesh:(_r,v,e)=>e?rejected++:accepted++,cpuPilot:pilot});
        assert.deepEqual(await factory.b3dm(ts,a,resource,new ArrayBuffer(32)),{renderReady:true});
        w.workers[0].finish({error:'CPU fixture failure'});native.tileLoad.raiseEvent(a);
        assert.equal(accepted,1);assert.equal(rejected,0);assert.equal(pilot.status().failed,1);assert.equal(loader.nativeCpuForTile(ts,a),null);
        rejectNative=true;await assert.rejects(factory.b3dm(ts,b,resource,new ArrayBuffer(32)),/native import rejected/);
        assert.equal(rejected,1);assert.equal(w.workers.length,1);assert.equal(pilot.status().accountedBytes,0);
        ts.destroy();assert.equal(pilot.status().disposed,true);
    }finally{loader.dispose();pilot.dispose();}
});


test('shadow query respects selected tile scope, native readiness, transform and bounded work',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory});
    const frame=M.pack(C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(8.2,46.8,100)),[]);
    const world=(x,y,z)=>M.multiplyByPoint(M.unpack(frame),new C.Cartesian3(x,y,z),new C.Cartesian3());
    const a=tile(),missing=tile(),far=tile();a.contentReady=missing.contentReady=far.contentReady=true;
    a.boundingSphere=missing.boundingSphere={center:world(0,0,0),radius:3};far.boundingSphere={center:world(100,0,0),radius:3};
    const get=t=>r.get(t),from=world(.2,.2,1),to=world(.2,.2,-1),opts={now:()=>0};
    try{
        const staged=r.stage(a,'native',{...result(),cpuSource:{...source,enuToEcef:frame}});r.commit(staged);w.workers[0].finish();
        assert.equal(Registry.shadowSweep([a],get,from,to,.1,opts).state,'unavailable');
        r.residency(a,true);
        const hit=Registry.shadowSweep([a,a,far],get,from,to,.1,opts);assert.equal(hit.state,'sampled');assert.equal(hit.tested,1);assert.equal(hit.hit,true);assert.ok(Math.abs(hit.fraction-.45)<.001);assert.equal(hit.completeCoverage,false);
        const partial=Registry.shadowSweep([a,missing],get,from,to,.1,opts);assert.equal(partial.state,'partial');assert.equal(partial.missing,1);assert.equal(partial.hit,true);
        const miss=Registry.shadowSweep([a],get,world(-1,-1,1),world(-1,-1,-1),.1,opts);assert.equal(miss.state,'sampled');assert.equal(miss.hit,false);assert.equal(miss.completeCoverage,false);
        const limited=Registry.shadowSweep([a],get,from,to,.1,{...opts,maxNodes:0});assert.equal(limited.state,'budget');assert.equal(limited.hit,null);assert.equal(limited.tested,0);
        assert.equal(Registry.shadowSweep([a,missing],get,from,to,.1,{...opts,maxTiles:1}).state,'budget');
        a.computedTransform[12]=1;assert.equal(Registry.shadowSweep([a],get,from,to,.1,opts).hit,null);a.computedTransform[12]=0;
        r.residency(a,false);assert.equal(Registry.shadowSweep([a],get,from,to,.1,opts).hit,null);
    }finally{r.dispose();}
});


test('budget-stopped native sweep keeps confirmed partial contact but does not publish a nearest-hit claim',()=>{
    const mesh=S.parse(build({positions:new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1,1,0,1,0,1,1]),indices:new Uint32Array([0,1,2,3,4,5])}).buffer);
    const tile={contentReady:true,boundingSphere:{center:{x:0,y:0,z:0},radius:3}},get=()=>({mesh,enuToEcef:identity});
    const from={x:.2,y:.2,z:2},to={x:.2,y:.2,z:-1},opts={now:()=>0};
    const partial=Registry.shadowSweep([tile],get,from,to,.1,{...opts,maxTriangles:1});
    const complete=Registry.shadowSweep([tile],get,from,to,.1,opts);
    assert.equal(partial.state,'budget');assert.equal(partial.hit,true);assert.equal(partial.triangles,1);assert.equal(partial.tested,0);assert.equal(partial.completeCoverage,false);
    assert.equal(complete.state,'sampled');assert.equal(complete.hit,true);assert.ok(complete.fraction<partial.fraction);
    assert.throws(()=>S.sweep(mesh,[.2,.2,2],[.2,.2,-1],.1,'double',null,{now:()=>0,deadline:2,nodes:1,triangles:1}),/requires work diagnostics/);
});
