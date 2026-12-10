const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const V=require('../../web/core/vertical_reference.js');
const fixture=require('../fixtures/vertical_reference_controls.json');
const bytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin');
const grid=V.swissHeightGrid(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
test('shared controls, inverse and canonical identity',()=>{
    for(const p of fixture.controls){
        const h=V.transform(p.ln02,'ln02',V.canonical,p.longitude,p.latitude,grid);
        assert.ok(Math.abs(h-p.ln02-p.offset)<fixture.toleranceM);
        assert.ok(Math.abs(V.transform(h,V.canonical,'ln02',p.longitude,p.latitude,grid)-p.ln02)<1e-9);
        assert.equal(V.transform(h,V.canonical,V.canonical,p.longitude,p.latitude,grid),h);
    }
});
test('missing models, unknown datum and out-of-coverage fail explicitly',()=>{
    assert.throws(()=>V.transform(400,'ln02',V.canonical,0,0,grid),/coverage/);
    assert.throws(()=>V.transform(400,'egm96',V.canonical,8,47,grid),/unavailable/);
    assert.throws(()=>V.transform(400,'unverified','unverified',8,47),/Unknown/);
    assert.throws(()=>V.transform(400,'ln02',V.canonical,8,47),/unavailable/);
    assert.throws(()=>V.fromAGL({height:400,reference:'ln02'},10),/canonical/);
    assert.equal(V.fromAGL({height:450,reference:V.canonical},10),460);
});
test('provider references distinguish downloaded data, unqualified streams and experimental terrain',()=>{
    assert.equal(V.describe('swissBuildingDownload').reference,'ln02');
    assert.equal(V.describe('swissBuildings').reference,'unverified');
    assert.equal(V.describe('swissLiveTerrainTest').status,'experimental-covered-tiles-only');
    assert.equal(V.describe('unlisted').reference,'unverified');
});
test('streamed surface probes require exact ownership and feature identity and restore terrain',()=>{
    const C=require('../../web/cesium/index.cjs');
    const target={show:true,fpvVerticalReference:V.describe('swissBuildings')},other={};
    const point={longitude:8.17981,latitude:47.387235,featureProperty:'UUID',featureId:'a'};
    const world=C.Cartesian3.fromDegrees(point.longitude,point.latitude,453);
    let owner=target,id='a',fail=false;
    const scene={globe:{show:true},primitives:{length:2,get:i=>[target,other][i]},pickFromRay(ray,excluded){
        assert.equal(this.globe.show,false);assert.deepEqual(excluded,[other]);if(fail)throw Error('pick failed');
        return {position:world,object:{tileset:owner,getProperty:()=>id}};
    }};
    const hit=V.probeStreamedSurface(C,scene,target,point);
    assert.equal(hit.status,'observed');assert.ok(Math.abs(hit.renderedEllipsoidHeightM-453)<.001);assert.equal(scene.globe.show,true);
    owner=other;assert.equal(V.probeStreamedSurface(C,scene,target,point).status,'no-matching-feature');
    owner=target;id='wrong';assert.equal(V.probeStreamedSurface(C,scene,target,point).status,'no-matching-feature');
    fail=true;assert.equal(V.probeStreamedSurface(C,scene,target,point).status,'unavailable');assert.equal(scene.globe.show,true);
});
test('independent same-provider controls distinguish candidate corrections without promoting qualification',()=>{
    const controls=fixture.controls.map((p,i)=>({longitude:p.longitude,latitude:p.latitude,featureId:String(i),reference:V.describe('swissBuildings'),status:'observed',renderedEllipsoidHeightM:p.ln02,sourceEllipsoidHeightM:p.ln02+p.offset}));
    const report=V.compareStreamedControls(controls,grid);
    assert.equal(report.status,'correction-candidate');assert.equal(report.qualification,'requires-independent-review');assert.equal(report.correctionApplied,false);
    assert.equal(V.compareStreamedControls(controls.map(c=>({...c,renderedEllipsoidHeightM:c.sourceEllipsoidHeightM})),grid).status,'identity-candidate');
    assert.equal(V.compareStreamedControls(controls.map((c,i)=>i===0?{...c,renderedEllipsoidHeightM:c.renderedEllipsoidHeightM+20}:c),grid).status,'inconclusive');
    assert.throws(()=>V.compareStreamedControls([controls[0],controls[0],controls[2]],grid),/repeated/i);
    assert.throws(()=>V.compareStreamedControls(controls.map((c,i)=>i===0?{...c,reference:V.describe('swissVegetation')}:c),grid),/Invalid/);
    assert.equal(V.describe('swissBuildings').reference,'unverified');
});
test('bounds observations preserve transforms and do not claim source datum',()=>{
    const C=require('../../web/cesium/index.cjs');
    const center=C.Cartesian3.fromDegrees(8,47,500),matrix=C.Matrix4.clone(C.Matrix4.IDENTITY);
    const tileset={show:true,boundingSphere:{center,radius:100},root:{computedTransform:matrix},modelMatrix:matrix};
    const result=V.tilesetObservation(C,tileset);
    assert.equal(result.qualification,'unverified');assert.ok(Math.abs(result.boundingSphere.centerEllipsoidHeightM-500)<.001);
    assert.equal(result.correctionApplied,false);assert.deepEqual(result.modelMatrix,Array.from({length:16},(_,i)=>matrix[i]));
});

test('real Lenzburg UUID controls confirm LN02 locally, not a national qualification',()=>{
    const evidence=require('../fixtures/lenzburg_stream_observations.json');
    assert.equal(evidence.length,64);
    const observed=evidence.filter(c=>c.status==='observed');
    assert.equal(observed.length,59);
    assert.equal(evidence.filter(c=>c.status==='no-matching-feature').length,5);
    const report=V.compareStreamedControls(observed,grid);
    assert.equal(report.status,'correction-candidate');
    assert.ok(report.rows.every(row=>Math.abs(row.correctedResidualM-.2)<.05));
    assert.ok(report.rows.every(row=>Math.abs(row.rawResidualM+47.663)<.03));
    assert.equal(V.describe('swissBuildings').reference,'unverified');
    const c=observed[0],feature={getProperty:key=>key==='UUID'?c.featureId.toLowerCase():key==='EGID'?c.egid:undefined};
    assert.equal(V.matchesFeature(feature,{...c,featureId:`{${c.featureId}}`}),true);
    assert.equal(V.matchesFeature(feature,{...c,egid:c.egid+1}),false);
    assert.equal(V.normalizeUuid('invalid'),null);
});

test('experimental local tile headers translate actual Cesium geometry matrices and conservative regions, leaving unrelated children untouched',()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4;
    const base='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';
    const region=(w,s,e,n)=>[w,s,e,n].map(C.Math.toRadians).concat(400,450);
    const local=region(8.179,47.386,8.181,47.388),outside=region(8.24,47.42,8.241,47.421),big=region(7,46,10,48);
    const anchor=C.Cartesian3.fromDegrees(8.18,47.387,422),transform=M.pack(C.Transforms.eastNorthUpToFixedFrame(anchor),[]);
    const source={asset:{version:'1.0'},geometricError:100,root:{boundingVolume:{region:big},geometricError:100,refine:'REPLACE',children:[
        {boundingVolume:{region:local},geometricError:10,transform,content:{uri:'20260520/a.b3dm',boundingVolume:{region:local}},children:[
            {boundingVolume:{region:local},geometricError:0,content:{uri:'20260520/b.b3dm'}},
            {boundingVolume:{region:outside},geometricError:0,content:{uri:'20260520/c.b3dm'}}]},
        {boundingVolume:{region:local},geometricError:0,content:{uri:'20260520/tileset42.json',boundingVolume:{region:local}}}
    ]}};
    const experiment=V.createBuildingExperiment(C,grid),before=JSON.stringify(source),fixed=experiment.rewrite(source);
    assert.equal(JSON.stringify(source),before);
    assert.equal(experiment.rewrite(fixed),fixed);
    assert.equal(experiment.stats.corrected,2);
    assert.equal(experiment.stats.external,1);
    assert.ok(fixed.root.boundingVolume.region[5]>500);
    assert.ok(fixed.root.children[1].content.boundingVolume.region[5]>500);
    function construct(json){
        const tileset=new C.Cesium3DTileset({});const root=tileset.loadTileset(new C.Resource(base),json);tileset._root=root;return {tileset,root};
    }
    const old=construct(source),next=construct(fixed);
    try{
        for(const [a,b] of [[old.root.children[0],next.root.children[0]],[old.root.children[0].children[0],next.root.children[0].children[0]]]){
            const p=M.multiplyByPoint(a.computedTransform,C.Cartesian3.ZERO,new C.Cartesian3()),q=M.multiplyByPoint(b.computedTransform,C.Cartesian3.ZERO,new C.Cartesian3());
            const delta=C.Cartographic.fromCartesian(q).height-C.Cartographic.fromCartesian(p).height;
            assert.ok(Math.abs(delta-grid.offset(8.18,47.387))<.02);
            assert.ok(b.boundingVolume.boundingSphere.radius>0);
        }
        const a=old.root.children[0].children[1].computedTransform,b=next.root.children[0].children[1].computedTransform;
        assert.ok(M.equalsEpsilon(a,b,1e-7),'unqualified child must cancel the inherited correction');
    }finally{old.tileset.destroy();next.tileset.destroy();}
    const external={asset:{version:'1.0'},root:{boundingVolume:{region:local},geometricError:0,content:{uri:'b.b3dm'}}};
    const ext=experiment.rewrite(external,M.IDENTITY,base.replace('tileset.json','20260520/tileset42.json'));
    assert.ok(ext.root.transform);assert.ok(experiment.stats.sourceVersions.includes('20260520'));
    const unknown={...external,root:{...external.root,implicitTiling:{}}};
    assert.equal(experiment.rewrite(unknown),unknown);
    const foreign={...external,root:{...external.root,content:{uri:'https://foreign.invalid/b.b3dm'}}};
    assert.equal(experiment.rewrite(foreign).root.transform,undefined);
});

test('root Resource delivers rewritten header to Cesium fromUrl without altering global fetching',async()=>{
    const C=require('../../web/cesium/index.cjs');
    const root='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';
    const region=[8.179,47.386,8.181,47.388].map(C.Math.toRadians).concat(400,450);
    const header={asset:{version:'1.0'},geometricError:0,root:{boundingVolume:{region},geometricError:0,content:{uri:'20260520/a.b3dm'}}};
    const original=C.Resource.prototype.fetchJson;let requests=0,tileset;
    try{
        C.Resource.prototype.fetchJson=function(){assert.equal(this.url,root);requests++;return Promise.resolve(header);};
        const experiment=V.createBuildingExperiment(C,grid);
        tileset=await C.Cesium3DTileset.fromUrl(experiment.rootResource(root));
        assert.equal(requests,1);assert.equal(experiment.stats.corrected,1);
        const t=C.Matrix4.getTranslation(tileset.root.computedTransform,new C.Cartesian3());
        assert.ok(Math.abs(C.Cartesian3.magnitude(t)-grid.offset(8.18,47.387))<.001);
        assert.equal(header.root.transform,undefined);
    }finally{tileset?.destroy();C.Resource.prototype.fetchJson=original;}
});

test('live corrected Lenzburg evidence retains matching identities and 20 cm source residual',()=>{
    const before=require('../fixtures/lenzburg_stream_observations.json'),after=require('../fixtures/lenzburg_stream_observations_corrected.json');
    assert.equal(after.length,64);
    const byId=new Map(before.map(c=>[c.featureId,c]));
    const good=after.filter(c=>c.status==='observed');assert.equal(good.length,59);
    for(const c of good){
        assert.equal(c.properties.UUID,c.featureId);assert.equal(c.properties.EGID,c.egid);
        assert.ok(Math.abs(c.renderedEllipsoidHeightM-c.sourceEllipsoidHeightM-.2)<.05);
        const prev=byId.get(c.featureId);assert.equal(prev.status,'observed');
        const predicted=V.transform(prev.renderedEllipsoidHeightM,'ln02',V.canonical,c.longitude,c.latitude,grid);
        assert.ok(Math.abs(predicted-c.renderedEllipsoidHeightM)<.05);
    }
    assert.equal(after.filter(c=>c.status==='no-matching-feature').length,5);
    assert.equal(V.describe('swissVegetation').reference,'unverified');
});

test('raw most detailed observation never certifies a provider and restores globe visibility',async()=>{
    const C=require('../../web/cesium/index.cjs'),tileset={show:true,fpvVerticalReference:V.describe('swissVegetation')};
    const point={longitude:8.18,latitude:47.387};let resolve;
    const scene={globe:{show:true,getHeight:()=>450},primitives:{length:1,get:()=>tileset},requestRender(){},
        pickFromRayMostDetailed(){assert.equal(this.globe.show,false);return new Promise(r=>resolve=r);}};
    const pending=V.observeStreamedSurface(C,scene,tileset,point,{mostDetailed:true});
    assert.equal((await V.observeStreamedSurface(C,scene,tileset,point,{mostDetailed:true})).reason,'probe-in-progress');
    resolve({object:{tileset,getPropertyIds:()=>['ID'],getProperty:()=>42},position:C.Cartesian3.fromDegrees(point.longitude,point.latitude,420)});
    const hit=await pending;assert.equal(hit.status,'unverified-observation');assert.ok(Math.abs(hit.heightAboveRenderedTerrainM+30)<.001);assert.equal(hit.properties.ID,42);assert.equal(scene.globe.show,true);
    scene.pickFromRayMostDetailed=async()=>{throw Error('test failure');};
    assert.equal((await V.observeStreamedSurface(C,scene,tileset,point,{mostDetailed:true})).reason,'test failure');assert.equal(scene.globe.show,true);
});

test('vegetation experiment rewrites only qualified local instanced content; tree evidence is not datum certification',()=>{
    const C=require('../../web/cesium/index.cjs');
    const region=[8.179,47.386,8.181,47.388].map(C.Math.toRadians).concat(400,430);
    const header={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri:'20250728/10/927/210.i3dm'}}};
    const experiment=V.createVegetationExperiment(C,grid),out=experiment.rewrite(header);
    assert.equal(experiment.stats.corrected,1);assert.equal(header.root.transform,undefined);
    assert.equal(experiment.rewrite(out),out);
    const t=C.Matrix4.getTranslation(C.Matrix4.unpack(out.root.transform),new C.Cartesian3());
    assert.ok(Math.abs(C.Cartesian3.magnitude(t)-grid.offset(8.18,47.387))<.001);
    const foreign={...header,root:{...header.root,content:{uri:'https://foreign.invalid/tree.i3dm'}}};
    assert.equal(experiment.rewrite(foreign).root.transform,undefined);
    const raw=413.98919819952187,ground=455.0349024812404;
    const predicted=V.transform(raw,'ln02',V.canonical,8.179697,47.386524,grid);
    assert.ok(Math.abs(predicted-ground-6.82)<.03);
    assert.equal(V.describe('swissVegetation').reference,'unverified');
});

test('live corrected tree observation matches local grid without certifying forest or infrastructure',()=>{
    const f=require('../fixtures/lenzburg_vegetation_observation.json');
    const predicted=V.transform(f.before.surfaceM,'ln02',V.canonical,f.longitude,f.latitude,grid);
    assert.ok(Math.abs(predicted-f.after.surfaceM)<.03);
    assert.ok(Math.abs(f.after.terrainM-f.before.terrainM)<.01);
    assert.ok(Math.abs(f.after.surfaceM-f.after.terrainM-6.8074957259712505)<1e-8);
    assert.equal(V.describe(f.provider).reference,'unverified');
    assert.equal(V.describe('swissStructures').reference,'unverified');
});

test('bounded sequential developer batch preserves failures and stops when navigation starts',async()=>{
    const controls=[{longitude:8.18,latitude:47.38},{longitude:8.19,latitude:47.38},{longitude:8.20,latitude:47.38}];
    let active=0,calls=0;
    const report=await V.observeSurfaceBatch(async(c,options)=>{
        assert.equal(++active,1);assert.equal(options.mostDetailed,true);calls++;
        await Promise.resolve();active--;
        if(calls===2)throw Error('test failure');return {status:'unverified-observation',renderedEllipsoidHeightM:460};
    },controls,{canContinue:()=>calls<2});
    assert.equal(report.requested,3);assert.equal(report.completed,2);
    assert.deepEqual(report.counts,{'unverified-observation':1,unavailable:1});
    assert.equal(report.rows[1].reason,'test failure');assert.equal(report.qualification,'requires-independent-review');
    await assert.rejects(V.observeSurfaceBatch(()=>{},[controls[0],controls[0]]),/Repeated/);
    await assert.rejects(V.observeSurfaceBatch(()=>{},Array(65).fill(controls[0])),/1–64/);
});
