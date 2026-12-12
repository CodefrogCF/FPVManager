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
    await assert.rejects(V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,entry,{dracoDecoder:decoder,yieldTask}),/invalid decoded batch ID/);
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
    const first=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});
    assert.equal(exp.stats.meshDecoded,1);assert.equal(exp.stats.meshTransformed,1);assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.quarantined,1);
    assert.equal(exp.stats.meshCacheEntries,1);assert.ok(exp.stats.meshCacheBytes>0&&exp.stats.meshCacheBytes<=16*1024*1024);
    exp.finishMesh(resource,first,null);assert.equal(exp.stats.meshAccepted,1);assert.equal(exp.stats.meshReady,0);
    exp.meshResidency(tile,true);exp.meshResidency(tile,true);assert.equal(exp.stats.meshReady,1);assert.equal(exp.stats.meshResident,1);
    exp.meshResidency(tile,false);assert.equal(exp.stats.meshResident,0);
    const original=Buffer.from(first.buffer).toString('hex');new Uint8Array(first.buffer)[0]=0;
    const second=await exp.prepareMesh(tile,resource,raw.buffer,raw.byteOffset,{kind:'b3dm',upAxis:'Y'});
    assert.equal(Buffer.from(second.buffer).toString('hex'),original,'Cesium receives a separate copy of cached bytes');
    assert.equal(exp.stats.meshCacheHits,1);assert.equal(exp.stats.meshDecoded,1);assert.equal(exp.stats.meshTransformed,1);
    exp.finishMesh(resource,second,null);assert.equal(exp.stats.meshAccepted,1);assert.equal(exp.stats.meshAttempts,2);
    exp.meshContentFailed({url:resource.url,message:'native GPU upload failed'});assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.quarantined,1);assert.equal(exp.stats.meshStageFailures['cesium-content'],1);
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
