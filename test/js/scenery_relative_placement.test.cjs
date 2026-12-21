'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../web/cesium/index.cjs'),Manager=require('../../web/features/scenery/scenery_manager.js'),
    M=require('../../web/features/scenery/scenery_editor_math.js'),Collision=require('../../web/features/scenery/scenery_collision.js');
const base=-63.143646,pose={longitude:13.8,latitude:52.4,ellipsoidHeightM:0,rotationDeg:0,pitchDeg:0,rollDeg:0,scale:1,opacity:1};
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,`${actual} != ${expected}`);
const item=(extra={})=>({id:'relative',name:'Relative',author:'Tests',license:'CC0',heightDatum:'WGS84 ellipsoid',
    enabled:true,alignment:pose,heightAlignmentMode:'terrain',groundReferenceLocalUp:0,requireGroundCalibration:true,
    terrainBaseOffsetM:base,heightOffsetM:0,physicalCollisionsEnabled:true,collisionAsset:'wall.fpc',
    assets:[{kind:'glb',path:'high.glb'}],visualLods:{'high.glb':{balanced:{path:'balanced.glb',estimatedBytes:1024},low:{path:'low.glb',estimatedBytes:512}}},loadRadiusM:1000,unloadRadiusM:2000,...extra});
const catalog=(...sceneries)=>({schemaVersion:1,sceneries,unavailable:[]});
function wall(){
    const out=new ArrayBuffer(16+(12+6+6+2)*4),z=-base;
    new Uint32Array(out,0,4).set([0x31435046,4,2,1]);
    new Float32Array(out,16,12).set([0,-10,z,0,10,z,0,10,z+2,0,-10,z+2]);
    new Uint32Array(out,64,6).set([0,1,2,0,2,3]);
    new Float32Array(out,88,6).set([0,-10,z,0,10,z+2]);
    new Int32Array(out,112,2).set([-1,2]);return Collision.parse(out);
}
test('terrain base translation is signed, independent of fine adjustments, scale and terrain sign',()=>{
    for(const offset of [base,0,-base])for(const fine of [-20,0,20])for(const scale of [1,2])for(const ground of [-43.25,43.25]){
        const v=Manager.validate(catalog(item({terrainBaseOffsetM:offset,heightOffsetM:fine,alignment:{...pose,scale}})))[0],
            a=Manager.terrainAligned(v,ground);
        near(a.ellipsoidHeightM+(-offset/scale)*scale,ground+fine);
        near(M.relativeRootHeight(ground,offset,fine),a.ellipsoidHeightM);
    }
    for(const fine of [-20.001,20.001,Infinity,NaN]) {
        assert.throws(()=>Manager.validate(catalog(item({heightOffsetM:fine}))),/fine adjustment/);
        assert.throws(()=>M.fineAdjustment(fine),/fine adjustment/i);
    }
    assert.throws(()=>Manager.validate(catalog(item({heightAlignmentMode:'fixed',requireGroundCalibration:false}))));
});
for(const preset of ['low','balanced','high'])test('offset applies exactly once to render, physical mesh, RF, preview, reset, restore and provider changes ('+preset+')',async()=>{
    let terrain={height:43.25},regional=false;
    const models=[],viewer={scene:{primitives:{add:m=>models.push(m),remove:m=>models.splice(models.indexOf(m),1)},preUpdate:new C.Event(),requestRender(){}},
        cesiumWidget:{creditDisplay:{addStaticCredit(){},removeStaticCredit(){}}}};
    const manager=Manager.create(C,viewer,{fetchCatalog:async()=>catalog(item()),position:()=>({...pose,height:43.25}),
        terrainKey:()=>terrain,sampleGround:async()=>terrain.height,regionalHeightMode:()=>regional,
        streaming:{preset},modelFactory:async url=>({url,ready:true,destroy(){}}),collisionFactory:async()=>wall(),rfClock:()=>0});
    const flush=()=>new Promise(r=>setImmediate(r)),settle=async()=>{for(let i=0;i<5;i++){await flush();manager.tick(true);}};
    const check=(ground,fine,regionalOffset=0)=>{
        const snap=manager.snapshot().find(s=>s.id==='relative'),root=ground+base+fine+regionalOffset;
        assert.equal(snap.heightState,'adjusted');assert.equal(snap.collisionReady,true);assert.equal(snap.terrainBaseOffsetM,base);near(snap.heightOffsetM,fine);
        near(snap.effectiveAlignment.ellipsoidHeightM,root);
        assert.ok(models.length);for(const model of models){assert.ok(model.url.endsWith('/'+preset+'.glb'));assert.ok(C.Matrix4.equalsEpsilon(model.modelMatrix,M.matrix(C,{...pose,ellipsoidHeightM:root}),1e-7));}
        const geo=(x,z)=>{const a=M.geographic(C,M.point(C,{...pose,ellipsoidHeightM:0},{x,y:0,z}));return {longitude:a.longitude,latitude:a.latitude,height:a.ellipsoidHeightM};};
        const ray=(z)=>[geo(-5,z),geo(5,z)];
        const hit=ray(ground+fine+regionalOffset+1),miss=ray(ground+fine+regionalOffset-.6);
        const before=manager.performanceSnapshot();
        assert.ok(manager.collision(...hit));assert.equal(Boolean(manager.collision(...miss)),false);
        const after=manager.performanceSnapshot();assert.equal(after.collisionQueries-before.collisionQueries,2);assert.equal(after.collisionHits-before.collisionHits,1);
        manager.resetPerformance();assert.equal(manager.performanceSnapshot().collisionHits,0);
        assert.ok(manager.radioPath(...hit,5800,0).obstructions>0);
        const clear=manager.radioPath(...miss,5800,0);assert.equal(clear.complete,true);assert.equal(clear.obstructions,0);
        // A 1 m change must move actual world geometry, not only diagnostics.
        const lowest=M.geographic(C,M.point(C,snap.effectiveAlignment,{x:0,y:0,z:-base}));
        near(lowest.ellipsoidHeightM,ground+fine+regionalOffset);
    };
    try{
        await manager.initialize();await settle();check(43.25,0);
        const edit={alignment:pose,terrainBaseOffsetM:base,heightOffsetM:1};
        manager.setEdit('relative',edit);check(43.25,1);
        assert.throws(()=>manager.setEdit('relative',{...edit,heightOffsetM:21}),/fine adjustment/);
        assert.throws(()=>manager.setEdit('relative',{...edit,terrainBaseOffsetM:0}),/base offset/);
        manager.beginAlignment('relative');
        const preview={...pose,ellipsoidHeightM:43.25+base+2};
        manager.previewAlignment('relative',preview,[]);
        near(manager.snapshot()[0].effectiveAlignment.ellipsoidHeightM,43.25+base+2);
        for(const model of models)assert.ok(C.Matrix4.equalsEpsilon(model.modelMatrix,M.matrix(C,preview),1e-7));
        const previewRay=z=>[-5,5].map(x=>{
            const p=M.geographic(C,M.point(C,pose,{x,y:0,z}));return {longitude:p.longitude,latitude:p.latitude,height:p.ellipsoidHeightM};
        });
        assert.ok(manager.collision(...previewRay(46.25)));
        const draftRf=manager.radioPath(...previewRay(46.25),5800,0);
        assert.equal(draftRf.complete,false);assert.match(draftRf.reason,/alignment in progress/);
        assert.equal(Boolean(manager.collision(...previewRay(44.25))),false);
        assert.equal(manager.radioPath(...previewRay(44.25),5800,0).complete,false);
        manager.endAlignment('relative');check(43.25,1);
        manager.setEdit('relative',null);check(43.25,0);
        for(const fine of [-20,20]){
            manager.restoreEdits({relative:{alignment:pose,heightOffsetM:base+fine}});
            near(manager.snapshot()[0].heightOffsetM,fine);
        }
        manager.restoreEdits({relative:{alignment:pose,heightOffsetM:base+1}});check(43.25,1);
        manager.restoreEdits({relative:edit});check(43.25,1);
        manager.replaceCatalog(catalog(item({heightOffsetM:1})));await settle();check(43.25,1);
        terrain={height:-12.5};await settle();check(-12.5,1);
        manager.setEdit('relative',null);check(-12.5,0);
        regional=true;terrain={height:55};
        manager.setEdit('relative',{...edit,bkgHeightOffsetM:2});
        await settle();check(55,1,2);
        regional=false;terrain={height:-12.5};await settle();check(-12.5,1);
        manager.setEdit('relative',null);check(-12.5,0);
        const bad=item({id:'bad',heightOffsetM:63.143646,collisionRegion:{west:0,east:1,south:0,north:1}});
        const report=manager.validateCatalog(catalog(item(),bad));
        assert.deepEqual(report.validIds,['relative']);assert.match(report.failures[0].message,/fine adjustment/);
        assert.equal(manager.snapshot().length,1,'preflight is non-mutating');
        manager.replaceCatalog(catalog(item(),bad));await settle();check(-12.5,0);
        assert.equal(manager.snapshot().find(s=>s.id==='bad').state,'error');
    }finally{manager.dispose();}
});
