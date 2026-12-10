'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../web/cesium/index.cjs');
const A=require('../../web/features/scenery/scenery_alignment.js');
const Collision=require('../../web/features/scenery/scenery_collision.js');
const M=require('../../web/features/scenery/scenery_editor_math.js');
const Manager=require('../../web/features/scenery/scenery_manager.js');
const fixture=require('../fixtures/scenery/survey_positioning_reference.json');
const pose=a=>({longitude:a.longitude,latitude:a.latitude,ellipsoidHeightM:a.heightM,
    rotationDeg:0,pitchDeg:0,rollDeg:0,scale:1,opacity:1,surveyEnu:true});
const xyz=v=>new C.Cartesian3(...v);
const close=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`);
for(const [i,entry] of fixture.cases.entries())test(`survey reference ${i}: Cesium GLB and FPC match independent PROJ coordinates`,()=>{
    const a=pose(entry.anchor),matrix=A.modelMatrix(C,a),frame=Collision.transform(a);
    // Use the actual pinned Cesium model axis correction, not a simulated axis swap.
    const axis=C.ModelUtility.getAxisCorrectionMatrix(C.Axis.Y,C.Axis.Z,new C.Matrix4());
    const points=entry.points.map(p=>{
        const enu=C.Matrix4.multiplyByPoint(axis,xyz(p.glb),new C.Cartesian3());
        assert.deepEqual([enu.x,enu.y,enu.z],p.enu);
        const world=C.Matrix4.multiplyByPoint(matrix,enu,new C.Cartesian3());
        close(C.Cartesian3.distance(world,xyz(p.ecef)),0,1e-6);
        const [longitude,latitude,height]=p.geographic;
        frame.local({longitude,latitude,height}).forEach((n,j)=>close(n,p.enu[j],1e-5));
        const local=M.local(C,a,world);
        [local.x,local.y,local.z].forEach((n,j)=>close(n,p.enu[j],1e-6));
        return world;
    });
    // Preserve independent known lengths with non-zero local origin offsets.
    [10,20,6].forEach((n,j)=>close(C.Cartesian3.distance(points[1],points[j+2]),n,1e-6));
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let mask=0;mask<8;mask++){
        const corner=entry.localBounds.slice(0,3).map((v,j)=>mask&(1<<j)?entry.localBounds[j+3]:v);
        const w=C.Matrix4.multiplyByPoint(matrix,xyz(corner),new C.Cartesian3());
        [w.x,w.y,w.z].forEach((n,j)=>{min[j]=Math.min(min[j],n);max[j]=Math.max(max[j],n);});
    }
    min.forEach((n,j)=>close(n,entry.minimum[j],1e-6));max.forEach((n,j)=>close(n,entry.maximum[j],1e-6));
});
const anchor=fixture.cases[1].anchor;
function item(){return {id:'survey-test',name:'Survey test',author:'Tests',license:'CC0',enabled:true,
    heightDatum:'WGS84 ellipsoid',alignment:pose(anchor),heightAlignmentMode:'fixed',
    requireGroundCalibration:false,heightOffsetM:0,bkgHeightOffsetM:0,physicalCollisionsEnabled:false,
    assets:[{kind:'glb',path:'synthetic.glb'}],loadRadiusM:1000,unloadRadiusM:2000,
    surveyPositioning:{anchor,localFrame:'ENU_METRES',sourceReference:{horizontalCrs:'EPSG:4979',verticalDatum:'WGS84 ellipsoid'},accuracy:{method:'unverified'}}};}
const catalog=(...sceneries)=>({schemaVersion:1,sceneries,unavailable:[]});
const flush=()=>new Promise(r=>setImmediate(r));
test('absolute survey remains fixed through regional provider switch, unknown terrain and preview cancellation',async()=>{
    let provider={id:'standard'},regional=false,sampled=0;const models=[];
    const viewer={scene:{primitives:{add:m=>models.push(m),remove:m=>models.splice(models.indexOf(m),1)},preUpdate:new C.Event(),requestRender(){}},cesiumWidget:{creditDisplay:{addStaticCredit(){},removeStaticCredit(){}}}};
    const manager=Manager.create(C,viewer,{fetchCatalog:async()=>catalog(item()),position:()=>({...anchor,height:anchor.heightM+100}),
        terrainKey:()=>provider,regionalHeightMode:()=>regional,sampleGround:async()=>{sampled++;return 0;},modelFactory:async()=>({ready:true,destroy(){}})});
    try{
        await manager.initialize();await flush();manager.tick(true);await flush();
        const original=manager.snapshot()[0].effectiveAlignment;
        assert.equal(manager.snapshot()[0].surveyPositioning.state,'original');
        const matrix=C.Matrix4.clone(models[0].modelMatrix);
        for(const p of [null,{id:'BKG'},{id:'ellipsoid'},{id:'Swiss'}]){
            provider=p;regional=p?.id==='BKG';manager.tick(true);await flush();
            assert.deepEqual(manager.snapshot()[0].effectiveAlignment,original);
            assert.ok(C.Matrix4.equals(models[0].modelMatrix,matrix));
        }
        assert.equal(sampled,0);
        assert.throws(()=>manager.setEdit('survey-test',{alignment:original,bkgHeightOffsetM:1}),/absolute survey/);
        manager.beginAlignment('survey-test');
        manager.previewAlignment('survey-test',{...original,ellipsoidHeightM:anchor.heightM+4,scale:1.1},[]);
        assert.equal(manager.snapshot()[0].surveyPositioning.state,'preview');
        assert.equal(manager.snapshot()[0].effectiveAlignment.ellipsoidHeightM,anchor.heightM+4);
        manager.endAlignment('survey-test');assert.deepEqual(manager.snapshot()[0].effectiveAlignment,original);
        assert.ok(C.Matrix4.equals(models[0].modelMatrix,matrix));
        const edited=item();edited.alignment={...edited.alignment,ellipsoidHeightM:anchor.heightM+3,scale:1.1};
        manager.replaceCatalog(catalog(edited));await flush();manager.tick(true);await flush();
        assert.equal(manager.snapshot()[0].surveyPositioning.state,'manual-override');
        assert.equal(manager.snapshot()[0].surveyPositioning.anchorHeightDeltaM,3);
        assert.equal(manager.snapshot()[0].effectiveAlignment.scale,1.1);
        manager.replaceCatalog(catalog(item()));await flush();manager.tick(true);await flush();
        assert.equal(manager.snapshot()[0].surveyPositioning.state,'original');
        assert.deepEqual(manager.snapshot()[0].effectiveAlignment,original);
    }finally{manager.dispose();}
});
test('reject conflicting survey terrain and axis configurations',()=>{
    for(const change of [x=>x.heightAlignmentMode='terrain',x=>x.bkgHeightOffsetM=1,x=>x.heightOffsetM=1,
        x=>x.requireGroundCalibration=true,x=>x.alignment.surveyEnu=false,x=>delete x.surveyPositioning,
        x=>x.surveyPositioning.anchor={...anchor,reference:'TERRAIN_RELATIVE'},x=>x.clipTerrain=true]){
        const a=item();change(a);assert.throws(()=>Manager.validate(catalog(a)),/survey placement|Survey ENU/);
    }
});
test('survey control point fitting uses exact geodetic frame at new anchor',()=>{
    const data=fixture.cases[1],p=data.points.slice(0,5).map(v=>({source:{x:v.enu[0],y:v.enu[1],z:v.enu[2]},target:{longitude:v.geographic[0],latitude:v.geographic[1],heightM:v.geographic[2]}}));
    const initial={...pose(data.anchor),longitude:data.anchor.longitude+.0001,ellipsoidHeightM:data.anchor.heightM+5,scale:1.1};
    const result=M.fit(C,initial,p);assert.equal(result.alignment.surveyEnu,true);
    close(result.alignment.scale,1,1e-6);close(M.residuals(C,result.alignment,p).maxM,0,1e-5);
});
test('survey collider and RF obstruction use the same fixed frame after provider changes',async()=>{
    const fs=require('node:fs'),file=fs.readFileSync('test/fixtures/scenery/collision_room.fpc');
    const mesh=Collision.parse(file.buffer.slice(file.byteOffset,file.byteOffset+file.length));
    const a=item();Object.assign(a,{physicalCollisionsEnabled:true,collisionIndependent:true,collisionAsset:'room.fpc',collisionAssets:['room.fpc'],
        collisionResources:[{path:'room.fpc',metadata:{localBounds:[-10,-15,0,20,15,6],byteLength:file.length}}]});
    const rays=fixture.cases[1].rays.map(ray=>ray.map(([longitude,latitude,height])=>({longitude,latitude,height})));
    let provider={},regional=false,stable=true;const models=[];
    const viewer={scene:{primitives:{add:m=>models.push(m),remove:m=>models.splice(models.indexOf(m),1)},preUpdate:new C.Event(),requestRender(){}},cesiumWidget:{creditDisplay:{addStaticCredit(){},removeStaticCredit(){}}}};
    const manager=Manager.create(C,viewer,{fetchCatalog:async()=>catalog(a),rfClock:()=>0,position:()=>({...anchor,height:anchor.heightM+20}),terrainKey:()=>provider,regionalHeightMode:()=>regional,terrainStable:()=>stable,
        modelFactory:async()=>({ready:true,destroy(){}}),collisionFactory:async()=>mesh});
    try{
        await manager.initialize();await flush();manager.tick(true);await flush();manager.tick(true);
        const baseline=manager.snapshot()[0].effectiveAlignment;
        for(const id of ['standard','BKG','ellipsoid']){
            stable=false;provider=null;manager.tick(true);assert.deepEqual(manager.snapshot()[0].effectiveAlignment,baseline);
            assert.equal(manager.snapshot()[0].collisionReady,false);
            stable=true;provider={id};regional=id==='BKG';manager.tick(true);await flush();
            assert.deepEqual(manager.snapshot()[0].effectiveAlignment,baseline);
            assert.equal(manager.snapshot()[0].collisionReady,true);
            assert.ok(manager.collision(...rays[0]));assert.equal(manager.collision(...rays[1]),false);
            const blocked=manager.radioPath(...rays[0],5800,0),open=manager.radioPath(...rays[1],5800,0);
            assert.equal(blocked.complete,true,JSON.stringify(blocked));assert.ok(blocked.obstructions>0);
            assert.equal(open.complete,true,JSON.stringify(open));assert.equal(open.obstructions,0);
        }
    }finally{manager.dispose();}
});


function orthoCarrier(){
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
    let json=Buffer.from(JSON.stringify({images:[{mimeType:'image/png',bufferView:0}],bufferViews:[{buffer:0,byteOffset:0,byteLength:png.length}]}));
    json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
    const bin=Buffer.concat([png,Buffer.alloc((4-png.length%4)%4)]),out=Buffer.alloc(28+json.length+bin.length);
    out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(json.length,12);out.write('JSON',16);json.copy(out,20);
    out.writeUInt32LE(bin.length,20+json.length);out.writeUInt32LE(0x004e4942,24+json.length);bin.copy(out,28+json.length);return out;
}
test('orthophoto carrier validates embedded PNG and rejects invalid bounds',()=>{
    const bytes=orthoCarrier();assert.equal(Manager.orthophotoPng(bytes).length,70);
    assert.throws(()=>Manager.orthophotoPng(bytes.subarray(0,-1)),/carrier/);
    const a=item();const b=[anchor.longitude-.001,anchor.latitude-.001,anchor.longitude+.001,anchor.latitude+.001];
    const asset={kind:'glb',path:'managed/'+'a'.repeat(64)+'.glb',managed:true,backend:'server',estimatedBytes:4096,orthophotoBounds:b};
    a.assets.push(asset);assert.deepEqual(Manager.validate(catalog(a))[0].assets[1].orthophotoBounds,b);
    asset.orthophotoBounds=[-180,-90,180,90];assert.throws(()=>Manager.validate(catalog(a)),/orthophoto bounds/);
});
test('regional ground imagery drapes independently, hides on edits and unloads; failed imagery retains buildings',async()=>{
    const a=item(),b=[anchor.longitude-.001,anchor.latitude-.001,anchor.longitude+.001,anchor.latitude+.001];
    a.assets.push({kind:'glb',path:'managed/'+'a'.repeat(64)+'.glb',managed:true,backend:'server',estimatedBytes:4096,orthophotoBounds:b});
    const models=[],layers=[];let released=0,loaded=0,fail=false;
    const viewer={scene:{primitives:{add:m=>models.push(m),remove:m=>models.splice(models.indexOf(m),1)},preUpdate:new C.Event(),requestRender(){}},imageryLayers:{addImageryProvider:p=>{const layer={provider:p};layers.push(layer);return layer;},remove:l=>layers.splice(layers.indexOf(l),1)},cesiumWidget:{creditDisplay:{addStaticCredit(){},removeStaticCredit(){}}}};
    const manager=Manager.create(C,viewer,{fetchCatalog:async()=>catalog(a),position:()=>({...anchor,height:anchor.heightM+20}),modelFactory:async()=>({ready:true,destroy(){}}),managedUrl:async()=>({url:'data:application/octet-stream;base64,'+orthoCarrier().toString('base64'),release(){released++;}}),orthophotoFactory:async(url,bounds)=>{loaded++;assert.deepEqual(bounds,b);assert.ok(url.startsWith('blob:'));if(fail)throw Error('fixture imagery failure');return {bounds};}});
    try{
        await manager.initialize();for(let i=0;i<10&&!layers.length;i++)await flush();manager.tick(true);
        assert.equal(models.length,1);assert.equal(layers.length,1);assert.equal(layers[0].show,true);assert.equal(manager.snapshot()[0].state,'ready');assert.equal(manager.snapshot()[0].orthophotoState,'loaded');assert.equal(released,1);
        manager.beginAlignment('survey-test');manager.previewAlignment('survey-test',{...pose(anchor),scale:1.1},[]);assert.equal(layers[0].show,false);
        manager.endAlignment('survey-test');assert.equal(layers[0].show,true);
        manager.setEnabled('survey-test',false);assert.equal(layers.length,0);assert.equal(models.length,0);
        fail=true;manager.setEnabled('survey-test',true);for(let i=0;i<10&&loaded<2;i++)await flush();await flush();manager.tick(true);
        assert.equal(models.length,1);assert.equal(layers.length,0);assert.equal(manager.snapshot()[0].state,'ready');assert.equal(manager.snapshot()[0].orthophotoState,'fallback');assert.equal(released,2);
    }finally{manager.dispose();}
});
