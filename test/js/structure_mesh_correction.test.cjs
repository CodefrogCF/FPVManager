'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js');
const {create,partition}=require('../../web/features/scene/scene_tile_loading.js');
const gridBytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin'),grid=V.swissHeightGrid(gridBytes.buffer.slice(gridBytes.byteOffset,gridBytes.byteOffset+gridBytes.byteLength));
const lon=8.052147,lat=46.295329,h=1400,center=C.Cartesian3.fromDegrees(lon,lat,h);
const frame=C.Transforms.eastNorthUpToFixedFrame(center),matrix=C.Matrix4.pack(frame,[]),region=[(lon-.01)*Math.PI/180,(lat-.01)*Math.PI/180,(lon+.01)*Math.PI/180,(lat+.01)*Math.PI/180,h-3,h+10];
const jsonPad=o=>{const raw=Buffer.from(JSON.stringify(o));return Buffer.concat([raw,Buffer.alloc((4-raw.length%4)%4,32)]);};
function fixture({length=12,extension=null,shared=false,rtc=[2,0,1],nodeTranslation=[3,0,2]}={}){
    const bin=Buffer.alloc(3*36+8),dv=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);
    const points=[[0,0,0],[length,0,0],[0,0,5]];
    for(let i=0;i<3;i++){
        const offset=i*36;for(let j=0;j<3;j++)dv.setFloat32(offset+j*4,points[i][j],true);
        for(const [j,v] of [0,1,0].entries())dv.setFloat32(offset+12+j*4,v,true);
        for(const [j,v] of [1,0,0,1].entries())if(j<3)dv.setFloat32(offset+24+j*4,v,true);
    }
    // Keep normals/positions interleaved with an untouched color attribute;
    // feature IDs and index data use separate byte ranges.
    bin[108]=0;bin[109]=0;bin[110]=0;bin[111]=0;dv.setUint16(112,0,true);dv.setUint16(114,1,true);
    // Three indices require 6 bytes; use a separate padded tail.
    const tail=Buffer.alloc(8);tail.writeUInt16LE(0,0);tail.writeUInt16LE(1,2);tail.writeUInt16LE(2,4);
    const binary=Buffer.concat([bin,tail]);
    const doc={asset:{version:'2.0'},scenes:[{nodes:[0]}],scene:0,nodes:[{mesh:0,translation:nodeTranslation}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2,_BATCHID:3},indices:4}]}],
        buffers:[{byteLength:binary.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:108,byteStride:36},{buffer:0,byteOffset:108,byteLength:3},{buffer:0,byteOffset:116,byteLength:6}],
        accessors:[{bufferView:0,byteOffset:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[length,0,5]},{bufferView:0,byteOffset:12,componentType:5126,count:3,type:'VEC3'},{bufferView:0,byteOffset:24,componentType:5126,count:3,type:'VEC3'},{bufferView:1,componentType:5121,count:3,type:'SCALAR'},{bufferView:2,componentType:5123,count:3,type:'SCALAR'}]};
    if(extension)doc.extensionsUsed=[extension];if(shared)doc.meshes[0].primitives[0].attributes.TEXCOORD_0=0;
    const ft=jsonPad({BATCH_LENGTH:1,RTC_CENTER:rtc}),bt=jsonPad({UUID:['{5D51F25F-57AC-4574-9E4F-29BD4E724CCE}'],NAME:['Ganterbrücke']});
    const j=jsonPad(doc),glb=Buffer.alloc(12+8+j.length+8+binary.length);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(j.length,12);glb.writeUInt32LE(0x4e4f534a,16);j.copy(glb,20);glb.writeUInt32LE(binary.length,20+j.length);glb.writeUInt32LE(0x004e4942,24+j.length);binary.copy(glb,28+j.length);
    const b=Buffer.alloc(28+ft.length+bt.length+glb.length);b.write('b3dm');b.writeUInt32LE(1,4);b.writeUInt32LE(b.length,8);b.writeUInt32LE(ft.length,12);b.writeUInt32LE(bt.length,20);ft.copy(b,28);bt.copy(b,28+ft.length);glb.copy(b,28+ft.length+bt.length);
    return {buffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),binary,points,rtc,nodeTranslation,prefix:28+ft.length+bt.length};
}
function decoded(buffer){const b=Buffer.from(buffer),start=28+b.readUInt32LE(12)+b.readUInt32LE(16)+b.readUInt32LE(20)+b.readUInt32LE(24),j=b.readUInt32LE(start+12);return {prefix:b.subarray(0,start),doc:JSON.parse(b.subarray(start+20,start+20+j)),binary:b.subarray(start+28+j)};}
const job={sourceToEcef:matrix,region};

test('b3dm correction transforms exact source vertices, normals and accessor bounds; preserves batch tables, indices and attributes',async()=>{
    const f=fixture(),before=Buffer.from(f.buffer).toString('hex');
    const result=await V.correctStructureB3dm(C,grid,f.buffer,0,job,{upAxis:'Y',captureGeometry:true}),out=decoded(result.buffer),original=decoded(f.buffer);
    assert.equal(Buffer.from(f.buffer).toString('hex'),before,'Source bytes must not change');
    assert.deepEqual(out.prefix.subarray(12),original.prefix.subarray(12),'Exact original feature and batch tables');
    assert.deepEqual(out.binary.subarray(0,f.binary.length),f.binary,'All original attributes and indices are preserved');
    assert.equal(result.vertices,3);assert.equal(result.triangles,1);assert.ok(result.maxBoundM<.1);assert.ok(result.maxEncodingM<.02);
    const {extract}=require('../../web/features/scene/structure_cpu_extract.js');
    const runtime=extract(result.buffer,{sourceToEcef:job.sourceToEcef,upAxis:'Y',vertices:result.vertices,triangles:result.triangles,maxEncodingM:result.maxEncodingM,maxBoundM:result.maxBoundM,enuToEcef:result.geometry.enuToEcef,ecefToEnu:C.Matrix4.pack(C.Matrix4.inverseTransformation(C.Matrix4.unpack(result.geometry.enuToEcef),new C.Matrix4()),[])});
    assert.deepEqual(runtime.indices,result.geometry.indices);assert.deepEqual(runtime.positions,result.geometry.positions);
    const expectedMatrix=C.Matrix4.multiply(C.Matrix4.multiply(frame,C.Matrix4.fromTranslation(new C.Cartesian3(...f.rtc)),new C.Matrix4()),C.Axis.Y_UP_TO_Z_UP,new C.Matrix4());
    C.Matrix4.multiply(expectedMatrix,C.Matrix4.fromTranslation(new C.Cartesian3(...f.nodeTranslation)),expectedMatrix);
    const a=out.doc.accessors[0],v=out.doc.bufferViews[a.bufferView],n=out.doc.accessors[1],nv=out.doc.bufferViews[n.bufferView];
    for(let i=0;i<3;i++){
        const old=C.Matrix4.multiplyByPoint(expectedMatrix,new C.Cartesian3(...f.points[i]),new C.Cartesian3()),g=C.Cartographic.fromCartesian(old);
        const next=new C.Cartesian3(...[0,1,2].map(j=>out.binary.readFloatLE(v.byteOffset+i*12+j*4)));
        const world=C.Matrix4.multiplyByPoint(expectedMatrix,next,new C.Cartesian3()),expected=C.Cartesian3.fromRadians(g.longitude,g.latitude,g.height+grid.offset(g.longitude*180/Math.PI,g.latitude*180/Math.PI));
        assert.ok(C.Cartesian3.distance(world,expected)<.002);
        const cpu=C.Matrix4.multiplyByPoint(C.Matrix4.unpack(result.geometry.enuToEcef),new C.Cartesian3(...result.geometry.positions.subarray(3*i,3*i+3)),new C.Cartesian3());
        assert.ok(C.Cartesian3.distance(cpu,world)<=result.geometry.maxCollisionEncodingM+1e-8);
        assert.ok(Math.abs(Math.hypot(...[0,1,2].map(j=>out.binary.readFloatLE(nv.byteOffset+i*12+j*4)))-1)<1e-6);
        assert.ok([next.x,next.y,next.z].every((x,j)=>x>=a.min[j]&&x<=a.max[j]));
    }
});

test('mesh fallback rejects invalid Draco declarations/shared accessors, wrong frame, long triangles and cancellation',async()=>{
    await assert.rejects(V.correctStructureB3dm(C,grid,fixture({extension:'KHR_draco_mesh_compression'}).buffer,0,job),/Draco extension declared without compressed primitives/);
    await assert.rejects(V.correctStructureB3dm(C,grid,fixture({shared:true}).buffer,0,job),/Shared transformed/);
    await assert.rejects(V.correctStructureB3dm(C,grid,fixture().buffer,0,{...job,sourceToEcef:C.Matrix4.pack(C.Matrix4.IDENTITY,[])}),/Invalid world vertex|outside declared/);
    await assert.rejects(V.correctStructureB3dm(C,grid,fixture({length:180}).buffer,0,job),/Triangle chord bound/);
    const controller=new AbortController();controller.abort();await assert.rejects(V.correctStructureB3dm(C,grid,fixture().buffer,0,job,{signal:controller.signal}),/abort/i);
});

test('real build 140 skipped header evidence is admitted only to deferred vertex correction; collision stays incomplete',()=>{
    const evidence=require('../fixtures/vertical_reference/providers/swiss-structures-build140-20261211.json').experiment;
    assert.equal(evidence.skipped,570);assert.equal(evidence.corrected,2463);
    const exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});
    const uri=evidence.skippedSamples[0].uri,r=evidence.skippedSamples[0].region,url=evidence.skippedSamples[0].manifest;
    const root={boundingVolume:{region:r},geometricError:0,content:{uri}};
    const out=exp.rewrite({asset:{version:'1.0'},root},C.Matrix4.IDENTITY,url);
    assert.equal(out.root.extras.fpvStructureMeshCorrection,true);assert.equal(out.root.content.uri,uri);assert.equal(exp.stats.meshCandidates,1);assert.equal(exp.stats.quarantined,1);
    const at={longitude:(r[0]+r[2])/2*180/Math.PI,latitude:(r[1]+r[3])/2*180/Math.PI};assert.equal(exp.coverageAt(at),'quarantined');
    const scope=exp.meshScope(at);assert.equal(scope.local.notRequested,1);assert.equal(scope.global.notRequested,1);
    assert.equal(exp.meshScope({longitude:at.longitude+1,latitude:at.latitude}).local.notRequested,0);
    const resource=new C.Resource(new URL(uri,url).href);exp.finishMesh(resource,{vertices:3,maxBoundM:.03},null);
    assert.equal(exp.stats.meshAccepted,1);assert.equal(exp.stats.quarantined,0);assert.equal(exp.coverageAt(at),'not-resident');assert.equal(exp.meshScope(at).local.acceptedNotResident,1);
    const tile={_header:out.root,_contentResource:resource};exp.meshResidency(tile,true);assert.equal(exp.coverageAt(at),'not-quarantined');assert.equal(exp.meshScope(at).local.resident,1);
    exp.meshResidency(tile,false);assert.equal(exp.coverageAt(at),'not-resident');
    exp.finishMesh(resource,null,Error('invalid content'));assert.equal(exp.stats.meshAccepted,0);assert.equal(exp.stats.meshFailed,1);assert.equal(exp.coverageAt(at),'quarantined');
    // Unknown/new provider version cannot silently activate mesh fallback.
    const future=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});const rejected=future.rewrite({asset:{version:'1.0'},root},C.Matrix4.IDENTITY,url.replace('20260520','20270520'));assert.equal(rejected.root.content,undefined);
});

test('content factory never sees raw marked b3dm; unrelated tiles are unchanged and hooks are restored',async()=>{
    const calls=[],factory={externalTileset:()=>({}),b3dm:(...args)=>{calls.push(args);return Promise.resolve({loaded:true});},glb:()=>({plain:true})};
    const b3dm=factory.b3dm,glb=factory.glb,runtime={...C,Cesium3DTileContentFactory:factory,Cesium3DTileset:{async fromUrl(){return {_modelUpAxis:C.Axis.Y,_modelForwardAxis:C.Axis.X,destroy(){},isDestroyed:()=>false};}}};
    const loader=create(runtime),fixed=new ArrayBuffer(16),raw=new ArrayBuffer(32);let completed=0;
    const tileset=await loader.load('https://example.test/tileset.json',{},null,null,{prepareMesh:async()=>({buffer:fixed,vertices:3,maxBoundM:.03}),finishMesh:(_resource,result,error)=>{if(result&&!error)completed++;}});
    const marker={_header:{extras:{fpvStructureMeshCorrection:true}}};const resource=new C.Resource('https://example.test/a.b3dm');
    try{
        await factory.b3dm(tileset,marker,resource,raw,4);assert.equal(calls[0][3],fixed);assert.equal(calls[0][4],0);assert.equal(completed,1);
        await factory.b3dm(tileset,{},resource,raw,4);assert.equal(calls[1][3],raw);assert.equal(calls[1][4],4);
        assert.throws(()=>factory.glb(tileset,marker,resource,raw),/Unqualified/);assert.throws(()=>factory.b3dm({},marker,resource,raw),/Missing owner/);
    }finally{tileset.destroy();loader.dispose();}
    assert.equal(factory.b3dm,b3dm);assert.equal(factory.glb,glb);
});

test('partition retains marker only on real b3dm root, not synthetic JSON container; actual Cesium headers preserve it',async()=>{
    const tree={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:32,children:[{boundingVolume:{region},geometricError:16,extras:{fpvStructureMeshCorrection:true,source:'fixture'},content:{uri:'a.b3dm'},children:Array.from({length:8},(_,i)=>({boundingVolume:{region},geometricError:0,content:{uri:`${i}.b3dm`}}))}]}};
    const fragments=new Map(),base='https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/20260520/tileset.json';
    const out=await partition(tree,base,{maxNodes:4,makeUrl:json=>{const url='https://example.test/'+fragments.size+'.json';fragments.set(url,json);return url;}});
    const all=[out,...fragments.values()];let marked=0;
    for(const doc of all){const stack=[doc.root];while(stack.length){const n=stack.pop();if(n.extras?.fpvStructureMeshCorrection){marked++;assert.ok(n.content.uri.endsWith('/a.b3dm'));}stack.push(...(n.children??[]));}}
    assert.equal(marked,1);
    const tileset=new C.Cesium3DTileset({});tileset._basePath=base;
    try{const root=tileset.loadTileset(new C.Resource(base),{asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,extras:{fpvStructureMeshCorrection:true},content:{uri:'a.b3dm'}}});tileset._root=root;assert.equal(root._header.extras.fpvStructureMeshCorrection,true);}finally{tileset.destroy();}
});

test('offline replay CLI uses same vertex kernel and records byte hashes without changing the input',async()=>{
    const os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fpv-mesh-replay-'));
    try{
        const input=path.join(dir,'source.b3dm'),header=path.join(dir,'header.json'),output=path.join(dir,'out.b3dm'),report=path.join(dir,'report.json');
        const raw=Buffer.from(fixture().buffer),collision=path.join(dir,'out.fpc');fs.writeFileSync(input,raw);
        fs.writeFileSync(header,JSON.stringify({...job,manifest:'https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/20260520/tileset.json',uri:'6/1/0.b3dm'}));
        const args=['tool/data/correct_swiss_structure_mesh.cjs','--header',header,'--input',input,'--up-axis','Y','--output',output,'--report',report,'--collision-output',collision];
        const run=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(run.status,0,run.stderr);
        const meta=JSON.parse(fs.readFileSync(report));const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
        assert.equal(meta.sourceSha256,digest(raw));assert.equal(meta.outputSha256,digest(fs.readFileSync(output)));assert.equal(meta.productionApproved,false);assert.equal(meta.collision.productionApproved,false);assert.equal(meta.collision.sha256,digest(fs.readFileSync(collision)));assert.equal(meta.collision.frame,'tile-local-ENU');assert.equal(meta.collision.triangles,1);
        const result=await V.correctStructureB3dm(C,grid,raw.buffer,raw.byteOffset,job,{upAxis:'Y'});assert.deepEqual(fs.readFileSync(output),Buffer.from(result.buffer));assert.deepEqual(fs.readFileSync(input),raw);
        assert.equal(spawnSync(process.execPath,args,{encoding:'utf8'}).status,2,'Do not overwrite evidence');
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('identical deferred pinned content reuses a job; different bounds remain quarantined',()=>{
    const sample=require('../fixtures/vertical_reference/providers/swiss-structures-build140-20261211.json').experiment.skippedSamples[0];
    const {uri,region,manifest}=sample,exp=V.createStructuresExperiment(C,grid,{nationwide:true,meshCorrection:true});
    const make=region=>({asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri}}});
    const first=exp.rewrite(make(region),C.Matrix4.IDENTITY,manifest);
    const duplicate=exp.rewrite(make(region.slice()),C.Matrix4.IDENTITY,manifest);
    assert.equal(first.root.extras.fpvStructureMeshCorrection,true);
    assert.equal(duplicate.root.extras.fpvStructureMeshCorrection,true);
    assert.equal(exp.stats.meshCandidates,1);assert.equal(exp.stats.quarantined,1);assert.equal(exp.stats.meshJobReuses,1);
    const modified=region.slice();modified[4]-=1;
    const rejected=exp.rewrite(make(modified),C.Matrix4.IDENTITY,manifest);
    assert.equal(rejected.root.content,undefined);assert.equal(exp.stats.quarantined,2);
});
