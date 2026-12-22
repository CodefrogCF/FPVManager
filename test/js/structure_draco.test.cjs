'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js');
const root=path.resolve(__dirname,'../fixtures/vertical_reference'),dir=path.join(root,'meshes'),manifest=require('../fixtures/vertical_reference/meshes/manifest.json');
const gridBytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin'),grid=V.swissHeightGrid(gridBytes.buffer.slice(gridBytes.byteOffset,gridBytes.byteOffset+gridBytes.byteLength));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex'),P=C.Cartesian3,M=C.Matrix4;
function parse(bytes){const b=Buffer.from(bytes),start=28+[12,16,20,24].reduce((s,i)=>s+b.readUInt32LE(i),0),j=b.readUInt32LE(start+12);return {prefix:b.subarray(0,start),ft:JSON.parse(b.subarray(28,28+b.readUInt32LE(12))),doc:JSON.parse(b.subarray(start+20,start+20+j)),binary:b.subarray(start+28+j)};}
const types={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},dims={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
function accessor(doc,bin,i){const a=doc.accessors[i],v=doc.bufferViews[a.bufferView];return new types[a.componentType](bin.buffer,bin.byteOffset+(v.byteOffset??0)+(a.byteOffset??0),a.count*dims[a.type]);}
function worldMatrix(ft,node){const base=M.multiply(M.fromTranslation(new P(...ft.RTC_CENTER)),C.Axis.Y_UP_TO_Z_UP,new M());return M.multiply(base,M.fromTranslationQuaternionRotationScale(new P(...(node.translation??[0,0,0])),new C.Quaternion(...(node.rotation??[0,0,0,1])),new P(...(node.scale??[1,1,1]))),new M());}
function point(a,i){return new P(a[i*3],a[i*3+1],a[i*3+2]);}
const yieldTask=()=>Promise.resolve();
for(const entry of manifest.files)test('actual provider Draco decode, subdivision and coordinate correction: '+entry.file,{timeout:60000},async()=>{
    const source=fs.readFileSync(path.join(dir,entry.file));assert.equal(digest(source),entry.sha256);assert.equal(digest(gridBytes),manifest.gridSha256);
    const original=parse(source),decoded=parse(source);assert.deepEqual(original.doc.extensionsRequired,['KHR_draco_mesh_compression']);
    const intermediate=await V.decodeStructureDraco(C,decoded.doc,new Uint8Array(decoded.binary),original.ft.BATCH_LENGTH);
    assert.equal(intermediate.vertices,entry.sourceVertices);assert.equal(intermediate.triangles,entry.sourceTriangles);assert.equal(intermediate.primitives,entry.primitives);assert.equal(original.ft.BATCH_LENGTH,entry.batchLength);
    assert.ok(intermediate.maxBatchIdError<=.01);
    let decodedStage;
    const result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,entry,{upAxis:entry.gltfUpAxis,yieldTask,onDecoded:x=>{decodedStage=x;}});
    assert.equal(decodedStage.primitives,entry.primitives);assert.equal(result.vertices,entry.correctedVertices);assert.equal(result.triangles,entry.correctedTriangles);assert.equal(result.dracoPrimitives,entry.primitives);
    assert.equal(result.subdivisionVertices,result.vertices-entry.sourceVertices);assert.equal(result.subdivisionTriangles,result.triangles-entry.sourceTriangles);assert.ok(result.maxBoundM<=.10);assert.ok(result.maxEncodingM<=.02);
    const fixed=parse(result.buffer);assert.deepEqual(fixed.prefix.subarray(12),original.prefix.subarray(12),'exact feature/Batch Tables/RTC');assert.equal(digest(source),entry.sha256);
    assert.equal(fixed.doc.extensionsRequired,undefined);assert.equal(fixed.doc.extensionsUsed,undefined);
    for(const k of ['nodes','scenes','materials','images','textures','samplers'])assert.deepEqual(fixed.doc[k],original.doc[k],k);
    for(const image of original.doc.images??[]){const v=original.doc.bufferViews[image.bufferView],offset=v.byteOffset??0;assert.deepEqual(fixed.binary.subarray(offset,offset+v.byteLength),original.binary.subarray(offset,offset+v.byteLength),'original image bytes');}
    for(const node of fixed.doc.nodes){const world=worldMatrix(original.ft,node);for(let pi=0;pi<fixed.doc.meshes[node.mesh].primitives.length;pi++){
        const p=fixed.doc.meshes[node.mesh].primitives[pi],d=decoded.doc.meshes[node.mesh].primitives[pi],a=p.attributes;assert.equal(p.extensions,undefined);assert.equal(p.material,d.material);assert.deepEqual(a,d.attributes);
        const old=accessor(decoded.doc,intermediate.bin,a.POSITION),next=accessor(fixed.doc,fixed.binary,a.POSITION),oldIds=accessor(decoded.doc,intermediate.bin,a._BATCHID),ids=accessor(fixed.doc,fixed.binary,a._BATCHID),indices=accessor(fixed.doc,fixed.binary,p.indices);
        assert.deepEqual(ids.subarray(0,oldIds.length),oldIds,'original categorical feature identities');assert.ok(ids.every(i=>Number.isSafeInteger(i)&&i>=0&&i<entry.batchLength));assert.deepEqual(new Set(ids),new Set(oldIds));
        if(a.TEXCOORD_0!==undefined){const uv=accessor(decoded.doc,intermediate.bin,a.TEXCOORD_0),newUv=accessor(fixed.doc,fixed.binary,a.TEXCOORD_0);assert.deepEqual(newUv.subarray(0,uv.length),uv);assert.equal(newUv.length,ids.length*2);}
        if(a.NORMAL!==undefined){const normals=accessor(fixed.doc,fixed.binary,a.NORMAL);assert.equal(normals.length,next.length);for(let i=0;i<normals.length/3;i++)assert.ok(Math.abs(P.magnitude(point(normals,i))-1)<1e-5);}
        // Independently check all original decoded vertex positions in ECEF,
        // not just the transformation's own reported maximum.
        for(let i=0;i<old.length/3;i++){const src=M.multiplyByPoint(world,point(old,i),new P()),g=C.Cartographic.fromCartesian(src),expected=P.fromRadians(g.longitude,g.latitude,g.height+grid.offset(g.longitude*180/Math.PI,g.latitude*180/Math.PI)),actual=M.multiplyByPoint(world,point(next,i),new P());assert.ok(P.distance(actual,expected)<=.02);}
        for(let i=0;i<indices.length;i+=3){const a=indices[i],b=indices[i+1],c=indices[i+2];assert.ok([a,b,c].every(x=>x<ids.length));assert.equal(ids[a],ids[b]);assert.equal(ids[a],ids[c]);}
    }}
});
test('Draco attribute validation fails closed for ambiguous feature IDs and malformed index counts',async()=>{
    const entry=manifest.files[0],source=fs.readFileSync(path.join(dir,entry.file));
    const decoder=async(_C,params)=>{const a=new Float32Array(30720);a[0]=.49;return {indexArray:{typedArray:new Uint16Array(30720)},attributeData:{NORMAL:{array:new Float32Array(30720*3),data:{componentsPerAttribute:3}},POSITION:{array:new Float32Array(30720*3),data:{componentsPerAttribute:3}},_BATCHID:{array:a,data:{componentsPerAttribute:1}}}};};
    await assert.rejects(V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,entry,{dracoDecoder:decoder,yieldTask}),error=>{assert.match(error.message,/invalid decoded batch ID/);assert.match(error.message,/"batchLength":1/);assert.match(error.message,/"invalid":1/);assert.match(error.message,/"maxDeviation":0\.49/);return true;});
    await assert.rejects(V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,entry,{dracoDecoder:async()=>({indexArray:{typedArray:new Uint16Array(3)},attributeData:{}}),yieldTask}),/decoded triangle indices/);
});
test('Ganter deck evidence and seven station identities remain intact',()=>{
    for(const [name,sha] of Object.entries(manifest.evidence))assert.equal(digest(fs.readFileSync(path.join(root,'providers',name))),sha);
    const p=require('../fixtures/vertical_reference/providers/ganter-deck-profile-build141.json');assert.equal(p.requested,29);assert.equal(p.completed,29);assert.equal(p.rows.length,29);
    const uuid='{5D51F25F-57AC-4574-9E4F-29BD4E724CCE}';for(const row of p.rows){assert.equal(row.status,'observed');assert.equal(row.properties.UUID,uuid);assert.ok(Math.abs(row.renderedEllipsoidHeightM-row.renderedTerrainHeightM-row.heightAboveRenderedTerrainM)<1e-8);}
    assert.ok(Math.abs(p.rows.at(-1).alongM-679.4424842234714)<1e-8);assert.ok(p.rows.at(-1).renderedEllipsoidHeightM>p.rows[0].renderedEllipsoidHeightM);
    const obs=require('../fixtures/vertical_reference/providers/swiss-structures-build141.json').experiment;assert.equal(obs.meshCandidates,570);assert.equal(obs.meshFailed,13);assert.equal(obs.meshAccepted,0);assert.ok(manifest.files.every(x=>obs.meshErrors.some(e=>e.uri===new URL(x.uri,x.manifest).href)));
});

test('deferred native Draco content is decoded once, cached by source bytes, then tracked through factory/ready/unload stages',{timeout:60000},async()=>{
    const e=manifest.files[1],raw=fs.readFileSync(path.join(dir,e.file)),exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});
    const header=exp.rewrite({asset:{version:'1.0'},root:{boundingVolume:{region:e.region},geometricError:0,content:{uri:e.uri}}},M.IDENTITY,e.manifest).root;
    const resource=new C.Resource(new URL(e.uri,e.manifest).href),tile={_header:header,computedTransform:M.IDENTITY,_contentResource:resource};
    assert.equal(header.extras.fpvStructureMeshCorrection,true);assert.equal(exp.stats.quarantined,1);
    const before=exp.meshInventory();assert.equal(before.total,1);assert.equal(before.counts.notRequested,1);assert.equal(before.files[0].uri,resource.url);assert.equal(before.files[0].axisEvidence,'manifest-declaration-or-default');assert.deepEqual(before.files[0].region,e.region);
    before.files[0].region[0]=0;assert.deepEqual(exp.meshInventory().files[0].region,e.region,'Diagnostic snapshot cannot mutate source bounds');
    const point={longitude:C.Math.toDegrees((e.region[0]+e.region[2])/2),latitude:C.Math.toDegrees((e.region[1]+e.region[3])/2)};
    assert.equal(exp.coverageAt(point),'quarantined');
    const first=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});
    assert.equal(exp.stats.meshDecoded,1);assert.equal(exp.stats.meshTransformed,1);assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.quarantined,1);
    assert.equal(exp.stats.meshCacheEntries,1);assert.ok(exp.stats.meshCacheBytes>0&&exp.stats.meshCacheBytes<=16*1024*1024);
    exp.finishMesh(resource,first,null);assert.equal(exp.stats.meshAccepted,1);assert.equal(exp.stats.meshReady,0);
    assert.equal(exp.meshInventory().counts.acceptedNotReady,1);assert.equal(exp.coverageAt(point),'not-resident');assert.equal(exp.meshInventory().files[0].sha256,e.sha256);
    exp.meshResidency(tile,true);exp.meshResidency(tile,true);assert.equal(exp.stats.meshReady,1);assert.equal(exp.stats.meshResident,1);
    assert.equal(exp.meshInventory().counts.resident,1);assert.equal(exp.coverageAt(point),'not-quarantined');
    exp.meshResidency(tile,false);assert.equal(exp.stats.meshResident,0);
    assert.equal(exp.meshInventory().counts.readyNotResident,1);assert.equal(exp.coverageAt(point),'not-resident');
    const original=Buffer.from(first.buffer).toString('hex');new Uint8Array(first.buffer)[0]=0;
    const second=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});
    assert.equal(Buffer.from(second.buffer).toString('hex'),original,'Cesium receives a separate copy of cached bytes');
    assert.equal(exp.stats.meshCacheHits,1);assert.equal(exp.stats.meshDecoded,1);assert.equal(exp.stats.meshTransformed,1);
    exp.finishMesh(resource,second,null);assert.equal(exp.stats.meshAccepted,1);assert.equal(exp.stats.meshAttempts,2);
    exp.meshContentFailed({url:resource.url,message:'native GPU upload failed'});assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.quarantined,1);assert.equal(exp.stats.meshStageFailures['cesium-content'],1);
    assert.equal(exp.meshInventory().counts.failed,1);assert.equal(exp.coverageAt(point),'quarantined');
    const error=exp.stats.meshErrors[0];assert.equal(error.uri,resource.url);assert.deepEqual(error.region,e.region);assert.deepEqual(error.sourceToEcef,e.sourceToEcef);assert.equal(error.gltfUpAxis,'Y');assert.equal(error.decoded,true);assert.equal(error.transformed,true);
});

test('Draco native worker rejects corrupt compressed geometry with a precise stage and can initialize again',{timeout:60000},async()=>{
    const e=manifest.files[0],source=fs.readFileSync(path.join(dir,e.file)),bad=Buffer.from(source),parsed=parse(bad),v=parsed.doc.bufferViews[0],offset=bad.length-parsed.binary.length+(v.byteOffset??0);bad.fill(0,offset,offset+v.byteLength);
    await assert.rejects(V.correctStructureB3dm(C,grid,bad.buffer,bad.byteOffset,e,{yieldTask}),/draco-decode:/);
    const result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,e,{yieldTask});assert.equal(result.vertices,e.correctedVertices);
});

test('offline Draco CLI locates source by exact URI and writes qualified-candidate provenance',{timeout:60000},()=>{
    const os=require('node:os'),{spawnSync}=require('node:child_process'),work=fs.mkdtempSync(path.join(os.tmpdir(),'fpv-draco-cli-'));
    try{const entry=manifest.files[1],output=path.join(work,'fixed.b3dm'),report=path.join(work,'report.json');
        const args=['tool/data/correct_swiss_structure_mesh.cjs','--header',path.join(dir,'manifest.json'),'--uri',entry.uri,'--input',path.join(dir,entry.file),'--output',output,'--report',report];
        const run=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(run.status,0,run.stderr);
        const p=JSON.parse(fs.readFileSync(report));assert.equal(p.sourceSha256,entry.sha256);assert.equal(p.outputSha256,digest(fs.readFileSync(output)));assert.equal(p.draco.primitives,entry.primitives);assert.equal(p.boundsMethod,entry.boundsMethod);assert.equal(p.productionApproved,false);assert.ok(p.subdivisionVertices>0);
        const bad=spawnSync(process.execPath,args.map(x=>x===entry.uri?'6/999/999.b3dm':x===output?path.join(work,'bad.b3dm'):x===report?path.join(work,'bad.json'):x),{encoding:'utf8'});assert.equal(bad.status,2);assert.match(bad.stderr,/no captured source header/);
    }finally{fs.rmSync(work,{recursive:true,force:true});}
});


test('changed bytes for a previously seen pinned mesh URI invalidate qualification instead of reusing stale evidence',{timeout:60000},async()=>{
    const e=manifest.files[1],raw=fs.readFileSync(path.join(dir,e.file)),exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});
    const header=exp.rewrite({asset:{version:'1.0'},root:{boundingVolume:{region:e.region},geometricError:0,content:{uri:e.uri}}},M.IDENTITY,e.manifest).root;
    const resource=new C.Resource(new URL(e.uri,e.manifest).href),tile={_header:header,computedTransform:M.IDENTITY,_contentResource:resource};
    const result=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});exp.finishMesh(resource,result,null);
    const changed=Buffer.from(raw);changed[changed.length-1]^=1;
    await assert.rejects(exp.prepareMesh(tile,resource,changed.buffer,changed.byteOffset,{kind:'b3dm',upAxis:'Y'}),/source-revision-mismatch/);
    assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.quarantined,1);assert.equal(exp.stats.meshStageFailures['source-revision-mismatch'],1);
    assert.equal(exp.meshInventory().files[0].sha256,e.sha256,'Keep original observed identity for diagnosis');
});

test('bounded batch CPU replay accepts exact source evidence and reports all failures without overwriting',{timeout:60000},()=>{
    const os=require('node:os'),{spawnSync}=require('node:child_process'),work=fs.mkdtempSync(path.join(os.tmpdir(),'fpv-draco-batch-'));
    const {plan}=require('../../tool/data/qualify_structure_mesh_batch.cjs');
    try{
        assert.equal(plan(manifest,0,2).length,2);
        assert.throws(()=>plan({...manifest,files:[manifest.files[0],manifest.files[0]]},0,2),/duplicate/);
        assert.throws(()=>plan(manifest,3,1),/offset/);
        const input=path.join(work,'input'),out=path.join(work,'out');fs.mkdirSync(input);
        // Two real fixtures and one deliberately missing input exercise both paths.
        for(const entry of manifest.files.slice(0,2))fs.copyFileSync(path.join(dir,entry.file),path.join(input,entry.file));
        const args=['tool/data/qualify_structure_mesh_batch.cjs','--inventory',path.join(dir,'manifest.json'),'--input-dir',input,'--output-dir',out,'--limit','3'];
        const run=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(run.status,2,run.stderr);
        const summary=JSON.parse(fs.readFileSync(path.join(out,'batch-report.json')));assert.equal(summary.productionApproved,false);assert.equal(summary.accepted,2);assert.equal(summary.failed,1);assert.equal(summary.rows[0].sourceSha256,manifest.files[0].sha256);assert.ok(summary.rows[2].reason);assert.equal(summary.rows[0].boundsMethod,manifest.files[0].boundsMethod);
        assert.match(spawnSync(process.execPath,args,{encoding:'utf8'}).stderr,/Refusing to overwrite/);
    }finally{fs.rmSync(work,{recursive:true,force:true});}
});

test('captured build 143 provider headers, reports and inventory remain traceable without production approval',()=>{
    const {inventory}=require('./support/structure_draco_fixture.cjs');
    const providers=path.join(root,'providers'),hashes={
        'swiss-structures-inventory-build143.json':'15ed48099be12ca5fdd5c0d4622fc5720e481cf1d941d1c25d1c1c295827a44a',
        'swiss-structures-batch0-build143.json':'f927b9c98511d409ac76594182b204d444c07bcc16fe9b158bad27235908668a',
        'swiss-structures-batch10-build143.json':'90e3c0b69085dbb7da49316da8a824423ee47cff0b505c1618d8ea6fd103ac85'
    };
    for(const [name,sha] of Object.entries(hashes))assert.equal(digest(fs.readFileSync(path.join(providers,name))),sha);
    assert.equal(inventory.productionApproved,false);assert.equal(inventory.total,570);assert.equal(inventory.files.length,570);
    assert.equal(new Set(inventory.files.map(f=>f.uri)).size,570);assert.equal(inventory.counts.notRequested,570);
    let good=0,bad=0;
    for(const offset of [0,10]){
        const report=JSON.parse(fs.readFileSync(path.join(providers,'swiss-structures-batch'+offset+'-build143.json')));
        assert.equal(report.inventorySha256,hashes['swiss-structures-inventory-build143.json']);assert.equal(report.productionApproved,false);assert.equal(report.qualification,'cpu-replay-only');assert.equal(report.offset,offset);
        assert.deepEqual(report.rows.map(r=>r.uri),inventory.files.slice(offset,offset+10).map(f=>f.uri));
        for(const row of report.rows){if(row.accepted){good++;assert.ok(row.maxChordBoundM<=.10&&row.maxPositionEncodingErrorM<=.02);assert.match(row.sourceSha256,/^[a-f0-9]{64}$/);}else{bad++;assert.match(row.reason,/invalid decoded batch ID/);}}
    }
    assert.equal(good,17);assert.equal(bad,3);
});

test('native browser fixture has positive traversal SSE and uses exact captured header regions',async()=>{
    const {fixtureDocument}=require('./support/structure_draco_fixture.cjs');
    const entry=manifest.files[0],source=fixtureDocument(entry),exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});
    const fetchJson=C.Resource.prototype.fetchJson;let tile;
    try{
        C.Resource.prototype.fetchJson=function(){return Promise.resolve(source);};
        tile=await C.Cesium3DTileset.fromUrl(exp.rootResource(entry.manifest),{maximumScreenSpaceError:4,dynamicScreenSpaceError:false});
        assert.equal(exp.stats.meshCandidates,1);assert.equal(tile.root._header.extras.fpvStructureMeshCorrection,true);
        assert.equal(tile.root.geometricError,0);assert.equal(tile._geometricError,10000);
        // Call the actual pinned Cesium SSE method used at traversal entry.
        tile.root._distanceToCamera=10000;
        const state={camera:{frustum:new C.PerspectiveFrustum({fov:Math.PI/3,aspectRatio:4/3})},context:{drawingBufferWidth:640,drawingBufferHeight:480},mode:C.SceneMode.SCENE3D,pixelRatio:1};
        assert.ok(tile.root.getScreenSpaceError(state,true)>tile.memoryAdjustedScreenSpaceError);
        tile._scaledGeometricError=0;
        assert.equal(tile.root.getScreenSpaceError(state,true),0,'old zero-error smoke fixture cannot traverse');
    }finally{tile?.destroy();C.Resource.prototype.fetchJson=fetchJson;}
});

test('all three original Draco meshes replay with their actual captured header, including the bounded cableway source-envelope discrepancy',{timeout:60000},async()=>{
    const {inventory}=require('./support/structure_draco_fixture.cjs');
    for(const entry of manifest.files){
        const header=inventory.files.find(x=>x.uri===new URL(entry.uri,entry.manifest).href),source=fs.readFileSync(path.join(dir,entry.file));
        assert.equal(header.boundsMethod,'captured-header');assert.notDeepEqual(header.region,entry.region);
        const result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{yieldTask});
        assert.equal(result.vertices,entry.correctedVertices);assert.equal(result.triangles,entry.correctedTriangles);assert.ok(result.maxBoundM<=.10&&result.maxEncodingM<=.02);
        if(entry.file==='3-3-2.b3dm'){
            assert.ok(result.maxSourceHeightOverrunM>.8&&result.maxSourceHeightOverrunM<.81);
            const wrong={...header,region:header.region.slice()};wrong.region[5]-=1;
            await assert.rejects(V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,wrong,{yieldTask}),/Vertex outside declared source region/);
        }else assert.ok(result.maxSourceHeightOverrunM<.1);
    }
});

const recovery=require('../fixtures/vertical_reference/meshes/batch-id-recovery-manifest.json');
for(const entry of recovery.files)test('actual quantized feature ID recovery: '+entry.file,{timeout:60000},async()=>{
    const source=fs.readFileSync(path.join(dir,entry.file)),original=parse(source);
    assert.equal(digest(source),entry.sourceSha256);
    const {inventory}=require('./support/structure_draco_fixture.cjs');
    const header=inventory.files.find(x=>x.uri===entry.sourceUrl);
    assert.ok(header);assert.deepEqual(header.region,entry.sourceRegion);assert.deepEqual(header.sourceToEcef,entry.sourceToEcef);
    const decoded=parse(source),raw=await V.decodeStructureDraco(C,decoded.doc,new Uint8Array(decoded.binary),original.ft.BATCH_LENGTH);
    assert.equal(raw.vertices,entry.draco.vertices);assert.equal(raw.triangles,entry.draco.triangles);
    assert.equal(raw.batchIdRecovered,1);assert.ok(raw.maxBatchIdError>.01);assert.ok(raw.maxBatchIdStep<1);
    // Independently decode the original quantized codes with the bundled
    // worker and check their unique integer preimages against our output.
    const decoder=require('../../tool/data/structure_draco_node.cjs').createDecoder();
    try{
        await decoder.ready;
        for(let m=0;m<original.doc.meshes.length;m++)for(let pi=0;pi<original.doc.meshes[m].primitives.length;pi++){
            const p=original.doc.meshes[m].primitives[pi],ext=p.extensions.KHR_draco_mesh_compression,v=original.doc.bufferViews[ext.bufferView],offset=v.byteOffset??0;
            const result=await decoder.decode({array:Uint8Array.from(original.binary.subarray(offset,offset+v.byteLength)),bufferView:{byteLength:v.byteLength},compressedAttributes:{_BATCHID:ext.attributes._BATCHID},dequantizeInShader:true,attributesToSkipTransform:['GENERIC']});
            const a=result.attributeData._BATCHID,q=a.data.quantization,levels=2**q.quantizationBits-1;
            assert.equal(q.quantizationBits,12);assert.ok(q.range<levels);
            const restored=accessor(decoded.doc,raw.bin,p.attributes._BATCHID);
            for(let i=0;i<restored.length;i++){
                const code=a.array[i],id=restored[i];assert.ok(Number.isInteger(id)&&id>=0&&id<original.ft.BATCH_LENGTH);
                assert.ok(Math.abs((id-q.minValues[0])*levels/q.range-code)<=.5+1e-9);
                assert.ok(Math.abs((id-1-q.minValues[0])*levels/q.range-code)>.5);
                assert.ok(Math.abs((id+1-q.minValues[0])*levels/q.range-code)>.5);
            }
        }
    }finally{decoder.destroy();}
    const corrected=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{yieldTask});
    assert.equal(corrected.vertices,entry.vertices);assert.equal(corrected.triangles,entry.triangles);
    assert.equal(digest(Buffer.from(corrected.buffer)),entry.outputSha256);
    assert.ok(corrected.maxBoundM<=.10&&corrected.maxEncodingM<=.02);
    const fixed=parse(corrected.buffer);assert.deepEqual(fixed.prefix.subarray(12),original.prefix.subarray(12));
    for(const k of ['nodes','scenes','materials','images','textures','samplers'])assert.deepEqual(fixed.doc[k],original.doc[k],k);
    for(const image of original.doc.images??[]){const v=original.doc.bufferViews[image.bufferView],offset=v.byteOffset??0;assert.deepEqual(fixed.binary.subarray(offset,offset+v.byteLength),original.binary.subarray(offset,offset+v.byteLength));}
    for(const mesh of fixed.doc.meshes)for(const p of mesh.primitives){
        const ids=accessor(fixed.doc,fixed.binary,p.attributes._BATCHID),old=accessor(decoded.doc,raw.bin,p.attributes._BATCHID),indices=accessor(fixed.doc,fixed.binary,p.indices);
        assert.deepEqual(ids.subarray(0,old.length),old);assert.deepEqual(new Set(ids),new Set(old));
        for(let i=0;i<indices.length;i+=3){assert.equal(ids[indices[i]],ids[indices[i+1]]);assert.equal(ids[indices[i]],ids[indices[i+2]]);}
    }
});
test('categorical Draco recovery requires a unique integer quantization preimage, consistent decoded value and face identity',()=>{
    const R=V.restoreDracoBatchIds,face=new Uint16Array([0,1,2]),raw=(codes,range=191,bits=12,min=0)=>({array:Uint16Array.from(codes),data:{componentsPerAttribute:1,quantization:{quantizationBits:bits,minValues:[min],range,octEncoded:false}}});
    const good=raw([4074,4074,4074]),value=Float32Array.from([4074,4074,4074],n=>n*191/4095);
    assert.deepEqual(Array.from(R(value,good,192,face,2).values),[190,190,190]);
    // An exact bin tie is still an unambiguous integer when step < 1.
    const tie=raw([3868,3868,3868],108);assert.deepEqual(Array.from(R(Float32Array.from([3868,3868,3868],n=>n*108/4095),tie,109,face,2).values),[102,102,102]);
    assert.throws(()=>R(value,raw([4074,4074,4074],8190),9000,face,2),/invalid decoded batch ID/);
    assert.throws(()=>R(value,raw([4073,4074,4074]),192,face,2),/invalid decoded batch ID/);
    assert.throws(()=>R(value,good,190,face,2),/invalid decoded batch ID/);
    assert.throws(()=>R(value,{array:value,data:{componentsPerAttribute:1}},192,face,2),/invalid decoded batch ID/);
    const different=raw([4074,4095,4074]);assert.throws(()=>R(Float32Array.from(different.array,n=>n*191/4095),different,192,face,2),/triangle crosses categorical/);
    assert.throws(()=>R(new Float32Array([10.01,10.01,10.01]),raw([0,0,0],191),192,face,2),/invalid decoded batch ID/);
});
test('build 144 batch evidence covers exactly the next 128 captured URIs and preserves failures',()=>{
    const {inventory}=require('./support/structure_draco_fixture.cjs');let good=0,bad=0,budget=0;
    for(const [name,sha] of Object.entries(recovery.reports)){
        const data=fs.readFileSync(path.join(root,'providers',name));assert.equal(digest(data),sha);const report=JSON.parse(data);
        assert.equal(report.inventorySha256,recovery.inventorySha256);assert.equal(report.productionApproved,false);assert.equal(report.qualification,'cpu-replay-only');assert.equal(report.requested,64);
        assert.deepEqual(report.rows.map(r=>r.uri),inventory.files.slice(report.offset,report.offset+64).map(f=>f.uri));
        for(const row of report.rows){if(row.accepted){good++;assert.ok(row.maxChordBoundM<=.10&&row.maxPositionEncodingErrorM<=.02);assert.match(row.sourceSha256,/^[a-f0-9]{64}$/);}else{bad++;if(row.reason.includes('vertex/triangle budget'))budget++;else assert.match(row.reason,/invalid decoded batch ID/);}}
    }
    assert.equal(good,114);assert.equal(bad,14);assert.equal(budget,2);
});

test('retry plans select only failed rows of the exact captured inventory, never positional guesses',()=>{
    const {retryPlan}=require('../../tool/data/qualify_structure_mesh_batch.cjs'),{inventory}=require('./support/structure_draco_fixture.cjs');
    const report=require('../fixtures/vertical_reference/providers/swiss-structures-batch20-build144.json');
    const jobs=retryPlan(inventory,report,recovery.inventorySha256);assert.equal(jobs.length,7);assert.deepEqual(jobs.map(j=>j.uri),report.rows.filter(r=>!r.accepted).map(r=>r.uri));
    assert.deepEqual(jobs.map(j=>inventory.files[j.inventoryIndex].uri),jobs.map(j=>j.uri));
    assert.throws(()=>retryPlan(inventory,report,'different'),/does not match/);
    assert.throws(()=>retryPlan(inventory,{...report,rows:report.rows.slice().reverse()},recovery.inventorySha256),/URI\/order mismatch/);
    assert.throws(()=>retryPlan(inventory,{...report,failed:1},recovery.inventorySha256),/invalid counts/);
});

const large=require('../fixtures/vertical_reference/meshes/large-draco-manifest.json');
for(const entry of large.files)test('bounded large Draco replay preserves all original vertices and face identities: '+entry.file,{timeout:60000},async()=>{
    const source=fs.readFileSync(path.join(dir,entry.file)),original=parse(source),decoded=parse(source);
    const {inventory}=require('./support/structure_draco_fixture.cjs'),header=inventory.files.find(x=>x.uri===entry.sourceUrl);
    assert.equal(digest(source),entry.sourceSha256);assert.deepEqual(header.region,entry.sourceRegion);assert.deepEqual(header.sourceToEcef,entry.sourceToEcef);
    const result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{yieldTask});
    assert.equal(result.vertexLimit,200000);assert.equal(result.vertices,entry.vertices);assert.equal(result.triangles,entry.triangles);assert.ok(result.vertices>100000&&result.vertices<=200000);
    assert.equal(result.buffer.byteLength,entry.outputBytes);assert.ok(result.buffer.byteLength<=16*1024*1024);assert.equal(digest(Buffer.from(result.buffer)),entry.outputSha256);
    assert.ok(result.maxBoundM<=.10&&result.maxEncodingM<=.02);
    const raw=await V.decodeStructureDraco(C,decoded.doc,new Uint8Array(decoded.binary),original.ft.BATCH_LENGTH,{vertexLimit:200000});
    assert.equal(raw.vertices,entry.draco.vertices);assert.equal(raw.triangles,entry.draco.triangles);assert.equal(result.subdivisionVertices,result.vertices-raw.vertices);
    const fixed=parse(result.buffer);assert.deepEqual(fixed.prefix.subarray(12),original.prefix.subarray(12));
    for(const k of ['nodes','scenes','materials','images','textures','samplers'])assert.deepEqual(fixed.doc[k],original.doc[k],k);
    for(const node of fixed.doc.nodes){const world=worldMatrix(original.ft,node);for(const p of fixed.doc.meshes[node.mesh].primitives){
        const a=p.attributes,ids=accessor(fixed.doc,fixed.binary,a._BATCHID),oldIds=accessor(decoded.doc,raw.bin,a._BATCHID),indices=accessor(fixed.doc,fixed.binary,p.indices),old=accessor(decoded.doc,raw.bin,a.POSITION),next=accessor(fixed.doc,fixed.binary,a.POSITION);
        assert.deepEqual(ids.subarray(0,oldIds.length),oldIds);assert.deepEqual(new Set(ids),new Set(oldIds));
        for(let i=0;i<old.length/3;i++){const src=M.multiplyByPoint(world,point(old,i),new P()),g=C.Cartographic.fromCartesian(src),expected=P.fromRadians(g.longitude,g.latitude,g.height+grid.offset(g.longitude*180/Math.PI,g.latitude*180/Math.PI)),actual=M.multiplyByPoint(world,point(next,i),new P());assert.ok(P.distance(actual,expected)<=.02);}
        if(a.NORMAL!==undefined){const normals=accessor(fixed.doc,fixed.binary,a.NORMAL);assert.equal(normals.length,next.length);for(let i=0;i<normals.length/3;i++)assert.ok(Math.abs(P.magnitude(point(normals,i))-1)<1e-5);}
        for(let i=0;i<indices.length;i+=3){assert.ok(indices[i]<ids.length&&indices[i+1]<ids.length&&indices[i+2]<ids.length);assert.equal(ids[indices[i]],ids[indices[i+1]]);assert.equal(ids[indices[i]],ids[indices[i+2]]);}
    }}
});
test('oversized Draco declarations reject before allocating decoder work, including cumulative counts and bytes',async()=>{
    const source=fs.readFileSync(path.join(dir,'5-9-5.b3dm')),decoder=async()=>{assert.fail('preflight must not invoke worker');};
    let p=parse(source);await assert.rejects(V.decodeStructureDraco(C,p.doc,new Uint8Array(p.binary),p.ft.BATCH_LENGTH,{decoder}),/declared vertex\/triangle budget/);
    p=parse(source);const prim=p.doc.meshes.at(-1).primitives[0];p.doc.accessors[prim.attributes.POSITION].count=200000;
    await assert.rejects(V.decodeStructureDraco(C,p.doc,new Uint8Array(p.binary),p.ft.BATCH_LENGTH,{vertexLimit:200000,decoder}),/declared vertex\/triangle budget/);
    p=parse(source);await assert.rejects(V.decodeStructureDraco(C,p.doc,new Uint8Array(p.binary),p.ft.BATCH_LENGTH,{vertexLimit:200000,limit:p.binary.length+1,decoder}),/declared decoded byte budget/);
    p=parse(source);await assert.rejects(V.decodeStructureDraco(C,p.doc,new Uint8Array(p.binary),p.ft.BATCH_LENGTH,{vertexLimit:200001,decoder}),/invalid Draco resource limits/);
});
test('complete nationwide CPU evidence merges exact historical batches and retries without double-counting',()=>{
    const {summarize,read}=require('../../tool/data/summarize_structure_mesh_qualification.cjs'),p=path.join(root,'providers');
    const inventory=read(path.join(p,'swiss-structures-inventory-build143.json'));
    const originals=['swiss-structures-batch0-build143.json','swiss-structures-batch10-build143.json','swiss-structures-batch20-build144.json','swiss-structures-batch84-build144.json'];
    const reports=[...originals,...Object.keys(large.reports)].map(name=>read(path.join(p,name)));
    for(const [name,sha] of Object.entries(large.reports))assert.equal(digest(fs.readFileSync(path.join(p,name))),sha);
    const replays=[read(path.join(dir,'batch-id-recovery-manifest.json')),read(path.join(dir,'large-draco-manifest.json'))];
    const summary=summarize(inventory,reports,replays);assert.equal(summary.productionApproved,false);assert.equal(summary.total,570);assert.equal(summary.passed,564);assert.equal(summary.failed,6);assert.equal(summary.notTested,0);assert.deepEqual(summary.remaining.map(x=>x.inventoryIndex),[157,161,210,226,351,491]);
    assert.equal(summary.vertices,16614068);assert.equal(summary.triangles,11300694);assert.ok(summary.maxChordBoundM<=.1&&summary.maxPositionEncodingErrorM<=.02);
    assert.equal(summarize(inventory,[...reports,reports[0]],replays).passed,564);
    const bad=structuredClone(reports[0]);bad.hash='1'.repeat(64);bad.data.rows[0].uri=bad.data.rows[1].uri;assert.throws(()=>summarize(inventory,[bad]),/URI mismatch/);
    const retry=structuredClone(reports.find(r=>r.data.offset===null));retry.hash='2'.repeat(64);retry.data.inventoryIndices.reverse();assert.throws(()=>summarize(inventory,[...reports,retry]),/Retry selection mismatch/);
    const mismatch=structuredClone(replays[1]);mismatch.data.files[0].sourceRegion[0]+=1;assert.throws(()=>summarize(inventory,reports,[mismatch]),/does not match captured header/);
});

test('build 146 final six retry reports close all 570 historical CPU records without production approval',()=>{
    const {summarize,read}=require('../../tool/data/summarize_structure_mesh_qualification.cjs'),p=path.join(root,'providers');
    const inventory=read(path.join(p,'swiss-structures-inventory-build143.json'));
    const originals=['swiss-structures-batch0-build143.json','swiss-structures-batch10-build143.json','swiss-structures-batch20-build144.json','swiss-structures-batch84-build144.json'];
    const reports=[...originals,...Object.keys(large.reports)].map(name=>read(path.join(p,name)));
    const retries=[148,212,340,468].map(offset=>read(path.join(p,`swiss-structures-retry-${offset}-build146-report.json`)));
    assert.deepEqual(retries.flatMap(r=>r.data.inventoryIndices),[157,161,210,226,351,491]);
    for(const {data:r} of retries){assert.equal(r.accepted,r.requested);assert.equal(r.failed,0);assert.ok(r.rows.every(x=>x.vertexLimit===200000&&x.vertices>100000&&x.outputBytes<=16*1024*1024));}
    const replays=[read(path.join(dir,'batch-id-recovery-manifest.json')),read(path.join(dir,'large-draco-manifest.json'))];
    const result=summarize(inventory,[...reports,...retries],replays);
    assert.equal(result.passed,570);assert.equal(result.failed,0);assert.equal(result.notTested,0);assert.equal(result.productionApproved,false);assert.deepEqual(result.remaining,[]);
    assert.equal(result.vertices,17404162);assert.equal(result.triangles,11668162);assert.ok(result.maxChordBoundM<=.10);assert.ok(result.maxPositionEncodingErrorM<=.02);
    assert.equal(summarize(inventory,[...reports,...retries,...retries],replays).passed,570);
});

test('desktop mesh reserve requires a verified reload miss and cannot manufacture residency',{timeout:60000},async()=>{
    const entry=manifest.files[1],raw=fs.readFileSync(path.join(dir,entry.file));
    const exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true,desktopMeshReserve:true});
    const requests=[];
    for(let i=0;i<9;i++){
        const uri=entry.uri.replace(/\.b3dm$/, '-'+i+'.b3dm');
        const header=exp.rewrite({asset:{version:'1.0'},root:{boundingVolume:{region:entry.region},
            geometricError:0,content:{uri}}},M.IDENTITY,entry.manifest).root;
        const resource=new C.Resource(new URL(uri,entry.manifest).href);
        const tile={_header:header,computedTransform:M.IDENTITY,_contentResource:resource};
        const load=async()=>{
            const result=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});
            exp.finishMesh(resource,result,null);
        };
        requests.push(load);await load();
    }
    assert.equal(exp.stats.meshAccepted,9);assert.equal(exp.stats.meshCacheLimitBytes,16*1024*1024);
    assert.ok(exp.stats.meshCacheEvictions>=1);assert.equal(exp.stats.meshCacheReloadMisses,0);
    await requests[0]();
    assert.equal(exp.stats.meshCacheReloadMisses,1);assert.equal(exp.stats.meshCacheLimitBytes,32*1024*1024);
    assert.ok(exp.stats.meshCacheBytes<=exp.stats.meshCacheLimitBytes);
    await requests[0]();assert.equal(exp.stats.meshCacheHits,1);
    assert.equal(exp.stats.meshResident,0);assert.equal(exp.stats.meshAccepted,9);
});
