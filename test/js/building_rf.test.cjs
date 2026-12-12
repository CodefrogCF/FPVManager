'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../web/cesium/index.cjs');
const Collision=require('../../web/features/scenery/scenery_collision.js');
const Manager=require('../../web/features/scenery/scenery_manager.js');
const RF=require('../../web/features/signal/rf_estimation.js');
const A=require('../../web/features/scenery/scenery_alignment.js');
const pose={longitude:8.2,latitude:47.4,ellipsoidHeightM:450,scale:1,rotationDeg:0,surveyEnu:true};
const matrix=A.modelMatrix(C,pose);
const geo=(x,y,z)=>{const p=C.Cartographic.fromCartesian(C.Matrix4.multiplyByPoint(matrix,new C.Cartesian3(x,y,z),new C.Cartesian3()));return {longitude:C.Math.toDegrees(p.longitude),latitude:C.Math.toDegrees(p.latitude),height:p.height};};
const building=(id,x,y,material='unknown')=>({id,footprint:[[x,y],[x+10,y],[x+10,y+10],[x,y+10]],baseM:0,roofM:20,material});
const region=(buildings=[],extra={})=>({schemaVersion:1,frame:'WGS84_ENU_METRES',anchor:{longitude:pose.longitude,latitude:pose.latitude,heightM:pose.ellipsoidHeightM},source:{dataset:'Synthetic RF test',edition:'1',attribution:'FPVManager',license:'CC0',horizontalReference:'EPSG:4979',verticalReference:'WGS84 ellipsoid'},coverage:[-500,-500,500,500],coverageComplete:true,noData:[],buildings,...extra});
const budget=()=>({nodes:8192,triangles:4096,deadline:6,clock:()=>0});
const ray=[geo(-100,0,10),geo(100,0,10)];
async function ready(input){const s=Collision.createBuildingRf();await s.install(input);s.configure(true);return s;}
async function query(s,a=ray[0],b=ray[1],f=868,r=0,overlap=[]){await s.warm(a,b,f,r);return s.trace(a,b,f,r,budget(),overlap);}
test('building RF is opt-in; unavailable, pending, and out-of-coverage never claim clear',async()=>{
 const s=Collision.createBuildingRf();assert.equal(s.trace(...ray,868,0,budget()),null);s.configure(true);assert.equal(s.trace(...ray,868,0,budget()).complete,false);
 await s.install(region([building('a',0,-5)]));const pending=s.trace(...ray,868,0,budget());assert.equal(pending.complete,false);assert.match(pending.reason,/pending/);
 const result=await query(s);assert.equal(result.complete,true);assert.equal(result.crossings.length,2);
 assert.equal((await query(s,geo(-600,0,10),geo(100,0,10))).complete,false);
 s.configure(false);assert.equal(s.trace(...ray,868,0,budget()),null);assert.equal(s.status().resident,0);
});
test('direct walls, roof, multiple buildings and frequency-dependent material reuse',async()=>{
 const s=await ready(region([building('a',-20,-5,'brick'),building('b',20,-5,'metal')]));
 const low=await query(s),high=await query(s,...ray,5800);assert.equal(low.crossings.length,4);assert.equal(high.crossings.length,4);
 assert.ok(Collision.rfPathLoss(high.crossings,5800).lossDb>Collision.rfPathLoss(low.crossings,868).lossDb);
 const roof=await query(s,geo(-15,0,40),geo(-15,0,10));assert.ok(roof.crossings.length);assert.equal(roof.complete,false,'inside endpoint is uncertain');
 const above=await query(s,geo(-100,0,40),geo(100,0,40));assert.equal(above.complete,true);assert.equal(above.crossings.length,0);
});
test('Fresnel-only intrusion and declared no-data/coverage padding',async()=>{
 const s=await ready(region([building('a',0,1)]));const near=await query(s,...ray,868,.6);assert.equal(near.crossings.length,0);assert.equal(near.fresnel,true);
 await s.install(region([],{noData:[[-5,-2,5,2]]}));assert.equal((await query(s)).complete,false);
 await s.install(region([],{coverageComplete:false}));assert.equal((await query(s)).complete,false);
 await s.install(region([]));assert.equal((await query(s,geo(-499,0,10),geo(100,0,10),868,.6)).complete,false);
 assert.equal((await query(s,geo(-490,0,10),geo(100,0,10),868,.6)).complete,true);
});
test('custom geometry overlap omits only conflicting proxy interval, with explicit uncertainty',async()=>{
 const s=await ready(region([building('a',-20,-5),building('b',20,-5)]));const result=await query(s,...ray,868,0,[[.35,.50]]);
 assert.equal(result.suppressed,1);assert.equal(result.complete,false);assert.equal(result.crossings.length,2);assert.ok(result.crossings.every(h=>h.id==='b'));
});
test('malformed geometry, duplicate identifiers and invalid materials are rejected atomically',async()=>{
 const s=await ready(region([building('a',0,-5)]));for(const bad of [region([building('a',0,0),building('a',20,0)]),region([{...building('a',0,0),roofM:null}]),region([{...building('a',0,0),footprint:[[0,0],[10,10],[10,0],[0,10]]}]),region([building('a',0,0,'magic')]),region([],{noData:[[0,0,1000,1000]]})])await assert.rejects(s.install(bad));
 assert.equal(s.status().buildings,1);assert.equal((await query(s)).crossings.length,2);
});
test('station-local LRU reuse, bounded pending admission and dense work limits',async()=>{
 const buildings=[];for(let i=0;i<300;i++)buildings.push(building(`b${i}`,i%20*20-200,Math.floor(i/20)*20-150));
 const s=await ready(region(buildings));for(let i=0;i<15;i++)await query(s,geo(-210,i*20-145,10),geo(210,i*20-145,10));
 assert.ok(s.status().resident<=256);assert.ok(s.status().evictions>0);const previous=s.status().hits;await query(s,geo(-210,135,10),geo(210,135,10));assert.ok(s.status().hits>previous);
 assert.equal(s.trace(...ray,868,0,{nodes:0,triangles:0,deadline:0}).complete,false);
});
test('real scenery manager live and route path share geometry, camera independent, off restores exact prior result',async()=>{
 const viewer={scene:{primitives:{add:x=>x,remove:()=>true},preUpdate:new C.Event(),requestRender(){}},cesiumWidget:{creditDisplay:{addStaticCredit(){},removeStaticCredit(){}}}};
 const m=Manager.create(C,viewer,{rfClock:()=>0,fetchCatalog:async()=>({schemaVersion:1,sceneries:[]}),position:()=>geo(4000,4000,200)});
 try{await m.initialize();const original=m.radioPath(...ray,868,0);await m.installBuildingRf(region([building('a',0,-5)]));assert.equal(m.radioPath(...ray,868,0).buildingRf,undefined);
 m.configureBuildingRf(true);const batch=await m.radioPaths({pilot:ray[0],rays:[ray[1]],frequencyMhz:868,fraction:0});assert.equal(batch.paths[0].complete,true);assert.equal(batch.paths[0].buildingRf.obstructions,2);
 const live=m.radioPath(...ray,868,0);assert.equal(live.lossDb,batch.paths[0].lossDb);assert.equal(live.obstructions,2);
 const geom={source:'sampledTerrain',confidence:'approximate',visibility:'clear',minimumClearanceMeters:50,minimumFresnelMarginMeters:40};
 const modeled=RF.assess(geom,...ray,RF.defaults,{control:live,video:m.radioPath(...ray,5800,0)});assert.ok(modeled.controlLink.estimated);assert.ok(modeled.videoLink.estimated);assert.ok(modeled.controlLink.estimatedSceneryLossDb>0);
 m.configureBuildingRf(false);const off=m.radioPath(...ray,868,0);assert.equal(off.complete,original.complete);assert.equal(off.lossDb,original.lossDb);assert.equal(off.buildingRf,undefined);
 }finally{m.dispose();}
});

test('regional converter fixture installs in the actual RF runtime',async()=>{
 const fs=require('node:fs');const input=JSON.parse(fs.readFileSync('test/fixtures/scenery/regional_synthetic.rf.json','utf8'));
 const s=await ready(input);assert.equal(s.status().buildings,2);assert.equal(s.status().coverageComplete,true);
 const b=input.buildings[0], y=b.footprint.reduce((sum,p)=>sum+p[1],0)/b.footprint.length;
 const result=await query(s,geo(-40,y,5),geo(40,y,5));assert.equal(result.complete,true);assert.ok(result.crossings.length>=2);
 const outside=await query(s,geo(-100,y,5),geo(40,y,5));assert.equal(outside.complete,false);
});

test('building RF respects the injected deadline and recovers without clearing cached geometry',async()=>{
 const s=await ready(region([building('a',0,-5)]));await s.warm(...ray,868,0);
 const expired=s.trace(...ray,868,0,{nodes:8192,triangles:4096,deadline:6,clock:()=>7});
 assert.equal(expired.complete,false);assert.match(expired.reason,/work limit/);
 assert.equal(expired.crossings.length,0);
 const recovered=s.trace(...ray,868,0,budget());assert.equal(recovered.complete,true);assert.equal(recovered.crossings.length,2);
});

test('resident building proxy traversal resumes across small slices and rechecks overlap',async()=>{
 const s=await ready(region([building('a',-20,-5),building('b',20,-5)]));await s.warm(...ray,868,0);
 let result,steps=0;do{result=s.trace(...ray,868,0,{nodes:1,triangles:2,clock:()=>0});assert.ok(++steps<100);}while(result.pendingTraversals);
 assert.equal(result.complete,true);assert.equal(result.crossings.length,4);assert.ok(steps>1);
 const suppressed=s.trace(...ray,868,0,budget(),[[.35,.50]]);assert.equal(suppressed.complete,false);assert.equal(suppressed.crossings.length,2);assert.ok(suppressed.crossings.every(h=>h.id==='b'));
 s.configure(false);s.configure(true);await s.warm(...ray,868,0);const fresh=s.trace(...ray,868,0,{nodes:1,triangles:2,clock:()=>0});assert.equal(fresh.reusedTraversals,0);assert.equal(fresh.complete,false);
});
