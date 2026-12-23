'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Cesium=require('../../web/cesium/index.cjs');
const B=require('../../web/features/infrastructure/obstacle_batches.js');
const Models=require('../../web/features/infrastructure/obstacle_models.js');
function harness(){
    const preUpdate=new Cesium.Event(),primitives=new Cesium.PrimitiveCollection(),frameState={commandList:[]};
    class FakePrimitive{
        constructor(opts){Object.assign(this,opts);this.ready=false;this.attributes=new Map(opts.geometryInstances.map(i=>[i.id,{show:i.attributes.show.value}]));}
        update(frame){if(this.fail)throw Error('GPU failure');this.ready=true;frame.commandList.push({owner:this});}
        getGeometryInstanceAttributes(id){return this.attributes.get(id);}
        isDestroyed(){return !!this.destroyed;}destroy(){this.destroyed=true;}
    }
    class FakePolylineCollection{
        constructor(){this.lines=[];}add(o){const item={...o,show:true};this.lines.push(item);return item;}
        update(frame){frame.commandList.push({owner:this});}isDestroyed(){return !!this.destroyed;}destroy(){this.destroyed=true;}
    }
    const C={...Cesium,Primitive:FakePrimitive,PolylineCollection:FakePolylineCollection,Material:{fromType:(type,uniforms)=>({type,uniforms})}};
    const scene={preUpdate,primitives,frameState,requestRender(){}};
    const source=new C.CustomDataSource();
    function frame(){frameState.commandList=[];preUpdate.raiseEvent();primitives.update(frameState);}
    function settle(n=25){for(let i=0;i<n;i++)frame();}
    function add(models,id,lon=8.4,lat=46.7,agl=20){const base=C.Cartesian3.fromDegrees(lon,lat,500);
        const marker=source.entities.add({position:base,point:{pixelSize:7}}),stem=source.entities.add({polyline:{positions:[base,base]}});
        const entity=models.add('TRANSMISSION_LINE',agl,base,source,marker,stem,{},[lon,lat],id);entity.show=true;return {entity,marker,stem};}
    return {C,scene,viewer:{scene},source,frame,settle,add,primitives};
}

test('generated batch templates exactly retain original GLB position, normal and index buffers',()=>{
    const directory=path.join(__dirname,'../../web/models/obstacles');
    for(const filename of fs.readdirSync(directory).filter(n=>n.endsWith('.glb'))){
        const raw=fs.readFileSync(path.join(directory,filename)),len=raw.readUInt32LE(12),g=JSON.parse(raw.subarray(20,20+len)),bin=raw.subarray(28+len);
        const t=B.template('models/obstacles/'+filename),p=g.meshes[0].primitives[0];
        for(const [name,index] of [['positions',p.attributes.POSITION],['normals',p.attributes.NORMAL],['indices',p.indices]]){
            const a=g.accessors[index],v=g.bufferViews[a.bufferView],start=(v.byteOffset??0)+(a.byteOffset??0);
            assert.deepEqual(Buffer.from(t[name].buffer),bin.subarray(start,start+t[name].byteLength));
        }
        assert.deepEqual(t.color,g.materials[p.material].pbrMetallicRoughness.baseColorFactor);
        const geom=B.geometry(Cesium,t);assert.equal(geom.indices.length,t.indices.length);assert.equal(geom.attributes.normal.values.length,t.normals.length);
        geom.indices[0]=65535;assert.notEqual(t.indices[0],65535,'pipeline mutation cannot damage shared template');
    }
});

test('batch world transform matches Cesium glTF axis correction and surveyed AGL',()=>{
    const C=Cesium,base=C.Cartesian3.fromDegrees(8.4,46.7,500),agl=123.5;
    const m=B.modelMatrix(C,base,agl),legacy=C.Matrix4.multiplyByUniformScale(C.Matrix4.multiply(C.Transforms.eastNorthUpToFixedFrame(base),
        C.ModelUtility.getAxisCorrectionMatrix(C.Axis.Y,C.Axis.Z,new C.Matrix4()),new C.Matrix4()),agl,new C.Matrix4());
    assert.ok(C.Matrix4.equals(m,legacy));
    const top=C.Matrix4.multiplyByPoint(m,new C.Cartesian3(0,1,0),new C.Cartesian3());
    assert.ok(Math.abs(C.Cartographic.fromCartesian(top).height-623.5)<1e-6);
});

test('spatial partitions are deterministic, bounded and independent of input order',()=>{
    const items=Array.from({length:160},(_,i)=>({id:`id${i}`,key:`source${i}`,cell:i<120?'a':'b',vertices:1584}));
    const a=B.partition(items),b=B.partition([...items].reverse());assert.deepEqual(a,b);
    assert.equal([...a.values()].flat().length,160);
    for(const chunk of a.values()){assert.ok(chunk.length<=48);assert.ok(chunk.reduce((sum,i)=>sum+i.vertices,0)<=60000);}
});

test('model batch retains fallback until ready, preserves unchanged chunks, picks by original entity and releases resources',()=>{
    const h=harness(),models=Models.create(h.C,h.viewer),time=h.C.JulianDate.now();models.setDiagnosticsEnabled(true);
    const a=h.add(models,'a'),b=h.add(models,'b',8.4001),far=h.add(models,'far',8.8);
    const ids=new Set([a,b,far].map(x=>x.entity.id));models.sync(ids);h.frame();
    assert.equal(a.marker.point.distanceDisplayCondition?.getValue(time)?.near??0,0);
    assert.equal(h.scene.frameState.commandList.length,0,'pending commands are not published');h.settle();
    let d=models.diagnostics(ids);assert.equal(d.ready,3);assert.equal(d.primitives,2);assert.equal(d.instances,3);
    assert.equal(a.entity.model.show.getValue(time),false);assert.equal(a.marker.point.distanceDisplayCondition.getValue(time).near,6000);
    const commands=h.scene.frameState.commandList;assert.ok(commands.some(c=>c.owner.geometryInstances.some(i=>i.id===a.entity)));
    const previous=commands.map(c=>c.owner),farPrimitive=previous.find(p=>p.geometryInstances.some(i=>i.id===far.entity));
    models.sync(ids);h.settle();assert.equal(models.diagnostics(ids).chunkBuilds,2);assert.deepEqual(h.scene.frameState.commandList.map(c=>c.owner),previous);
    models.remove(b.entity);ids.delete(b.entity.id);models.sync(ids);h.frame();
    assert.equal(a.marker.point.distanceDisplayCondition.getValue(time).near,6000,'unchanged instance stays published during replacement');
    assert.equal(previous.find(p=>p.geometryInstances.some(i=>i.id===b.entity)).getGeometryInstanceAttributes(b.entity).show[0],0);
    h.settle();d=models.diagnostics(ids);assert.equal(d.ready,2);assert.equal(d.chunkBuilds,3);assert.ok(h.scene.frameState.commandList.some(c=>c.owner===farPrimitive));
    a.entity.position=h.C.Cartesian3.fromDegrees(8.4,46.7,520);models.sync(ids);assert.equal(a.marker.point.distanceDisplayCondition.getValue(time).near,0);
    h.settle();assert.equal(a.marker.point.distanceDisplayCondition.getValue(time).near,6000);
    models.dispose();assert.equal(h.primitives.length,0);assert.equal(h.scene.preUpdate.numberOfListeners,0);
});

test('failed pending model batch restores legacy model path and does not publish stale commands',()=>{
    const h=harness(),models=Models.create(h.C,h.viewer),a=h.add(models,'a'),time=h.C.JulianDate.now();models.setDiagnosticsEnabled(true);
    models.sync(new Set([a.entity.id]));h.frame();
    // Promote the fake primitive, then simulate a renderer failure.
    h.frame();h.scene.frameState.commandList[0].owner.fail=true;h.frame();h.frame();
    assert.equal(a.entity.model.show.getValue(time),true);assert.equal(a.marker.point.distanceDisplayCondition.getValue(time).near,0);
    assert.equal(models.diagnostics().chunkFailures,1);assert.equal(h.primitives.length,0);
    models.dispose();assert.equal(h.scene.preUpdate.numberOfListeners,0);
});

test('compatible cable polylines are grouped without changing their vertices or pick identity',()=>{
    const h=harness(),C=h.C,time=C.JulianDate.now(),ready=[],fallback=[];
    const batches=B.create(C,h.viewer,{kind:'line',onReady:i=>ready.push(i.entity),onFallback:i=>fallback.push(i.entity)});batches.setDiagnosticsEnabled(true);
    const positions=[C.Cartesian3.fromDegrees(8.4,46.7,500),C.Cartesian3.fromDegrees(8.401,46.7,510)];
    const entities=Array.from({length:5},()=>h.source.entities.add({polyline:{positions,width:3,material:C.Color.RED,arcType:C.ArcType.NONE}}));
    batches.reconcile(entities.map(e=>B.lineItem(e,time)));h.settle();assert.equal(batches.diagnostics().primitives,1);assert.equal(ready.length,5);
    const primitive=h.scene.frameState.commandList[0].owner;assert.deepEqual(primitive.lines.find(l=>l.id===entities[0]).positions,positions);assert.equal(primitive.lines.find(l=>l.id===entities[0]).id,entities[0]);
    batches.reconcile(entities.slice(1).map(e=>B.lineItem(e,time)));assert.equal(primitive.lines.find(l=>l.id===entities[0]).show,false);assert.ok(fallback.includes(entities[0]));h.settle();
    assert.equal(batches.diagnostics().instances,4);batches.reconcile([]);assert.equal(h.primitives.length,0);batches.dispose();
});

test('actual Cesium geometry pipeline combines batch templates without losing triangle topology',()=>{
    const C=Cesium,items=[8.4,8.4001].map((lon,i)=>{
        const t=B.template('models/obstacles/power-pylon.glb');
        return new C.GeometryInstance({id:'pylon'+i,geometry:B.geometry(C,t),modelMatrix:B.modelMatrix(C,C.Cartesian3.fromDegrees(lon,46.7,500),20)});
    });
    const expected=items.reduce((sum,i)=>sum+i.geometry.indices.length,0);
    const output=C.PrimitivePipeline.combineGeometry({instances:items,ellipsoid:C.Ellipsoid.WGS84,
        projection:new C.GeographicProjection(),elementIndexUintSupported:true,scene3DOnly:true,
        vertexCacheOptimize:false,compressVertices:true,modelMatrix:C.Matrix4.clone(C.Matrix4.IDENTITY),createPickOffsets:true});
    assert.equal(output.geometries.length,1);
    assert.equal(output.geometries[0].indices.length,expected);
    assert.equal(output.boundingSpheres.length,2);
    assert.ok(output.geometries[0].attributes.batchId);
});

test('superseded pending batch cannot publish removed members',()=>{
    const h=harness(),models=Models.create(h.C,h.viewer),a=h.add(models,'a'),b=h.add(models,'b',8.4001);
    models.setDiagnosticsEnabled(true);models.sync(new Set([a.entity.id,b.entity.id]));h.frame();
    models.remove(a.entity);models.sync(new Set([b.entity.id]));h.settle();
    const d=models.diagnostics();assert.equal(d.ready,1);assert.equal(d.instances,1);assert.equal(d.primitives,1);
    assert.ok(h.scene.frameState.commandList.every(c=>c.owner.geometryInstances.every(i=>i.id!==a.entity)));
    models.dispose();
});

test('visual templates reduce original topology where suitable, retain every axis extent and do not mutate source buffers',()=>{
    let source=0,medium=0,far=0;
    for(const name of fs.readdirSync(path.join(__dirname,'../../web/models/obstacles')).filter(n=>n.endsWith('.glb'))){
        const t=B.template('models/obstacles/'+name),original=Buffer.from(t.positions.buffer.slice(0));
        const bounds=p=>[0,1,2].flatMap(k=>{const values=[];for(let i=k;i<p.length;i+=3)values.push(p[i]);return [Math.min(...values),Math.max(...values)];});
        const m=B.visualTemplate(t,1),f=B.visualTemplate(t,2);
        for(const v of [m,f]){assert.deepEqual(bounds(v.positions),bounds(t.positions));assert.ok(v.indices.every(i=>i<v.positions.length/3));assert.ok(v.normals.every(Number.isFinite));}
        assert.ok(m.indices.length<=t.indices.length);assert.ok(f.indices.length<=m.indices.length);
        assert.deepEqual(Buffer.from(t.positions.buffer),original);source+=t.indices.length;medium+=m.indices.length;far+=f.indices.length;
    }
    assert.ok(medium<source*.75);assert.ok(far<source*.60);
});

test('LOD has near-field protection, projected-size promotion and hysteresis',()=>{
    assert.equal(B.selectLod(299,0,2),0);assert.equal(B.selectLod(5000,40,2),0);
    assert.equal(B.selectLod(1400,8,1),1);assert.equal(B.selectLod(1400,8,2),2);
    assert.equal(B.selectLod(900,3,2),1);assert.equal(B.selectLod(3000,11,1),1);
    assert.equal(B.selectLod(3000,11,2),2);assert.equal(B.selectLod(NaN,0,2),0);
});

test('full original CPU obstacle collision is invariant across visual LOD and pending GPU replacement',()=>{
    const h=harness(),C=h.C;let clock=0;
    h.viewer.camera={positionWC:C.Cartesian3.fromDegrees(8.45,46.7,600),frustum:{fovy:1}};h.scene.drawingBufferHeight=369;
    const models=Models.create(C,h.viewer,{now:()=>clock}),a=h.add(models,'a');models.setDiagnosticsEnabled(true);
    const ids=new Set([a.entity.id]),base=a.entity.position.getValue(C.JulianDate.now()),t=B.template('models/obstacles/power-pylon.glb');
    const local=new C.Cartesian3(...t.positions.subarray(0,3));
    const point=C.Cartographic.fromCartesian(C.Matrix4.multiplyByPoint(B.modelMatrix(C,base,20),local,new C.Cartesian3()));
    const contact={longitude:C.Math.toDegrees(point.longitude),latitude:C.Math.toDegrees(point.latitude),height:point.height};
    const clear={...contact,height:contact.height+100};
    assert.equal(models.requiresRenderedFallback(),true,'unpublished physical data fails open');
    models.sync(ids);assert.equal(models.requiresRenderedFallback(),false,'all models have the same CPU-indexed geometry excluded from depth');assert.equal(models.collision(contact,contact),true,'physical collision exists before a GPU batch');assert.equal(models.collision(clear,clear),false);
    const revision=models.collisionRevision();assert.ok(models.exclusions().includes(a.entity));
    h.settle();let d=models.diagnostics();assert.equal(d.lodFar,1);assert.equal(d.physical.triangles,t.indices.length/3);assert.ok(d.triangles<d.physical.triangles);assert.equal(d.physical.builds,1);
    const originalPrimitive=h.scene.frameState.commandList[0].owner;assert.ok(models.exclusions().includes(originalPrimitive));
    h.viewer.camera.positionWC=C.Cartesian3.fromDegrees(8.4,46.7,550);clock+=2500;h.frame();
    assert.equal(models.collisionRevision(),revision);assert.equal(models.collision(contact,contact),true);
    assert.equal(a.marker.point.distanceDisplayCondition.getValue(C.JulianDate.now()).near,6000,'old visual remains until new geometry is ready');
    h.settle();d=models.diagnostics();assert.equal(d.lodFull,1);assert.equal(d.triangles,t.indices.length/3);assert.equal(d.physical.builds,1);
    assert.equal(models.collision(contact,contact),true);assert.equal(models.collision(clear,clear),false);
    const builds=d.chunkBuilds;clock+=2500;h.settle();assert.equal(models.diagnostics().chunkBuilds,builds,'stationary camera does not rebuild');
    models.remove(a.entity);models.sync(new Set());assert.equal(models.requiresRenderedFallback(),false);assert.equal(models.collision(contact,contact),false);assert.equal(models.diagnostics().physical.objects,0);models.dispose();
});

test('visual LOD replacement preserves full mesh fallback and physical data on GPU failure',()=>{
    const h=harness(),C=h.C;let clock=0;h.viewer.camera={positionWC:C.Cartesian3.fromDegrees(8.45,46.7,600),frustum:{fovy:1}};h.scene.drawingBufferHeight=369;
    const models=Models.create(C,h.viewer,{now:()=>clock}),a=h.add(models,'a');models.setDiagnosticsEnabled(true);models.sync(new Set([a.entity.id]));h.settle();
    const revision=models.collisionRevision();h.scene.frameState.commandList[0].owner.fail=true;h.frame();h.frame();
    assert.equal(models.diagnostics().physical.objects,1);assert.equal(models.collisionRevision(),revision);assert.equal(a.entity.model.show.getValue(C.JulianDate.now()),true);models.dispose();
});

test('adaptive obstacle LOD recovers at a stationary camera without changing physical geometry',()=>{
    const h=harness(),C=h.C;let clock=0;
    h.viewer.camera={positionWC:C.Cartesian3.fromDegrees(8.423,46.7,560),frustum:{fovy:1}};h.scene.drawingBufferHeight=369;
    const models=Models.create(C,h.viewer,{now:()=>clock});models.setDiagnosticsEnabled(true);
    const a=h.add(models,'a',8.4,46.7,60),ids=new Set([a.entity.id]);models.sync(ids);h.settle();
    const initial=models.diagnostics(),revision=models.collisionRevision();assert.equal(initial.lodMedium,1);
    models.setAdaptivePressure(1);clock+=2500;h.settle();let d=models.diagnostics();
    assert.equal(d.lodFar,1);assert.ok(d.triangles<initial.triangles);assert.equal(d.physical.triangles,initial.physical.triangles);assert.equal(models.collisionRevision(),revision);
    const builds=d.chunkBuilds;models.setAdaptivePressure(1);clock+=2500;h.settle();assert.equal(models.diagnostics().chunkBuilds,builds);
    models.setAdaptivePressure(0);clock+=2500;h.settle();d=models.diagnostics();assert.equal(d.lodMedium,1);assert.equal(d.triangles,initial.triangles);assert.equal(models.collisionRevision(),revision);assert.equal(d.physical.builds,initial.physical.builds);
    models.dispose();
});

test('ultra-far templates retain source bounds, reduce geometry and never alter physical input',()=>{
 const files=fs.readdirSync(path.join(__dirname,'../../web/models/obstacles')).filter(n=>n.endsWith('.glb'));
 let far=0,ultra=0;const bounds=t=>[0,1,2].flatMap(k=>{const values=Array.from(t.positions).filter((_,i)=>i%3===k);return [Math.min(...values),Math.max(...values)];});
 for(const f of files){const t=B.template('models/obstacles/'+f),original=Buffer.from(t.positions.buffer).toString('base64');
  const v=B.visualTemplate(t,3);assert.ok(v.indices.length<=B.visualTemplate(t,2).indices.length);assert.deepEqual(bounds(v),bounds(t));assert.equal(Buffer.from(t.positions.buffer).toString('base64'),original);far+=B.visualTemplate(t,2).indices.length;ultra+=v.indices.length;}
 assert.ok(ultra<far);assert.equal(B.selectUltraLod(2999,1,2,2),false);assert.equal(B.selectUltraLod(3000,5,2,2),true);assert.equal(B.selectUltraLod(2300,6,3,2),true);assert.equal(B.selectUltraLod(2300,6,3,0),false);
});

test('adaptive ultra-far publication and recovery leave original collision index unchanged',()=>{
 const h=harness(),C=h.C;let clock=0;h.viewer.camera={positionWC:C.Cartesian3.fromDegrees(8.47,46.7,600),frustum:{fovy:1.5}};h.scene.drawingBufferHeight=369;
 const models=Models.create(C,h.viewer,{now:()=>clock});models.setDiagnosticsEnabled(true);
 const a=h.add(models,'ultra'),ids=new Set([a.entity.id]),t=B.template('models/obstacles/power-pylon.glb');
 const base=a.entity.position.getValue(C.JulianDate.now()),local=new C.Cartesian3(...t.positions.subarray(0,3)),point=C.Cartographic.fromCartesian(C.Matrix4.multiplyByPoint(B.modelMatrix(C,base,20),local,new C.Cartesian3()));
 const contact={longitude:C.Math.toDegrees(point.longitude),latitude:C.Math.toDegrees(point.latitude),height:point.height};
 models.sync(ids);h.settle();const rev=models.collisionRevision(),initial=models.diagnostics();assert.equal(initial.lodFar,1);assert.equal(models.collision(contact,contact),true);
 models.setAdaptivePressure(2);clock+=2500;h.settle();assert.equal(models.diagnostics().lodUltraFar,1);assert.ok(models.diagnostics().triangles<initial.triangles);assert.equal(models.collisionRevision(),rev);assert.equal(models.collision(contact,contact),true);
 models.setAdaptivePressure(0);clock+=2500;h.settle();assert.equal(models.diagnostics().lodFar,1);assert.equal(models.diagnostics().triangles,initial.triangles);assert.equal(models.collisionRevision(),rev);models.dispose();
});


test('far-ultra recovery reactivates cached geometry and invalidates cache on removal',()=>{
 const h=harness(),C=h.C;let clock=0;
 h.viewer.camera={positionWC:C.Cartesian3.fromDegrees(8.47,46.7,600),frustum:{fovy:1}};h.scene.drawingBufferHeight=369;
 const models=Models.create(C,h.viewer,{now:()=>clock});models.setDiagnosticsEnabled(true);
 const a=h.add(models,'reuse'),ids=new Set([a.entity.id]);models.sync(ids);h.settle();
 const initial=h.scene.frameState.commandList[0].owner;assert.equal(models.diagnostics().lodFar,1);
 models.setAdaptivePressure(2);clock+=2500;h.settle();assert.equal(models.diagnostics().lodUltraFar,1);
 const before=models.diagnostics();assert.ok(before.lodCachedChunks>0);
 assert.ok(!h.scene.frameState.commandList.some(c=>c.owner===initial),'parked batch emits no commands');
 models.setAdaptivePressure(0);clock+=2500;h.settle();
 assert.equal(models.diagnostics().lodCacheHits,1);assert.equal(models.diagnostics().chunkBuilds,before.chunkBuilds);
 assert.ok(h.scene.frameState.commandList.some(c=>c.owner===initial));
 models.remove(a.entity);models.sync(new Set());h.settle();assert.equal(models.diagnostics().lodCachedChunks,0);models.dispose();assert.equal(h.primitives.length,0);
});

test('incremental spatial partition preserves unaffected slots after removing a member',()=>{
 const items=Array.from({length:100},(_,i)=>({id:`id-${String(i).padStart(3,'0')}`,key:`id-${String(i).padStart(3,'0')}`,cell:'cell',vertices:100}));
 const before=B.partition(items,60000),after=B.partition([...items.slice(1),{id:'new',key:'new',cell:'cell',vertices:100}],60000,before);
 assert.equal(after.size,before.size);for(const key of ['cell/1','cell/2'])assert.deepEqual(after.get(key),before.get(key));
 assert.ok(after.get('cell/0').some(i=>i.id==='new'));assert.ok(!after.get('cell/0').some(i=>i.id==='id-000'));
});

test('physical obstacle index keeps unchanged records on population changes',()=>{
 const h=harness(),models=Models.create(h.C,h.viewer);models.setDiagnosticsEnabled(true);
 const a=h.add(models,'a'),b=h.add(models,'b');models.sync(new Set([a.entity.id,b.entity.id]));h.settle();
 const before=models.diagnostics().physical;assert.equal(before.objects,2);
 models.remove(b.entity);models.sync(new Set([a.entity.id]));h.settle();const after=models.diagnostics().physical;
 assert.equal(after.objects,1);assert.equal(after.builds,before.builds);assert.ok(after.reusedRecords>before.reusedRecords);models.dispose();
});

test('desktop model pipeline admits at most two pending chunks and no premature commands',()=>{
    const h=harness(),original=h.C.Primitive.prototype.update;let release=false;
    h.C.Primitive.prototype.update=function(frame){if(release)original.call(this,frame);};
    const models=Models.create(h.C,h.viewer,{maxPending:2});models.setDiagnosticsEnabled(true);
    try{
        const ids=new Set([h.add(models,'a',8.4),h.add(models,'b',8.8),h.add(models,'c',9.2)].map(x=>x.entity.id));models.sync(ids);
        h.frame();assert.equal(models.diagnostics(ids).pendingChunks,1);h.frame();assert.equal(models.diagnostics(ids).pendingChunks,2);
        h.frame();assert.equal(models.diagnostics(ids).pendingChunks,2);assert.equal(h.scene.frameState.commandList.length,0);
        release=true;h.settle();assert.equal(models.diagnostics(ids).ready,3);
    }finally{models.dispose();}
});

test('three desktop slots still admit only one model chunk per frame',()=>{
    const h=harness(),original=h.C.Primitive.prototype.update;
    const models=Models.create(h.C,h.viewer,{maxPending:3});models.setDiagnosticsEnabled(true);
    try{
        h.C.Primitive.prototype.update=()=>{};
        const ids=new Set([8,8.4,8.8,9.2].map((lon,i)=>h.add(models,'slot'+i,lon).entity.id));
        models.sync(ids);
        for(const count of [1,2,3,3]){
            h.frame();assert.equal(models.diagnostics(ids).pendingChunks,count);
            assert.equal(h.scene.frameState.commandList.length,0);
        }
        h.C.Primitive.prototype.update=original;
        h.settle();assert.equal(models.diagnostics(ids).readyEligible,4);
    }finally{h.C.Primitive.prototype.update=original;models.dispose();}
});

test('rendered obstacle fallback stays enabled until every model has committed CPU coverage',()=>{
    const h=harness(),C=h.C,models=Models.create(C,h.viewer);
    try{
        const a=h.add(models,'a'),b=h.add(models,'b');
        const ids=new Set([a.entity.id]);
        models.sync(ids);
        assert.equal(models.requiresRenderedFallback(),true,'an unindexed entry prevents global suppression');
        ids.add(b.entity.id);models.sync(ids);
        assert.equal(models.requiresRenderedFallback(),false);
        const c=h.add(models,'c');
        assert.equal(models.requiresRenderedFallback(),true,'new entry invalidates coverage');
        models.sync(ids);
        assert.equal(models.requiresRenderedFallback(),true,'unchanged active IDs cannot certify missing geometry');
        models.remove(c.entity);models.sync(ids);
        assert.equal(models.requiresRenderedFallback(),false);
    }finally{models.dispose();}
});
