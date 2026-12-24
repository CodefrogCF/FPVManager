'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js'),S=require('../../web/features/scenery/scenery_collision.js');
const {extract}=require('../../web/features/scene/structure_cpu_extract.js');
const {build}=require('../../tool/data/structure_cpu_bvh.cjs'),{inventory}=require('./support/structure_draco_fixture.cjs');
const dir=path.resolve(__dirname,'../fixtures/vertical_reference/meshes'),gridBytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin');
const grid=V.swissHeightGrid(gridBytes.buffer.slice(gridBytes.byteOffset,gridBytes.byteOffset+gridBytes.byteLength));
const digest=b=>crypto.createHash('sha256').update(Buffer.from(b)).digest('hex'),P=C.Cartesian3,M=C.Matrix4;
const entries=['manifest','batch-id-recovery-manifest','large-draco-manifest'].flatMap(name=>require(path.join(dir,name+'.json')).files);
const opts={yieldTask:()=>Promise.resolve()};
// Independently read the final render bytes (including its original RTC,
// accumulated source transform, glTF up axis, and nested node matrices).
function verifyRender(result,header){
    const b=Buffer.from(result.buffer),g=result.geometry,start=28+[12,16,20,24].reduce((n,i)=>n+b.readUInt32LE(i),0),ft=JSON.parse(b.subarray(28,28+b.readUInt32LE(12))),j=b.readUInt32LE(start+12),doc=JSON.parse(b.subarray(start+20,start+20+j)),binary=b.subarray(start+28+j);
    const base=M.multiply(M.multiply(M.unpack(header.sourceToEcef),M.fromTranslation(new P(...ft.RTC_CENTER)),new M()),header.gltfUpAxis==='Y'?C.Axis.Y_UP_TO_Z_UP:M.IDENTITY,new M()),frame=M.unpack(g.enuToEcef);
    let vertex=0,triangle=0,maxError=0;
    function read(i,k,c=0){const a=doc.accessors[i],v=doc.bufferViews[a.bufferView],size={5121:1,5123:2,5125:4,5126:4}[a.componentType],width=a.type==='VEC3'?3:1,offset=(v.byteOffset??0)+(a.byteOffset??0)+k*(v.byteStride??size*width)+c*size;return a.componentType===5126?binary.readFloatLE(offset):size===1?binary.readUInt8(offset):size===2?binary.readUInt16LE(offset):binary.readUInt32LE(offset);}
    function walk(i,parent){const n=doc.nodes[i],local=n.matrix?M.unpack(n.matrix):M.fromTranslationQuaternionRotationScale(new P(...(n.translation??[0,0,0])),new C.Quaternion(...(n.rotation??[0,0,0,1])),new P(...(n.scale??[1,1,1]))),world=M.multiply(parent,local,new M());
        if(n.mesh!==undefined)for(const p of doc.meshes[n.mesh].primitives){const a=p.attributes.POSITION,count=doc.accessors[a].count;
            for(let k=0;k<count;k++){const xyz=M.multiplyByPoint(world,new P(read(a,k,0),read(a,k,1),read(a,k,2)),new P()),cpu=M.multiplyByPoint(frame,new P(...g.positions.subarray((vertex+k)*3,(vertex+k)*3+3)),new P());maxError=Math.max(maxError,P.distance(xyz,cpu));}
            const length=p.indices===undefined?count:doc.accessors[p.indices].count;
            for(let k=0;k<length;k++)assert.equal(g.indices[triangle++],vertex+(p.indices===undefined?k:read(p.indices,k)));
            vertex+=count;
        }for(const c of n.children??[])walk(c,world);
    }
    for(const n of doc.scenes[0].nodes)walk(n,base);
    assert.equal(vertex,result.vertices);assert.equal(triangle,result.triangles*3);assert.ok(maxError<=g.maxCollisionEncodingM+1e-8);return maxError;
}
function rayThroughFace(mesh){
    for(let i=0;i<mesh.triangleCount;i++){
        const [a,b,c]=[0,1,2].map(j=>new P(...mesh.vertices.subarray(mesh.indices[3*i+j]*3,mesh.indices[3*i+j]*3+3)));
        const normal=P.cross(P.subtract(b,a,new P()),P.subtract(c,a,new P()),new P());if(P.magnitude(normal)<.01)continue;
        P.normalize(normal,normal);const mid=P.divideByScalar(P.add(P.add(a,b,new P()),c,new P()),3,new P()),offset=P.multiplyByScalar(normal,.1,new P());
        return [P.pack(P.add(mid,offset,new P()),[]),P.pack(P.subtract(mid,offset,new P()),[])];
    }throw Error('Missing non-degenerate face');
}
for(const entry of entries)test('native CPU pilot matches final render bytes, sweep and RF: '+entry.file,{timeout:60000},async()=>{
    const source=fs.readFileSync(path.join(dir,entry.file)),uri=entry.sourceUrl??new URL(entry.uri,entry.manifest).href,header=inventory.files.find(x=>x.uri===uri);
    assert.ok(header);assert.equal(digest(source),entry.sourceSha256??entry.sha256);
    const start=performance.now(),result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{...opts,upAxis:header.gltfUpAxis,captureGeometry:true}),captureMs=performance.now()-start;
    const renderOnly=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{...opts,upAxis:header.gltfUpAxis});
    assert.equal(renderOnly.geometry,undefined);assert.equal(digest(result.buffer),digest(renderOnly.buffer));
    assert.equal(result.geometry.anchor.reference,'wgs84Ellipsoid');const maxError=verifyRender(result,header);
    assert.ok(result.maxEncodingM+result.geometry.maxCollisionEncodingM<=.02);assert.ok(result.maxBoundM+result.geometry.maxCollisionEncodingM<=.1);
    const sourceMeta={sourceToEcef:header.sourceToEcef,upAxis:header.gltfUpAxis,enuToEcef:result.geometry.enuToEcef,ecefToEnu:M.pack(M.inverseTransformation(M.unpack(result.geometry.enuToEcef),new M()),[]),vertices:result.vertices,triangles:result.triangles,maxEncodingM:result.maxEncodingM,maxBoundM:result.maxBoundM};
    const runtime=extract(renderOnly.buffer,sourceMeta);
    assert.deepEqual(runtime.indices,result.geometry.indices);
    let workerDifference=0;for(let i=0;i<runtime.positions.length;i+=3)workerDifference=Math.max(workerDifference,Math.hypot(...[0,1,2].map(j=>runtime.positions[i+j]-result.geometry.positions[i+j])));
    assert.ok(workerDifference<=.001, 'Worker extraction agrees with offline capture: '+workerDifference);
    assert.ok(runtime.maxCollisionEncodingM+result.maxEncodingM<=.02);
    assert.ok(runtime.maxCollisionEncodingM+result.maxBoundM<=.1);
    const t0=performance.now(),bvh=build(result.geometry),mesh=S.parse(bvh.buffer),buildMs=performance.now()-t0;
    assert.equal(mesh.triangleCount,result.triangles);assert.equal(mesh.vertices.length/3,result.vertices);assert.deepEqual(mesh.vertices,result.geometry.positions);
    assert.equal(new Set(bvh.sourceTriangleOrder).size,result.triangles);
    for(let i=0;i<bvh.sourceTriangleOrder.length;i++)for(let j=0;j<3;j++)assert.equal(mesh.indices[3*i+j],result.geometry.indices[3*bvh.sourceTriangleOrder[i]+j]);
    assert.equal(digest(build(result.geometry).buffer),digest(bvh.buffer));
    const [p,q]=rayThroughFace(mesh),flat={...mesh,bounds:mesh.bounds.subarray(0,6),children:new Int32Array([-1,mesh.triangleCount])};
    const sweep=S.sweep(mesh,p,q,.001),flatSweep=S.sweep(flat,p,q,.001);assert.ok(sweep&&flatSweep);assert.ok(Math.abs(sweep.fraction-flatSweep.fraction)<=2/65536);
    for(const f of [868,5800]){
        const a=S.rfTrace(mesh,p,q,1,f,.6,{nodes:1e6,triangles:1e6}),b=S.rfTrace(flat,p,q,1,f,.6,{nodes:1e6,triangles:1e6});
        assert.equal(a.complete,true);assert.equal(b.complete,true);assert.ok(a.hits.length>0);assert.equal(a.fresnel,b.fresnel);assert.deepEqual(a.hits.map(h=>h.fraction),b.hits.map(h=>h.fraction));
    }
    console.log('CPU_PILOT '+JSON.stringify({file:entry.file,sourceSha256:digest(source),renderSha256:digest(result.buffer),collisionSha256:digest(bvh.buffer),vertices:result.vertices,triangles:result.triangles,nodes:bvh.nodes,bytes:bvh.buffer.byteLength,maxRenderToCollisionM:maxError,workerDifference,maxCombinedChordBoundM:result.maxBoundM+result.geometry.maxCollisionEncodingM,maxCombinedPositionEncodingM:result.maxEncodingM+result.geometry.maxCollisionEncodingM,captureMs,buildMs,productionApproved:false}));
});
test('native CPU BVH rejects malformed and over-budget geometry',()=>{
    const ok={positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2])};
    assert.equal(S.parse(build(ok).buffer).triangleCount,1);
    assert.throws(()=>build({...ok,indices:new Uint32Array([0,1,3])}),/index/);
    assert.throws(()=>build({...ok,positions:new Float32Array([NaN,0,0,1,0,0,0,1,0])}),/vertex/);
    assert.throws(()=>build({...ok,indices:new Uint32Array(600003)}),/budget/);
});

test('large header geometry partitions into bounded complete FPC1 subtrees',()=>{
    const positions=new Float32Array([0,0,0,1,0,0,0,1,0,10,0,0,11,0,0,10,1,0]);
    const count=200001,indices=new Uint32Array(count*3);
    for(let i=0;i<count;i++){const base=i%2*3;indices.set([base,base+1,base+2],i*3);}
    assert.throws(()=>build({positions,indices}),/budget/);
    const result=build({positions,indices},400000),mesh=S.parse(result.buffer);
    assert.ok(result.segments>1);assert.equal(mesh.triangleCount,count);
    assert.equal(new Set(result.sourceTriangleOrder).size,count);
    for(let i=0;i<count;i++){const k=result.sourceTriangleOrder[i];assert.equal(mesh.indices[3*i],indices[3*k]);}
    assert.ok(S.sweep(mesh,[.2,.2,-1],[.2,.2,1],.01));
    const stats={},budget={positiveOnly:true,now:()=>0,deadline:1,nodes:1024,triangles:256};
    assert.ok(S.sweep(mesh,[.2,.2,-1],[.2,.2,1],.01,'double',stats,budget));
    assert.ok(stats.partitionRootsTested>0);assert.ok(stats.partitionRootsSelected<stats.partitionRootsTested);
    const stopped={};assert.equal(S.sweep(mesh,[.2,.2,-1],[.2,.2,1],.01,'double',stopped,{...budget,nodes:0}),null);assert.equal(stopped.incomplete,true);
    assert.deepEqual(result.sourceTriangleOrder,build({positions,indices},400000).sourceTriangleOrder);
});

test('median-selection BVH preserves exact Build 194 FPC1 bytes including leaf order and segmented trees',()=>{
    function fixture(t,kind){
        let r=0x5391cbb1;
        const rng=()=>{r=(Math.imul(r,1664525)+1013904223)>>>0;return r/4294967296;};
        const v=Math.min(600000,Math.max(3,Math.floor(t*1.1))),positions=new Float32Array(v*3),indices=new Uint32Array(t*3);
        for(let i=0;i<v;i++){
            const x=kind==='tie'?i%3:kind==='sorted'?i/v*1000:Math.floor(rng()*2000)/4;
            positions.set([x,kind==='tie'?0:Math.floor(rng()*800)/4,kind==='tie'?0:Math.floor(rng()*100)/4],3*i);
        }
        for(let i=0;i<t;i++){
            const a=kind==='sorted'?i%v:Math.floor(rng()*v);indices.set([a,(a+1)%v,(a+2)%v],3*i);
        }
        return {positions,indices};
    }
    // Digests are generated once with the pre-optimization full-sort builder,
    // not from the code under test. The complete buffer covers vertex bytes,
    // triangle ordering (hence contact IDs), node bounds and child offsets.
    const expected=[
        [1,'tie','a859229878429643bbae2671b9bbe5faf1d7ba2ed80fbd7009316aba199745ed'],
        [17,'tie','6502c899778a15d64da698e22d25d44aad11b2ff49ca881529de5914f0b865aa'],
        [63,'random','d4bdd1e9dc2c2fdcd33d5bc88be40c95b48c235f900745fae42cea87cdf89792'],
        [65,'random','5f5aa8bb8bf6b003767149c827176f21972cad94a1e13eba9cea3a4c48dc7814'],
        [1001,'sorted','4827ef93047318a683a9ad271b964dfc909533410903fefd722f0a5158531b99'],
        [42028,'random','10d95ea46ed608f4586179c2b9cebcfcaaabc973da917fa35948cbd29d009570'],
        [42028,'tie','60ba05ba8ebf17d4d1f33b028af1ae9e0b4699fed28df0966a888c515f9ca5e3'],
        [100000,'sorted','820205fedc3f305db2353927ac23e51585a552c3c807eb5b48f718688fa220b1'],
        [210001,'random','242144c4ee743bec5d5bce16908d90d3921a15c49433e70bd5fa1f84c3ed552f'],
    ];
    for(const [n,kind,hash] of expected){
        const g=fixture(n,kind),result=build(g,n>200000?400000:200000);
        assert.equal(digest(result.buffer),hash,`${n} ${kind}`);
        assert.equal(new Set(result.sourceTriangleOrder).size,n);
    }
});
