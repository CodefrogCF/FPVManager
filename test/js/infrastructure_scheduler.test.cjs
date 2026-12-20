'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createInfrastructureScheduler:create}=require('../../web/core/scene_performance.js');
test('shared optional work has one admission per frame and oldest lane gets next turn',()=>{
 let t=0;const s=create({now:()=>t});s.setDiagnosticsEnabled(true);s.beginFrame();
 assert.equal(s.admit('bridgePick'),true);s.record('bridgePick',12);
 assert.equal(s.admit('obstacleGeometry'),false);t+=17;s.beginFrame();
 assert.equal(s.admit('terrainRefinement'),false);assert.equal(s.admit('obstacleGeometry'),true);
 t+=17;s.beginFrame();assert.equal(s.admit('terrainRefinement'),true);
 assert.equal(s.diagnostics().bridgePickMs,12);assert.equal(s.diagnostics().obstacleGeometryAdmitted,1);
});
test('RF and collision reservations defer optional work but cannot starve it indefinitely',()=>{
 let t=0;const s=create({now:()=>t,frameMs:()=>70});s.setDiagnosticsEnabled(true);
 const release=s.reserveRadio();s.beginFrame();assert.equal(s.admit('bridgePick'),false);
 t=100;s.beginFrame();s.critical(30);assert.equal(s.admit('bridgePick'),false);
 t=250;s.beginFrame();s.critical(30);assert.equal(s.admit('bridgePick'),true);
 release();release();assert.equal(s.diagnostics().radioActive,0);
 assert.equal(s.diagnostics().criticalCalls,2);s.setDiagnosticsEnabled(false);assert.equal(s.diagnostics(),null);
});
test('asynchronous optional work respects abort and bypasses gate outside continuous flight',async()=>{
 let t=0,active=true;const c=new AbortController(),s=create({now:()=>t,active:()=>active,sleep:async()=>{t+=12;c.abort();}});
 s.beginFrame();assert.equal(s.admit('bridgeGeometry'),true);
 await assert.rejects(s.wait('bridgePick',c.signal),{name:'AbortError'});
 active=false;assert.equal(await s.wait('bridgePick'),0);
});

test('initial bridge discovery receives a shorter deadline even during active RF',()=>{
 let t=0;const s=create({now:()=>t,frameMs:()=>80,hasBridgeGeometry:()=>false});const release=s.reserveRadio();
 s.beginFrame();assert.equal(s.admit('bridgePick'),false);t=100;s.beginFrame();assert.equal(s.admit('bridgePick'),true);release();
});


test('sustained measured headroom admits additional independent lanes; slow frames revoke it',()=>{
 let t=0,frame=10;const s=create({now:()=>t,frameMs:()=>frame});s.setDiagnosticsEnabled(true);
 for(let i=0;i<30;i++){t+=10;s.beginFrame();}
 assert.ok(s.diagnostics().admissionLimit>1);
 assert.equal(s.admit('obstacleGeometry'),true);s.record('obstacleGeometry',1);
 assert.equal(s.admit('terrainRefinement'),true);
 assert.equal(s.admit('terrainRefinement'),false,'one admission per lane');
 frame=40;t+=40;s.beginFrame();assert.equal(s.diagnostics().admissionLimit,1);
});

test('motion RF reservations are bounded and release idempotently',()=>{
 let t=0;const s=create({now:()=>t,frameMs:()=>70});s.setDiagnosticsEnabled(true);
 const release=s.reserveRadio(true);s.beginFrame();assert.equal(s.admit('terrainRefinement'),false);
 t=250;s.beginFrame();assert.equal(s.admit('terrainRefinement'),false);
 t=350;s.beginFrame();assert.equal(s.admit('terrainRefinement'),true);
 release();release();assert.equal(s.diagnostics().urgentRadioActive,0);assert.equal(s.diagnostics().radioActive,0);
});

test('urgent RF completion protects publication turnaround but optional work recovers promptly',()=>{
 let t=0;const s=create({now:()=>t,frameMs:()=>55});s.setDiagnosticsEnabled(true);
 const release=s.reserveRadio(true);t=20;release();s.beginFrame();
 assert.equal(s.admit('obstacleGeometry'),false);assert.equal(s.diagnostics().radioPublicationGraceDeferrals,1);
 t=60;s.beginFrame();assert.equal(s.admit('obstacleGeometry'),true);
 assert.equal(s.diagnostics().radioActive,0);assert.equal(s.canPrefetchRadio(),false);
});

test('speculative RF requests require measured headroom and no waiting optional or active radio work',()=>{
 let t=0;const s=create({now:()=>t,frameMs:()=>8});
 for(let i=0;i<30;i++){t+=8;s.beginFrame();}
 assert.equal(s.canPrefetchRadio(),true);
 const release=s.reserveRadio(true);assert.equal(s.canPrefetchRadio(),false);release();
 assert.equal(s.canPrefetchRadio(),true);
});

test('single motion tile waits for stable frames and yields to RF and infrastructure',()=>{
    let t=0,frame=40,pressure=0;
    const s=create({now:()=>t,frameMs:()=>frame,pressure:()=>pressure});
    assert.equal(s.canWarmMotionTile(),false);
    for(let i=0;i<30;i++){t+=frame;s.beginFrame();}
    assert.equal(s.canPrefetchRadio(),false);
    assert.equal(s.canWarmMotionTile(),true);
    const release=s.reserveRadio(true);assert.equal(s.canWarmMotionTile(),false);
    release();t+=25;assert.equal(s.canWarmMotionTile(),false);
    t+=20;assert.equal(s.canWarmMotionTile(),true);
    frame=120;assert.equal(s.canWarmMotionTile(),false);
    frame=40;pressure=1;assert.equal(s.canWarmMotionTile(),false);
    pressure=0;s.admit('obstacleGeometry');assert.equal(s.canWarmMotionTile(),false);
});
