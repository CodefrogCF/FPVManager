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
    // Browser Worker/fetch shims use only the pinned local decoder and WASM.
    // Execute the actual nested worker message protocol, not a decoded fixture.
    const childBootstrap=`const {parentPort,workerData}=require('node:worker_threads'),path=require('node:path'),{pathToFileURL}=require('node:url');
        global.self=global;global.require=require;global.__dirname=path.dirname(workerData);
        global.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
        import(pathToFileURL(workerData).href).then(()=>parentPort.on('message',data=>self.onmessage({data})));`;
    const w=new Worker(`const {Worker,parentPort,workerData}=require('node:worker_threads'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{fileURLToPath,pathToFileURL}=require('node:url');
        const entry=workerData.entry,cesium=path.resolve(path.dirname(entry),'../../cesium');
        class BrowserWorker{
            constructor(url,options){const file=fileURLToPath(url);if(file!==path.join(cesium,'Workers/decodeDraco.js')||options.type!=='module')throw Error('unexpected decoder');
                this.worker=new Worker(workerData.childBootstrap,{eval:true,workerData:file});this.worker.on('message',data=>this.onmessage?.({data}));this.worker.on('error',error=>this.onerror?.(error));this.worker.on('messageerror',error=>this.onmessageerror?.(error));}
            postMessage(data,transfer){this.worker.postMessage(data,transfer);} terminate(){this.worker.terminate();}
        }
        const fetch=async url=>{const file=fileURLToPath(url);if(file!==path.join(cesium,'ThirdParty/draco_decoder.wasm'))throw Error('unexpected WASM');const b=fs.readFileSync(file);return {ok:true,arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)};};
        const ctx=vm.createContext({ArrayBuffer,Float32Array,Float64Array,Uint32Array,Int32Array,Uint8Array,DataView,TextDecoder,TextEncoder,performance,URL,Worker:BrowserWorker,fetch,location:{href:pathToFileURL(entry).href}});ctx.self=ctx;
        ctx.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
        ctx.importScripts=(...names)=>names.forEach(name=>vm.runInContext(fs.readFileSync(path.resolve(path.dirname(entry),name),'utf8'),ctx));
        vm.runInContext(fs.readFileSync(entry,'utf8'),ctx);parentPort.on('message',data=>ctx.onmessage({data}));`,{eval:true,workerData:{entry,childBootstrap}});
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
            // Positive-only runtime mode on an actual captured provider mesh,
            // not just a synthetic flat plane. Use a nondegenerate face normal.
            const verts=got.mesh.vertices,ids=got.mesh.indices;let face;
            for(let j=0;j<ids.length;j+=3){const [a,b,c]=Array.from(ids.subarray(j,j+3),i=>new C.Cartesian3(...verts.subarray(3*i,3*i+3)));
                const n=C.Cartesian3.cross(C.Cartesian3.subtract(b,a,new C.Cartesian3()),C.Cartesian3.subtract(c,a,new C.Cartesian3()),new C.Cartesian3());
                if(C.Cartesian3.magnitude(n)>.01){face={center:C.Cartesian3.multiplyByScalar(C.Cartesian3.add(C.Cartesian3.add(a,b,new C.Cartesian3()),c,new C.Cartesian3()),1/3,new C.Cartesian3()),normal:C.Cartesian3.normalize(n,n)};break;}}
            assert.ok(face);const matrix=M.unpack(got.enuToEcef),end=sign=>M.multiplyByPoint(matrix,C.Cartesian3.add(face.center,C.Cartesian3.multiplyByScalar(face.normal,sign*.5,new C.Cartesian3()),new C.Cartesian3()),new C.Cartesian3());
            // Use the fixture bounding sphere centered at the test face (not a
            // claim about the provider tile's live selection or visibility).
            tile.boundingSphere={center:end(0),radius:100};
            const positive=Registry.shadowSweep([tile],t=>loader.nativeCpuForTile(ts,t),end(1),end(-1),.05,{now:()=>0,maxNodes:1e6,maxTriangles:1e6,positiveOnly:true});
            assert.equal(positive.hit,true);assert.equal(positive.fraction,null);assert.ok(positive.triangles>0);
            tile.contentReady=false;assert.equal(Registry.shadowSweep([tile],t=>loader.nativeCpuForTile(ts,t),world,world,.01,{now:()=>0}).state,'unavailable');tile.contentReady=true;
            native.show=false;assert.equal(loader.nativeCpuForTile(ts,tile),null);native.show=true;
            if(i===0)native.tileUnload.raiseEvent(tile);else native.tileFailed.raiseEvent({url:uri,message:'late native error'});
            assert.equal(loader.nativeCpuForTile(ts,tile),null);assert.equal(pilot.status().accountedBytes,0);
        }
        assert.equal(exp.stats.meshCacheHits,1);assert.equal(exp.stats.meshFailed,0);assert.equal(pilot.status().failed,0);assert.equal(pilot.status().published,2);assert.equal(pilot.status().workerComputeSamples,2);assert.ok(pilot.status().workerComputeTotalMs>0);assert.ok(pilot.status().workerBvhTotalMs>0);assert.ok(Math.abs(pilot.status().workerComputeTotalMs-pilot.status().workerExtractTotalMs-pilot.status().workerBvhTotalMs-pilot.status().workerValidateTotalMs)<.01);assert.equal(pilot.status().slowestWorker.vertices,29520);assert.equal(pilot.status().slowestWorker.wallMs,pilot.status().workerMaxMs);assert.ok(pilot.status().slowestWorker.bvhMs>=0);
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

// A real provider mesh with an explicitly synthetic constant grid exercises
// the other transform path; this is not independent geographic qualification.
test('header-only native geometry uses the corrected matrix and real Draco positions, without rewarping bytes', {timeout:30000}, async()=>{
    const entry=manifest.files.find(x=>x.file==='5-15-5.b3dm'),doc=fixtureDocument(entry),uri=new URL(entry.uri,entry.manifest).href;
    const raw=fs.readFileSync(path.join('test/fixtures/vertical_reference/meshes',entry.file)),buffer=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
    const exp=V.createStructuresExperiment(C,{reference:'ln02',covers:()=>true,offset:()=>50,meshSlopeBound:.0001},{nationwide:true,meshCorrection:true});
    const fixed=exp.rewrite(doc,M.IDENTITY,entry.manifest),tile={computedTransform:M.unpack(fixed.root.transform),contentReady:true};
    assert.equal(exp.stats.corrected,1);assert.equal(exp.stats.affineCorrected,1);assert.equal(exp.stats.meshCandidates,0);
    const result=exp.prepareHeaderCpu(tile,{url:uri},buffer,0,{upAxis:'Y'});assert.ok(result?.cpuSource.headerCorrected);assert.equal(result.buffer,buffer);assert.ok(result.cpuSource.maxBoundM<.1);
    assert.equal(exp.prepareHeaderCpu({...tile,computedTransform:M.unpack(doc.root.transform)},{url:uri},buffer,0,{upAxis:'Y'}),null);
    assert.equal(exp.prepareHeaderCpu(tile,{url:'https://example.com/fixture.b3dm'},buffer,0,{upAxis:'Y'}),null);
    const {extractHeader}=require('../../web/features/scene/structure_cpu_extract.js'),decoder=require('../../tool/data/structure_draco_node.cjs').createDecoder();
    try{
        assert.equal(await decoder.ready,true);let first,decoded=0;
        const geometry=await extractHeader(buffer,result.cpuSource,async p=>{const out=await decoder.decode(p);if(!first)first=out.attributeData.POSITION.array.slice(0,3);decoded++;return out;});
        assert.equal(decoded,2);assert.equal(geometry.positions.length/3,21720);assert.equal(geometry.indices.length/3,11068);
        assert.ok(geometry.maxCollisionEncodingM+result.cpuSource.maxBoundM<=.1);
        const glb=28+[12,16,20,24].reduce((sum,i)=>sum+raw.readUInt32LE(i),0),gltf=JSON.parse(raw.toString('utf8',glb+20,glb+20+raw.readUInt32LE(glb+12))),ft=JSON.parse(raw.toString('utf8',28,28+raw.readUInt32LE(12))),node=gltf.nodes[0];
        const nodeMatrix=M.fromTranslationQuaternionRotationScale(new C.Cartesian3(...node.translation),new C.Quaternion(...node.rotation),new C.Cartesian3(1,1,1));
        let point=M.multiplyByPoint(nodeMatrix,new C.Cartesian3(...first),new C.Cartesian3());
        point=M.multiplyByPoint(C.Axis.Y_UP_TO_Z_UP,point,point);C.Cartesian3.add(point,new C.Cartesian3(...ft.RTC_CENTER),point);M.multiplyByPoint(tile.computedTransform,point,point);
        const actual=M.multiplyByPoint(M.unpack(result.cpuSource.enuToEcef),new C.Cartesian3(...geometry.positions.slice(0,3)),new C.Cartesian3());
        assert.ok(C.Cartesian3.distance(actual,point)<=geometry.maxCollisionEncodingM+1e-6);
        const mesh=S.parse(build(geometry).buffer),world=actual;
        // Actual classic CPU worker and nested pinned Draco worker, with
        // transferable buffers; compare the output to the independent call.
        const pilot=Registry.create({workerFactory:nodeWorker});
        try{
            const staged=pilot.stage(tile,uri,result);assert.ok(staged);pilot.commit(staged);pilot.residency(tile,true);
            await wait(()=>pilot.status().headerPublished===1||pilot.status().headerFailed>0);
            assert.equal(pilot.status().headerFailed,0,pilot.status().lastError);const resident=pilot.get(tile);assert.ok(resident?.headerCorrected);
            assert.deepEqual(resident.mesh.vertices,mesh.vertices);assert.deepEqual(resident.mesh.indices,mesh.indices);assert.equal(pilot.status().headerDecodeSamples,1);assert.ok(pilot.status().headerDecodeTotalMs>0);
            pilot.residency(tile,false);assert.equal(pilot.status().accountedBytes,0);
        }finally{pilot.dispose();}
        const sweep=Registry.shadowSweep([{contentReady:true,boundingSphere:{center:world,radius:100}}],()=>({mesh,enuToEcef:result.cpuSource.enuToEcef,headerCorrected:true}),world,world,.05,{now:()=>0,maxNodes:1e6,maxTriangles:1e6});
        assert.equal(sweep.state,'sampled');assert.equal(sweep.hit,true);assert.equal(sweep.headerHit,true);assert.equal(sweep.headerTested,1);assert.ok(sweep.headerTriangles>0);
        await assert.rejects(extractHeader(buffer,result.cpuSource,async p=>{const out=await decoder.decode(p);out.attributeData.POSITION.array=new Float32Array(3);return out;}),/Draco result/);
        const ambiguous=structuredClone(doc);ambiguous.root.transform[12]+=1;
        exp.rewrite(ambiguous,M.IDENTITY,entry.manifest);
        assert.equal(exp.prepareHeaderCpu(tile,{url:uri},buffer,0,{upAxis:'Y'}),null);
    }finally{decoder.destroy();}
});

test('optional header capture reserves a vertex slot, preserves native bytes and cancels on native failure',async()=>{
    const w=controlled(),pilot=Registry.create({workerFactory:w.factory}),native={_modelUpAxis:C.Axis.Y,_modelForwardAxis:C.Axis.X,show:true,tileLoad:new C.Event(),tileUnload:new C.Event(),tileFailed:new C.Event(),destroy(){}};
    const input=new ArrayBuffer(48),resource=new C.Resource('https://test/header.b3dm');let shouldFail=false;
    const factory={externalTileset(){},async b3dm(_ts,_tile,_resource,bytes,offset){assert.equal(bytes,input);assert.equal(offset,16);if(shouldFail)throw Error('native failed');return {ready:true};}};
    const runtime={...C,Cesium3DTileContentFactory:factory,Cesium3DTileset:{async fromUrl(){return native;}}},loader=Loader.create(runtime),a=tile(),b=tile();
    try{
        const ts=await loader.load(resource.url,{},null,null,{prepareHeaderCpu:(_tile,_r,buffer,offset)=>({buffer,offset,cpuSource:{...source,headerCorrected:true,vertices:undefined,triangles:undefined}}),cpuPilot:pilot});
        assert.deepEqual(await factory.b3dm(ts,a,resource,input,16),{ready:true});assert.equal(w.workers[0].data.buffer.byteLength,32);
        assert.equal(pilot.status().headerStaged,1);assert.equal(pilot.stage(b,'b',{buffer:input,cpuSource:{...source,headerCorrected:true}}),null);assert.equal(pilot.status().headerDeferred,1);
        assert.ok(pilot.stage(b,'vertex',result())); // vertex admission still available
        native.tileLoad.raiseEvent(a);w.workers[0].finish();assert.equal(pilot.status().headerPublished,1);assert.equal(pilot.status().headerResident,1);assert.equal(loader.nativeCpuForTile(ts,a).headerCorrected,true);
        native.tileUnload.raiseEvent(a);assert.equal(pilot.status().headerResident,0);
        shouldFail=true;await assert.rejects(factory.b3dm(ts,a,resource,input,16),/native failed/);assert.equal(pilot.status().headerCancelled,1);assert.equal(pilot.status().headerFailed,0);
        ts.destroy();assert.equal(pilot.status().accountedBytes,0);
    }finally{loader.dispose();pilot.dispose();}
});

test('building queue prioritizes nearby content, reuses only a successful worker and rejects replaced native identity',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,building:true,priority:t=>t.distance,maxPending:2,budgetBytes:24*1048576});
    const a={...tile(),distance:30,content:{}},far={...tile(),distance:500},near={...tile(),distance:1,content:{}};
    const header=()=>({buffer:new ArrayBuffer(32),cpuSource:{...source,headerCorrected:true,building:true}});
    try{
        r.commit(r.stage(a,'a',header()));r.commit(r.stage(far,'far',header()));r.commit(r.stage(near,'near',header()));
        assert.equal(r.status().evictedForNear,1);assert.equal(r.status().queued,1);assert.equal(w.workers.length,1);
        r.residency(a,true);w.workers[0].finish();assert.ok(r.get(a));assert.equal(w.workers.length,1);assert.equal(r.status().workerReuses,1);
        r.residency(near,true);w.workers[0].finish();assert.ok(r.get(near));assert.deepEqual(r.residentTiles(),[a,near]);assert.equal(r.get(far),null);
        near.content={};assert.equal(r.get(near),null);assert.equal(w.workers[0].terminated,false);
        const next={...tile(),distance:0};r.commit(r.stage(next,'next',header()));w.workers[0].finish({error:'invalid mesh'});assert.equal(w.workers[0].terminated,true);
        r.commit(r.stage(next,'next',header()));assert.equal(w.workers.length,2);
    }finally{r.dispose();}
});

// Synthetic static native geometry, not a geographical provider qualification.
// A thin roof and facade leave the other side open. Exercise both factory
// formats and the actual worker, not a GPU ray or a generated bounding box.
function buildingGlb(){
    const p=new Float32Array([-2,-2,0,2,-2,0,2,2,0,-2,2,0,-2,-2,-3,-2,2,-3]),i=new Uint16Array([0,1,2,0,2,3,0,3,5,0,5,4]);
    const json={asset:{version:'2.0'},scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],buffers:[{byteLength:p.byteLength+i.byteLength}],bufferViews:[{buffer:0,byteOffset:0,byteLength:p.byteLength},{buffer:0,byteOffset:p.byteLength,byteLength:i.byteLength}],accessors:[{bufferView:0,componentType:5126,count:6,type:'VEC3'},{bufferView:1,componentType:5123,count:12,type:'SCALAR'}]};
    const j=Buffer.from(JSON.stringify(json)),jn=Math.ceil(j.length/4)*4,bn=p.byteLength+i.byteLength,b=Buffer.alloc(28+jn+bn);
    b.writeUInt32LE(0x46546c67,0);b.writeUInt32LE(2,4);b.writeUInt32LE(b.length,8);b.writeUInt32LE(jn,12);b.writeUInt32LE(0x4e4f534a,16);b.fill(32,20,20+jn);j.copy(b,20);
    b.writeUInt32LE(bn,20+jn);b.writeUInt32LE(0x004e4942,24+jn);Buffer.from(p.buffer).copy(b,28+jn);Buffer.from(i.buffer).copy(b,28+jn+p.byteLength);
    return b;
}
function wrapB3dm(glb){const ft=Buffer.from('{"BATCH_LENGTH":0}  '),b=Buffer.alloc(28+ft.length+glb.length);b.write('b3dm');b.writeUInt32LE(1,4);b.writeUInt32LE(b.length,8);b.writeUInt32LE(ft.length,12);ft.copy(b,28);glb.copy(b,28+ft.length);return b;}
test('corrected building GLB and b3dm capture use actual worker, unchanged bytes, two-sided wall/roof sweeps and open spaces', {timeout:30000}, async()=>{
    const lon=8.18,lat=47.387,base='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/sb2_0/tileset.json',r=[lon-.0001,lat-.0001,lon+.0001,lat+.0001].map(C.Math.toRadians).concat(390,410);
    const frame=C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(lon,lat,400));
    const e=V.createBuildingExperiment(C,{reference:'ln02',covers:()=>true,offset:()=>50},{nationwide:true,buildingCpu:true});
    const pilot=Registry.create({workerFactory:nodeWorker,building:true});
    const native={_modelUpAxis:C.Axis.Z,_modelForwardAxis:C.Axis.X,show:true,tileLoad:new C.Event(),tileUnload:new C.Event(),tileFailed:new C.Event(),destroy(){}};
    let lastInput;const original=(_ts,_tile,_resource,b,offset)=>{lastInput={b,offset};return {ready:true};};
    const factory={externalTileset(){},b3dm:original,glb:original};
    const runtime={...C,Cesium3DTileContentFactory:factory,Cesium3DTileset:{async fromUrl(){return native;}}},loader=Loader.create(runtime);
    try{
        const ts=await loader.load(base,{},null,null,{prepareHeaderCpu:e.prepareHeaderCpu,cpuPilot:pilot});
        for(const [n,format] of ['glb','b3dm'].entries()){
            const name='test.'+format,uri=new URL(name,base).href,doc={asset:{version:'1.0',gltfUpAxis:'Z'},root:{transform:M.pack(frame,[]),boundingVolume:{region:r},geometricError:0,content:{uri:name}}};
            const fixed=e.rewrite(doc,M.IDENTITY,base),world=M.unpack(fixed.root.transform),at=(x,y,z)=>M.multiplyByPoint(world,new C.Cartesian3(x,y,z),new C.Cartesian3());
            const tile={_header:fixed.root,computedTransform:world,contentReady:true,content:{},children:[],boundingSphere:{center:at(0,0,0),radius:10}},bytes=format==='glb'?buildingGlb():wrapB3dm(buildingGlb());
            const b=new Uint8Array(bytes.length+12);b.set(bytes,12);const before=b.slice();
            factory[format](ts,tile,new C.Resource(uri),b.buffer,12);assert.equal(lastInput.b,b.buffer);assert.equal(lastInput.offset,12);assert.deepEqual(b,before);
            assert.equal(loader.nativeCpuForTile(ts,tile),null);native.tileLoad.raiseEvent(tile);
            await wait(()=>pilot.status().published===n+1||pilot.status().failed>0);assert.equal(pilot.status().failed,0,pilot.status().lastError);
            const entry=loader.nativeCpuForTile(ts,tile);assert.ok(entry);assert.equal(entry.mesh.triangleCount,4);assert.ok(loader.nativeCpuResidentTiles(ts).includes(tile));
            const sweep=(a,b)=>Registry.shadowSweep([tile],t=>loader.nativeCpuForTile(ts,t),at(...a),at(...b),.25,{now:()=>0,maxNodes:1024,maxTriangles:256,allowInitialEscape:true});
            for(const sign of [-1,1]){
                assert.equal(sweep([0,0,sign*2],[0,0,-sign*2]).hit,true,'roof from both sides');
                assert.equal(sweep([-2+sign*2,0,-1],[-2-sign*2,0,-1]).hit,true,'wall from both sides');
            }
            assert.equal(sweep([3,0,2],[3,0,-2]).hit,false,'open space beside roof');
            assert.equal(sweep([0,0,.1],[0,0,.2]).hit,false,'initial overlap can move away');
            assert.equal(sweep([0,0,.1],[0,0,-.2]).hit,true,'initial overlap cannot cross');
            for(let step=0;step<1200;step++)assert.equal(sweep([0,0,.26],[0,0,.24]).hit,true,'sustained inward sweep');
            native.tileUnload.raiseEvent(tile);assert.equal(loader.nativeCpuForTile(ts,tile),null);
        }
        assert.equal(pilot.status().workerReuses,1);
    }finally{loader.dispose();}
});

test('positive-only native sweeps cannot tunnel through thin walls and decks across speed, direction and fixed-step phase',()=>{
    const center=C.Cartesian3.fromDegrees(8.2,47.3,450),frame=C.Transforms.eastNorthUpToFixedFrame(center),at=(x,y,z)=>M.multiplyByPoint(frame,new C.Cartesian3(x,y,z),new C.Cartesian3());
    const make=(pos,idx)=>({mesh:S.parse(build({positions:new Float32Array(pos),indices:new Uint32Array(idx)}).buffer),enuToEcef:M.pack(frame,[]),headerCorrected:true});
    const wall=make([0,-4,-4,0,4,-4,0,4,4,0,-4,4],[0,1,2,0,2,3]);
    const deck=make([-4,-1,0,4,-1,0,4,1,0,-4,1,0],[0,1,2,0,2,3]);
    const tile={contentReady:true,boundingSphere:{center,radius:10}};
    const query=(entry,p,q)=>Registry.shadowSweep([tile],()=>entry,at(...p),at(...q),.25,{now:()=>0,allowInitialEscape:true,positiveOnly:true});
    for(const hz of [60,120,240])for(const speed of [20,50,100,150])for(const sign of [-1,1])for(const phase of [.05,.37,.83]){
        const len=speed/hz;let x=-sign*(.26+phase*len),blocked=false;
        for(let i=0;i<4;i++){const y=x+sign*len;const a=query(wall,[x,0,0],[y,0,0]),b=query(deck,[0,0,x],[0,0,y]);assert.equal(a.hit,b.hit);if(a.hit){assert.equal(a.fraction,null);blocked=true;break;}x=y;}
        assert.ok(blocked,`miss at ${speed} m/s ${hz} Hz ${sign} ${phase}`);
        assert.ok(sign*x<=-.25+1e-6,'never commit a penetrating step');
    }
    assert.equal(query(deck,[0,2,-5],[0,2,5]).hit,false,'narrow deck clearance outside its triangles');
    assert.equal(query(deck,[0,0,.1],[0,0,.3]).hit,false,'escape initial overlap');
    assert.equal(query(deck,[0,0,.1],[0,0,-.3]).hit,true,'do not penetrate from initial overlap');
    const r=Registry.shadowSweep([tile],()=>deck,at(0,0,5),at(0,0,-5),.25,{now:()=>0,allowInitialEscape:true});
    assert.ok(r.fraction>0&&r.fraction<1,'shadow still computes actual first hit fraction');
});

test('structure worker reuse preserves conservative header admission and native residency',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,budgetBytes:10000,maxPending:2,reuseWorker:true});
    try{for(let i=0;i<2;i++){const t=tile(),job=r.stage(t,`https://test/${i}`,result());assert.ok(job);r.commit(job);r.residency(t,true);w.workers[0].finish();assert.ok(r.get(t));r.residency(t,false);assert.equal(r.get(t),null);}
        assert.equal(w.workers.length,1);assert.equal(r.status().workerReuses,1);assert.equal(w.workers[0].data.reuseDecoder,true);
    }finally{r.dispose();}assert.equal(w.workers[0].terminated,true);
});

test('bounded deferred admission retries exact still-resident source and rejects replaced or unloaded source',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,budgetBytes:10000,maxPending:1,deferredBudgetBytes:64});
    const a=tile(),b=tile(),c=tile();try{
        a.contentReady=b.contentReady=c.contentReady=true;a.content={};b.content={};c.content={};
        r.commit(r.stage(a,'https://test/a',result()));r.residency(a,true);
        const deferred=r.stage(b,'https://test/b',result());assert.equal(deferred.deferred,true);r.commit(deferred);r.residency(b,true);
        const removed=r.stage(c,'https://test/c',result());r.commit(removed);r.residency(c,true);r.residency(c,false);
        assert.equal(r.status().deferredBytes,32);w.workers[0].finish();r.pump(performance.now()+1000);assert.equal(r.status().deferredReadmitted,1);assert.equal(r.status().deferredBytes,0);
        w.workers[1].finish();assert.ok(r.get(b));assert.equal(r.get(c),null);
        r.residency(b,false);r.residency(a,false);assert.equal(r.status().accountedBytes,0);
    }finally{r.dispose();}
});

test('native target selection and RF shadow share real BVH, stable under tile order, no implied coverage',()=>{
    const mesh=S.parse(build({positions:new Float32Array([0,-3,0,0,3,0,0,0,6]),indices:new Uint32Array([0,1,2])}).buffer);
    const a={_contentResource:{url:'https://test/a.b3dm'},boundingSphere:{center:{x:0,y:0,z:2},radius:6}},b={_contentResource:{url:'https://test/b.b3dm'},boundingSphere:{center:{x:1000,y:0,z:2},radius:6}};
    const get=t=>t===a?{mesh,enuToEcef:identity}:null,p={x:-20,y:0,z:2},q={x:20,y:0,z:2};
    const targets=Registry.targetCandidates([a,b],get,p);assert.equal(targets.length,1);assert.deepEqual(targets,Registry.targetCandidates([b,a],get,p));
    assert.equal(Registry.targetContact([a],get,p,q,targets[0]),true);assert.equal(Registry.targetContact([a],get,p,q,{...targets[0],signature:'stale'}),false);
    const hit=Registry.rfShadow([a,b],get,p,q,{now:()=>0});assert.equal(hit.crossing,true);assert.equal(hit.complete,false);assert.ok(hit.triangles>0);
    const clear=Registry.rfShadow([a],get,{...p,z:20},{...q,z:20},{now:()=>0});assert.equal(clear.crossing,false);assert.equal(clear.complete,false);
    assert.equal(Registry.rfShadow([a],()=>null,p,q,{now:()=>0}).missing,1);
});

test('priority eviction parks a validated resident mesh and restores it without worker or stale transforms',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,budgetBytes:200,maxPending:2,building:true,deferredBudgetBytes:128,priority:t=>t.distance});
    const far={...tile(),contentReady:true,content:{},distance:100},near={...tile(),contentReady:true,content:{},distance:1};
    try{
        r.commit(r.stage(far,'https://test/far',result()));r.residency(far,true);w.workers[0].finish();assert.ok(r.get(far));
        r.commit(r.stage(near,'https://test/near',result()));r.residency(near,true);assert.equal(r.get(far),null);assert.equal(r.status().deferredParked,1);
        assert.ok(r.status().deferredBytes<=128);w.workers[0].finish();assert.ok(r.get(near));
        r.residency(near,false);r.pump(performance.now()+1000);assert.ok(r.get(far));assert.equal(r.status().deferredRestored,1);assert.equal(r.status().started,2);
        far.distance=100;r.commit(r.stage(near,'https://test/near',result()));r.residency(near,true);w.workers[0].finish();r.residency(near,false);
        far.computedTransform[12]=1;r.pump(performance.now()+2000);assert.equal(r.get(far),null);assert.equal(r.status().deferredBytes,0);
    }finally{r.dispose();}
});

test('native target diversity and actual positive sweep identity distinguish wall from horizontal faces',()=>{
    const mesh=S.parse(build({positions:new Float32Array([0,-3,0,0,3,0,0,0,6, 0,17,0,0,23,0,0,20,6, -3,-3,8,3,-3,8,0,3,8]),indices:new Uint32Array([0,1,2,3,4,5,6,7,8])}).buffer);
    const t={contentReady:true,_contentResource:{url:'https://test/target.b3dm'},boundingSphere:{center:{x:0,y:8,z:4},radius:30}};
    const get=()=>({mesh,enuToEcef:identity}),p={x:-12,y:0,z:2},a={x:-2,y:0,z:2},b={x:2,y:0,z:2};
    const walls=Registry.targetCandidates([t],get,p);assert.equal(walls.length,2);assert.notEqual(walls[0].triangle,walls[1].triangle);
    const decks=Registry.targetCandidates([t],get,p,{orientation:'horizontal'});assert.equal(decks.length,1);
    const hit=Registry.shadowSweep([t],get,a,b,.25,{positiveOnly:true,now:()=>0});assert.equal(hit.hit,true);
    assert.equal(hit.contact.key,walls[0].key);assert.equal(hit.contact.triangle,walls[0].triangle);assert.equal(hit.contact.signature,walls[0].signature);assert.deepEqual(hit.contact.world,walls[0].world);
    assert.notEqual(hit.contact.triangle,decks[0].triangle);
});

test('protected corridor admission grows within cap and resists unprotected eviction',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,building:true,prioritized:true,budgetBytes:160,maximumBudgetBytes:320,deferredBudgetBytes:32,maximumDeferredBudgetBytes:64,maxPending:2,priority:t=>t.distance,protectedTile:t=>t.protected===true});
    const a={...tile(),protected:true,distance:100,contentReady:true},b={...tile(),protected:true,distance:90,contentReady:true},c={...tile(),distance:0,contentReady:true};
    try{
        for(const [t,key] of [[a,'a'],[b,'b']]){const x=r.stage(t,key,result());assert.ok(x&&!x.deferred);r.commit(x);r.residency(t,true);w.workers.at(-1).finish();assert.ok(r.get(t));}
        assert.ok(r.status().budgetGrowths>0);assert.ok(r.status().budgetBytes<=320);
        r.stage(c,'c',result());assert.ok(r.get(a)&&r.get(b));
        r.configureBudget({initial:160,maximum:160,deferredInitial:32,deferredMaximum:32});
        assert.ok(r.status().accountedBytes<=160);assert.ok(r.status().deferredBytes<=32);
    }finally{r.dispose();}
});

test('resident spatial grid includes overlapping boundaries, large and unknown spheres and removes stale members',()=>{
    const grid=Registry.createSpatialIndex();
    const near={boundingSphere:{center:{x:127,y:0,z:0},radius:8}},far={boundingSphere:{center:{x:1000,y:0,z:0},radius:3}},large={boundingSphere:{center:{x:500,y:0,z:0},radius:600}},unknown={};
    for(const t of [near,far,large,unknown])grid.add(t);
    const found=grid.near({x:130,y:0,z:0},5);
    assert.ok(found.includes(near));assert.ok(found.includes(large));assert.ok(found.includes(unknown));assert.ok(!found.includes(far));
    grid.remove(near);assert.ok(!grid.near({x:130,y:0,z:0},5).includes(near));assert.equal(grid.status().spatialIndexed,3);
});

test('exact reload reuse requires identical bytes, source and fresh commit/load; changed bytes rebuild',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,prioritized:true,building:true,budgetBytes:10000,deferredBudgetBytes:10000,protectedTile:()=>true});const a=tile();
    try{
        r.commit(r.stage(a,'https://test/a',result()));r.residency(a,true);w.workers[0].finish();assert.ok(r.get(a));
        r.residency(a,false);assert.equal(r.get(a),null);assert.equal(r.status().exactReloadRetained,1);
        const same=r.stage(a,'https://test/a',result());assert.ok(same);assert.equal(r.status().exactReloadReuses,1);assert.equal(r.get(a),null);
        r.residency(a,true);assert.equal(r.get(a),null);r.commit(same);assert.ok(r.get(a));assert.equal(r.status().built,1);
        r.residency(a,false);const changed=result();new Uint8Array(changed.buffer)[0]=1;r.commit(r.stage(a,'https://test/a',changed));r.residency(a,true);assert.equal(r.get(a),null);assert.equal(r.status().exactReloadRejected,1);w.workers.at(-1).finish();assert.ok(r.get(a));assert.equal(r.status().built,2);
    }finally{r.dispose();}
});

test('hierarchical index admits large infrastructure without unconditional overflow',()=>{
    const grid=Registry.createSpatialIndex(),large={boundingSphere:{center:{x:0,y:0,z:0},radius:600}},remote={boundingSphere:{center:{x:5000,y:0,z:0},radius:600}};
    grid.add(large);grid.add(remote);assert.equal(grid.status().spatialOverflow,0);
    assert.deepEqual(grid.near({x:0,y:0,z:0},2),[large]);
    const mesh={bounds:[-1,-1,-1,1,1,1]},m=[...identity];m[12]=5000;
    grid.add(large,mesh,m);assert.equal(grid.near({x:0,y:0,z:0},2).length,0);
    assert.ok(grid.near({x:5000,y:0,z:0},2).includes(large));
});
test('adjacent coplanar surface needs shared edge and near-identical planes',()=>{
    const a=JSON.stringify([[0,0,0],[1000,0,0],[0,1000,0]]);
    assert.equal(Registry.adjacentSurfaceSignatures(a,JSON.stringify([[1000,0,0],[0,1000,0],[1000,1000,0]])),true);
    assert.equal(Registry.adjacentSurfaceSignatures(a,JSON.stringify([[1000,0,0],[0,1000,0],[1000,1000,30]])),false);
    assert.equal(Registry.adjacentSurfaceSignatures(a,JSON.stringify([[0,0,1],[1000,0,1],[0,1000,1]])),false);
});
test('bounded GLB declaration preflight counts vertices and indexed triangles without decoding',()=>{
    const json=Buffer.from(JSON.stringify({accessors:[{count:450001},{count:1500000}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}]}));
    const length=Math.ceil(json.length/4)*4,b=new ArrayBuffer(20+length),v=new DataView(b);v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,b.byteLength,true);v.setUint32(12,length,true);v.setUint32(16,0x4e4f534a,true);const bytes=new Uint8Array(b,20);bytes.fill(32);bytes.set(json);
    assert.deepEqual(Registry.declaredGeometry(b),{vertices:450001,triangles:500000});
    v.setUint32(12,300000,true);assert.equal(Registry.declaredGeometry(b),null);
});

test('first resident surface selects upper layer regardless of tile order and rejects incomplete traversal',()=>{
    const entry=z=>({mesh:S.parse(build({positions:new Float32Array([0,0,z,2,0,z,0,2,z]),indices:new Uint32Array([0,1,2])}).buffer),enuToEcef:identity});
    const tileAt=(name,z)=>({contentReady:true,_contentResource:{url:`https://test/${name}.b3dm`},boundingSphere:{center:{x:1,y:1,z},radius:3}});
    const lower=tileAt('lower',0),upper=tileAt('upper',.2),entries=new Map([[lower,entry(0)],[upper,entry(.2)]]),get=t=>entries.get(t);
    const from={x:.5,y:.5,z:2},to={x:.5,y:.5,z:-.5},options={now:()=>0};
    for(const order of [[lower,upper],[upper,lower]]){
        const report=Registry.firstSurface(order,get,from,to,options);
        assert.equal(report.contact.key,'https://test/upper.b3dm');assert.ok(Math.abs(report.contact.world.z-.2)<1e-6);assert.equal(report.completeCoverage,false);
    }
    const stopped=Registry.firstSurface([lower,upper],get,from,to,{...options,maxTriangles:1});
    assert.equal(stopped.state,'budget');assert.equal(stopped.contact,null);
    entries.delete(lower);assert.equal(Registry.firstSurface([lower,upper],get,from,to,options).state,'partial');
});

test('complete segment index cut excludes a disjoint interior gap but retains unknown and nonadmitted tiles',()=>{
    const mesh={triangleCount:50000,nodeCount:3,children:new Int32Array([1,2,-1,-1,-1,-1]),bounds:new Float32Array([0,0,0,1001,1,1,0,0,0,1,1,1,1000,0,0,1001,1,1])};
    const index=Registry.createSegmentSpatialIndex(),a=tile(),unknown=tile();
    assert.equal(index.add(a,mesh,identity),true);assert.equal(index.status().segmentEntries,2);
    assert.deepEqual(index.filter([a,unknown],{x:500,y:0,z:0},2),[unknown]);
    assert.deepEqual(index.filter([a,unknown],{x:1000,y:0,z:0},2),[a,unknown]);
    index.remove(a);assert.deepEqual(index.filter([a],{x:500,y:0,z:0},2),[a]);
    const limited=Registry.createSegmentSpatialIndex({limit:1});assert.equal(limited.add(a,mesh,identity),false);assert.deepEqual(limited.filter([a],{x:500,y:0,z:0},2),[a]);
});
test('protected desktop structures can reuse exact larger source proofs on new tile objects only after fresh commit and load',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,prioritized:true,budgetBytes:2*1048576,deferredBudgetBytes:2*1048576,protectedTile:()=>true});
    const a=tile(),b=tile(),c=tile(),sourceResult=()=>({...result(),buffer:new ArrayBuffer(300*1024)});
    try{
        r.commit(r.stage(a,'https://test/structure',sourceResult()));r.residency(a,true);w.workers[0].finish();assert.ok(r.get(a));
        r.residency(a,false);assert.equal(r.get(a),null);assert.equal(r.status().exactReloadRetained,1);
        const same=r.stage(b,'https://test/structure',sourceResult());assert.ok(same);assert.equal(r.get(b),null);assert.equal(r.status().exactCrossTileReloadReuses,1);
        r.commit(same);assert.equal(r.get(b),null);r.residency(b,true);assert.ok(r.get(b));assert.equal(r.status().built,1);
        r.residency(b,false);const changed=sourceResult();new Uint8Array(changed.buffer)[0]=1;r.commit(r.stage(c,'https://test/structure',changed));r.residency(c,true);
        assert.equal(r.get(c),null);w.workers.at(-1).finish();assert.ok(r.get(c));assert.equal(r.status().built,2);assert.equal(r.status().exactCrossTileReloadReuses,1);
    }finally{r.dispose();}
});

test('out-of-corridor CPU capture remains bounded and re-admits only when resident and relevant',()=>{
    const w=controlled(),r=Registry.create({workerFactory:w.factory,budgetBytes:10000,deferredBudgetBytes:64,
        interestedTile:t=>t.interested!==false});
    const a=tile(),b=tile(),c=tile();for(const t of [a,b,c]){t.contentReady=true;t.content={};t.interested=false;}
    try{
        const deferred=r.stage(a,'https://test/a',result());assert.equal(deferred.deferred,true);r.commit(deferred);r.residency(a,true);
        const old=r.stage(b,'https://test/b',result());r.commit(old);r.residency(b,true);
        r.pump(performance.now()+1000);
        assert.equal(w.workers.length,0);assert.equal(r.status().focusDeferred,2);
        // Full store: use ordinary admission instead of losing the optional mesh.
        const fallback=r.stage(c,'https://test/c',result());assert.ok(fallback&&!fallback.deferred);
        assert.equal(r.status().focusFallback,1);assert.equal(r.status().deferredBytes,64);
        r.commit(fallback);r.residency(c,true);assert.equal(w.workers.length,1);w.workers[0].finish();
        assert.equal(r.get(a),null,'deferral must not fabricate a resident collision mesh');
        r.residency(b,false);a.interested=true;r.pump(performance.now()+2000);
        assert.equal(r.status().focusReadmitted,1);assert.equal(w.workers.length,2);w.workers[1].finish();
        assert.ok(r.get(a));assert.equal(r.get(b),null);assert.equal(r.status().deferredBytes,0);
    }finally{r.dispose();}
});

test('mobile native building reload memo requires exact bytes, source and fresh renderer admission',()=>{
    const w=controlled(),size=fakeMesh().byteLength+32;
    const r=Registry.create({mobile:true,building:true,workerFactory:w.factory,budgetBytes:10000,reloadCacheBytes:size*2,deferredBudgetBytes:64});
    const url='https://test/building.b3dm';
    function load(t,input=result()){const record=r.stage(t,url,input);assert.ok(record);r.commit(record);r.residency(t,true);return record;}
    try{
        const a=tile();load(a);w.workers.at(-1).finish();assert.ok(r.get(a));
        const started=r.status().started;r.residency(a,false);assert.equal(r.get(a),null);
        assert.equal(r.status().reloadCacheCount,1);assert.equal(r.status().reloadCacheBytes,size);
        const b=tile(),record=r.stage(b,url,result());assert.ok(record);assert.equal(r.get(b),null);
        r.residency(b,true);assert.equal(r.get(b),null);r.commit(record);assert.ok(r.get(b));
        assert.equal(r.status().started,started);assert.equal(r.status().reloadCacheHits,1);
        r.residency(b,false);
        const changed=result();new Uint8Array(changed.buffer)[0]=1;
        const c=tile();load(c,changed);assert.equal(r.get(c),null);w.workers.at(-1).finish();assert.ok(r.get(c));
        assert.equal(r.status().reloadCacheRejected,1);r.residency(c,false);
        const d=tile();load(d,{buffer:changed.buffer,cpuSource:{...source,maxBoundM:.01}});
        assert.equal(r.get(d),null);w.workers.at(-1).finish();assert.ok(r.get(d));
        assert.equal(r.status().reloadCacheRejected,2);r.residency(d,false);
        r.failed(url);assert.equal(r.status().reloadCacheCount,0);
    }finally{r.dispose();}
    assert.equal(r.status().reloadCacheBytes,0);
});

test('mobile building memo has an independent bounded LRU and is cleared by low-memory policy',()=>{
    const w=controlled(),size=fakeMesh().byteLength+32;
    const r=Registry.create({mobile:true,building:true,workerFactory:w.factory,budgetBytes:10000,reloadCacheBytes:size*2,deferredBudgetBytes:64});
    try{
        for(let i=0;i<3;i++){
            const t=tile(),record=r.stage(t,'https://test/'+i,result());assert.ok(record);
            r.commit(record);r.residency(t,true);w.workers.at(-1).finish();assert.ok(r.get(t));r.residency(t,false);
        }
        assert.equal(r.status().reloadCacheCount,2);assert.equal(r.status().reloadCacheBytes,size*2);
        assert.equal(r.status().reloadCacheEvictions,1);
        r.configureBudget({initial:10000,maximum:10000,deferredInitial:64,deferredMaximum:64,reloadCacheBytes:0});
        assert.equal(r.status().reloadCacheCount,0);assert.equal(r.status().reloadCacheBytes,0);
    }finally{r.dispose();}
});
