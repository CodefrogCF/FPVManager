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

test('national experiment is explicit, uses position-dependent shifts and keeps local defaults',()=>{
    const C=require('../../web/cesium/index.cjs');
    for(const [lon,lat] of [[6.1432,46.2044],[8.567,46.556],[7.749,46.0207],[9.5329,46.8508]]){
        const region=[lon-.0004,lat-.0004,lon+.0004,lat+.0004].map(C.Math.toRadians).concat(400,450);
        const header={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri:'20250728/a.b3dm'}}};
        const local=V.createBuildingExperiment(C,grid),national=V.createBuildingExperiment(C,grid,{nationwide:true});
        assert.equal(local.rewrite(header).root.transform,undefined);
        const corrected=national.rewrite(header);
        assert.equal(national.stats.corrected,1);
        assert.equal(national.stats.scope,'swiss-grid-experiment');
        const delta=C.Matrix4.getTranslation(C.Matrix4.unpack(corrected.root.transform),new C.Cartesian3());
        assert.ok(Math.abs(C.Cartesian3.magnitude(delta)-grid.offset(lon,lat))<.001);
        assert.equal(national.rewrite(corrected),corrected);
    }
});

test('national geometry rejects large tiles and keeps infrastructure separate',()=>{
    const C=require('../../web/cesium/index.cjs');
    const region=[7.44,46.94,7.50,47.00].map(C.Math.toRadians).concat(400,450);
    const h={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri:'a.b3dm'}}};
    const e=V.createBuildingExperiment(C,grid,{nationwide:true});
    assert.equal(e.rewrite(h).root.transform,undefined);
    assert.equal(e.stats.skipReasons['tile-too-large'],1);
    const small=[7.447,46.948,7.448,46.949].map(C.Math.toRadians).concat(400,450);
    const s=V.createStructuresExperiment(C,grid,{nationwide:true});
    const header={...h,root:{...h.root,boundingVolume:{region:small}}};
    assert.equal(s.rewrite(header,C.Matrix4.IDENTITY,'https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/tileset.json'),header);
    assert.ok(s.rewrite(header).root.transform);
    assert.equal(s.stats.provider,'swissStructures');
    assert.equal(V.describe('swissStructures').reference,'unverified');
});

test('national unsupported manifest diagnostics identify the failing header and discard provisional counts',()=>{
    const C=require('../../web/cesium/index.cjs');
    const region=[7.447,46.948,7.448,46.949].map(C.Math.toRadians).concat(400,450);
    const large=[7.44,46.94,7.50,47.00].map(C.Math.toRadians).concat(400,450);
    const url='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/example.json';
    const node=(r,uri)=>({boundingVolume:{region:r},geometricError:0,content:{uri}});
    const h={asset:{version:'1.0'},root:{boundingVolume:{region:large},geometricError:100,children:[node(region,'a.b3dm'),node(large,'b.b3dm'),{boundingVolume:{box:Array(12).fill(0)},geometricError:0}]}};
    const e=V.createBuildingExperiment(C,grid,{nationwide:true});
    assert.equal(e.rewrite(h,C.Matrix4.IDENTITY,url),h);
    assert.equal(e.stats.corrected,0);assert.equal(e.stats.skipped,0);assert.deepEqual(e.stats.skipReasons,{});
    assert.equal(e.stats.unsupported,1);assert.equal(e.stats.failedManifests[0].path,'root/2');
    assert.equal(e.stats.failedManifests[0].manifest,url);assert.deepEqual(e.stats.failedManifests[0].volumeKeys,['box']);
    assert.equal(e.stats.failedManifests[0].discardedCorrections,1);assert.equal(e.stats.failedManifests[0].discardedSkips,1);
    assert.equal(e.rewrite(h,C.Matrix4.IDENTITY,url),h);assert.equal(e.stats.unsupported,1);
    const valid={asset:{version:'1.0'},root:node(large,'b.b3dm')};
    e.rewrite(valid,C.Matrix4.IDENTITY,url);assert.equal(e.stats.skipped,1);assert.equal(e.stats.skippedSamples[0].reason,'tile-too-large');
    assert.equal(e.stats.skippedSamples[0].uri,'b.b3dm');assert.equal(e.stats.visitedHeaders,1);assert.equal(e.stats.attemptedHeaders,5);
});

test('all 34 recorded building skip regions now fit the bounded affine displacement budget',()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4,P=C.Cartesian3;
    const evidence=require('../fixtures/vertical_reference/providers/swiss-streamed-20261211.json').buildings.experiment;
    assert.equal(evidence.skippedSamples.length,34);
    let largest=0;
    for(const sample of evidence.skippedSamples){
        const source={asset:{version:'1.0'},root:{boundingVolume:{region:sample.region},geometricError:0,content:{uri:sample.uri}}};
        const experiment=V.createBuildingExperiment(C,grid,{nationwide:true});
        const fixed=experiment.rewrite(source,M.IDENTITY,sample.manifest);
        assert.equal(experiment.stats.corrected,1,sample.uri);
        assert.equal(experiment.stats.affineCorrected,1,sample.uri);
        assert.equal(experiment.stats.skipped,0,sample.uri);
        assert.equal(source.root.transform,undefined);
        const matrix=M.unpack(fixed.root.transform),[w,s,e,n,h,z]=sample.region;
        assert.ok(experiment.stats.maxAffineBoundM<=.1);
        largest=Math.max(largest,experiment.stats.maxAffineBoundM);
        // Independently test actual world-space point errors throughout the
        // declared volume, not just the grid vertices used to fit the matrix.
        for(let i=0;i<=20;i++)for(let j=0;j<=20;j++)for(const altitude of [h,(h+z)/2,z]){
            const lon=w+(e-w)*i/20,lat=s+(n-s)*j/20;
            const original=P.fromRadians(lon,lat,altitude);
            const target=P.fromRadians(lon,lat,altitude+grid.offset(C.Math.toDegrees(lon),C.Math.toDegrees(lat)));
            const actual=M.multiplyByPoint(matrix,original,new P());
            assert.ok(P.distance(actual,target)<=experiment.stats.maxAffineBoundM+1e-7,`${sample.uri} ${P.distance(actual,target)}`);
        }
        assert.equal(experiment.rewrite(fixed),fixed);
    }
    assert.ok(largest>.03&&largest<.1);
});

test('contentless Cartesian root expands in local axes and preserves corrected child transforms',()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4,P=C.Cartesian3;
    const evidence=require('../fixtures/vertical_reference/providers/swiss-streamed-20261211.json').buildings.experiment;
    const r=evidence.skippedSamples[0].region;
    const center=P.fromRadians((r[0]+r[2])/2,(r[1]+r[3])/2,500);
    const frame=C.Transforms.eastNorthUpToFixedFrame(center);
    const rootTransform=M.multiplyByScale(frame,new P(2,3,4),new M());
    const region=[8.179,47.386,8.181,47.388].map(C.Math.toRadians).concat(400,450);
    const child={boundingVolume:{region:r},geometricError:0,content:{uri:'20261116/a.b3dm'}};
    const other={boundingVolume:{region},geometricError:0,content:{uri:'https://foreign.invalid/a.b3dm'}};
    const box=[0,0,0,10000,0,0,0,10000,0,0,0,1000];
    const source={asset:{version:'1.0'},root:{boundingVolume:{box},transform:M.pack(rootTransform,[]),geometricError:100,children:[child,other]}};
    const before=JSON.stringify(source),experiment=V.createBuildingExperiment(C,grid,{nationwide:true});
    const fixed=experiment.rewrite(source);
    assert.equal(JSON.stringify(source),before);
    assert.equal(experiment.stats.cartesianContainers,1);assert.equal(experiment.stats.affineCorrected,1);
    assert.deepEqual(fixed.root.transform,source.root.transform);
    const b=fixed.root.boundingVolume.box;
    for(const [i,scale] of [[3,2],[7,3],[11,4]])assert.ok(Math.abs(b[i]-box[i]-61/scale)<1e-8);
    assert.equal(fixed.root.children[1],other);
    const world=M.multiply(rootTransform,M.unpack(fixed.root.children[0].transform),new M());
    const expected=P.fromRadians((r[0]+r[2])/2,(r[1]+r[3])/2,500+grid.offset(C.Math.toDegrees((r[0]+r[2])/2),C.Math.toDegrees((r[1]+r[3])/2)));
    assert.ok(P.distance(M.multiplyByPoint(world,P.ZERO,new P()),expected)<.1);
    // Load the resulting box/region hierarchy through real Cesium's header path.
    const tileset=new C.Cesium3DTileset({});
    try{tileset._root=tileset.loadTileset(new C.Resource(evidence.failedManifests[0].manifest),fixed);
        assert.equal(tileset._root.children.length,2);
        assert.ok(M.equalsEpsilon(tileset._root.children[0].computedTransform,world,1e-7));
        assert.ok(tileset._root.boundingSphere.radius>0);
    }finally{tileset.destroy();}
    const contentRoot={...source,root:{...source.root,content:{uri:'a.b3dm'}}};
    const reject=V.createBuildingExperiment(C,grid,{nationwide:true});
    assert.equal(reject.rewrite(contentRoot),contentRoot);assert.equal(reject.stats.unsupported,1);
    assert.equal(V.createBuildingExperiment(C,grid).rewrite(source),source);
});

test('affine correction still rejects a nonlinear displacement outside the 10cm budget',()=>{
    const C=require('../../web/cesium/index.cjs');
    // Piecewise bilinear model with a steep local peak at an interior grid
    // node: a centre/edge-only test could miss this non-affine variation.
    const x=8.175,y=47.38333333333333;
    const custom={reference:'ln02',covers:()=>true,offset:(lon,lat)=>48+Math.max(0,1-Math.abs(lon-x)*120)*Math.max(0,1-Math.abs(lat-y)*120)};
    const region=[x-.01,y-.01,x+.01,y+.01].map(C.Math.toRadians).concat(400,450);
    const source={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri:'a.b3dm'}}};
    const experiment=V.createBuildingExperiment(C,custom,{nationwide:true});
    assert.equal(experiment.rewrite(source).root.transform,undefined);
    assert.equal(experiment.stats.skipReasons['affine-budget'],1);
    assert.equal(experiment.stats.affineCorrected,0);
});

test('affine parent does not double-correct descendants and survives header partitioning',async()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4,P=C.Cartesian3;
    const {partition}=require('../../web/features/scene/scene_tile_loading.js');
    const sample=require('../fixtures/vertical_reference/providers/swiss-streamed-20261211.json').buildings.experiment.skippedSamples[0];
    const r=sample.region,lon=(r[0]+r[2])/2,lat=(r[1]+r[3])/2;
    const anchor=P.fromRadians(lon,lat,500),frame=C.Transforms.eastNorthUpToFixedFrame(anchor);
    const small=[lon-1e-6,lat-1e-6,lon+1e-6,lat+1e-6,400,600];
    const children=Array.from({length:8},(_,i)=>({boundingVolume:{region:small},geometricError:0,
        content:{uri:i===0?'https://foreign.invalid/unmodified.b3dm':`child${i}.b3dm`}}));
    const source={asset:{version:'1.0'},root:{boundingVolume:{region:r},transform:M.pack(frame,[]),geometricError:100,content:{uri:sample.uri},children}};
    const e=V.createBuildingExperiment(C,grid,{nationwide:true}),fixed=e.rewrite(source,M.IDENTITY,sample.manifest);
    assert.equal(e.stats.affineCorrected,1);assert.equal(e.stats.corrected,8);
    const parts=new Map(),fragmented=await partition(fixed,sample.manifest,{maxNodes:4,makeUrl:j=>{const u='blob:fixture/'+parts.size;parts.set(u,j);return u;}});
    assert.ok(parts.size>0);
    function matrices(root){const result=new Map();function visit(node,parent){const world=M.multiply(parent,node.transform?M.unpack(node.transform):M.IDENTITY,new M());const uri=node.content?.uri;
        if(parts.has(uri))visit(parts.get(uri).root,world);
        else if(uri)result.set(new URL(uri,sample.manifest).href,world);
        for(const child of node.children||[])visit(child,world);
    }visit(root,M.IDENTITY);return result;}
    const before=matrices(fixed.root),after=matrices(fragmented.root);
    assert.equal(after.size,before.size);
    for(const [uri,m] of before){assert.ok(M.equalsEpsilon(m,after.get(uri),1e-7));
        if(uri.includes('foreign.invalid'))assert.ok(M.equalsEpsilon(m,frame,1e-7));
        else {const actual=M.multiplyByPoint(m,P.ZERO,new P());const target=P.fromRadians(lon,lat,500+grid.offset(C.Math.toDegrees(lon),C.Math.toDegrees(lat)));assert.ok(P.distance(actual,target)<.1);}}
});


test('live national root/0 external JSON box is expanded without modifying source transforms',()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4;
    const box=[4300000,600000,4600000,200000,0,0,0,200000,0,0,0,200000];
    const ext={boundingVolume:{box},geometricError:20,refine:'REPLACE',content:{uri:'20261116/sb2_0/tileset.json'}};
    const source={asset:{version:'1.0'},root:{boundingVolume:{box},geometricError:100,children:[ext]}};
    const e=V.createBuildingExperiment(C,grid,{nationwide:true});const before=JSON.stringify(source);const fixed=e.rewrite(source);
    assert.notEqual(fixed,source);assert.equal(JSON.stringify(source),before);
    assert.equal(e.stats.cartesianContainers,2);assert.equal(e.stats.external,1);assert.equal(e.stats.unsupported??0,0);
    assert.equal(fixed.root.children[0].content,ext.content);assert.equal(fixed.root.children[0].transform,undefined);
    assert.equal(fixed.root.children[0].boundingVolume.box[3],box[3]+61);
    const region=[8.179,47.386,8.181,47.388].map(C.Math.toRadians).concat(400,450);
    const json={asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:0,content:{uri:'a.b3dm'}}};
    const out=e.rewrite(json,M.IDENTITY,'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/sb2_0/tileset.json');
    assert.equal(e.stats.corrected,1);assert.equal(e.rewrite(out),out);assert.equal(e.stats.corrected,1);
    const foreign={...source,root:{...source.root,children:[{...ext,content:{uri:'https://example.org/tileset.json'}}]}};
    assert.equal(e.rewrite(foreign),foreign);assert.equal(e.stats.unsupported,1);
});


test('opt-in national infrastructure experiment accepts structural box JSON references without promoting provider',()=>{
    const C=require('../../web/cesium/index.cjs'),box=[4300000,600000,4600000,200000,0,0,0,200000,0,0,0,200000];
    const source={asset:{version:'1.0'},root:{boundingVolume:{box},geometricError:10,content:{uri:'20261116/tileset.json'}}};
    const e=V.createStructuresExperiment(C,grid,{nationwide:true});const out=e.rewrite(source);
    assert.notEqual(out,source);assert.equal(e.stats.cartesianContainers,1);assert.equal(e.stats.corrected,0);assert.equal(V.describe('swissStructures').reference,'unverified');
});

test('live 20260520 infrastructure skip regions are certified or quarantined, never raw LN02 inside the experiment',()=>{
    const C=require('../../web/cesium/index.cjs'),source=require('../fixtures/vertical_reference/providers/swiss-structures-20261211.json');
    assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync('test/fixtures/vertical_reference/providers/swiss-structures-20261211.json')).digest('hex'),'c29b87132cba2e6d3947c358fad27fd85fea533ca19e7575425666c2533189c8');
    const samples=source.experiment.skippedSamples,e=V.createStructuresExperiment(C,grid,{nationwide:true});
    assert.equal(samples.length,64);assert.deepEqual(source.experiment.skipReasons,{'tile-too-large':2099,'approximation-budget':124});
    let accepted=0,rejected=0;
    for(const sample of samples){
        const h={asset:{version:'1.0'},root:{boundingVolume:{region:sample.region},geometricError:0,content:{uri:sample.uri}}};
        const out=e.rewrite(h,C.Matrix4.IDENTITY,sample.manifest);
        assert.ok(h.root.content,'Original header stays untouched');
        if(out.root.content){assert.ok(out.root.transform);accepted++;}
        else {assert.equal(out.root.transform,undefined);rejected++;const r=sample.region;assert.equal(e.coverageAt({longitude:C.Math.toDegrees((r[0]+r[2])/2),latitude:C.Math.toDegrees((r[1]+r[3])/2)}),'quarantined');}
    }
    assert.equal(accepted,47);assert.equal(rejected,17);assert.equal(e.stats.corrected,47);assert.equal(e.stats.quarantined,17);
    assert.ok(e.stats.oversizeAttempted>0);assert.ok(e.stats.affineCorrected>0);assert.ok(e.stats.maxAffineBoundM<=.1);
});

test('rejected infrastructure parent leaves valid children reachable and unknown formats fail closed',()=>{
    const C=require('../../web/cesium/index.cjs'),e=V.createStructuresExperiment(C,grid,{nationwide:true});
    const r=[6,46,10,47].map(C.Math.toRadians).concat(400,900),small=[8.54,47-0.5,8.541,47-0.499].map(C.Math.toRadians).concat(400,450);
    const h={asset:{version:'1.0'},root:{boundingVolume:{region:r},geometricError:100,refine:'REPLACE',content:{uri:'a.b3dm'},children:[{boundingVolume:{region:small},geometricError:0,content:{uri:'b.b3dm'}}]}};
    const out=e.rewrite(h);assert.equal(out.root.content,undefined);assert.ok(out.root.children[0].content);assert.ok(out.root.children[0].transform);
    assert.equal(e.coverageAt({longitude:8,latitude:46.5}),'quarantined');
    const east=m=>10+C.Math.toDegrees(m/(6378137*Math.cos(C.Math.toRadians(46.5))));
    assert.equal(e.coverageAt({longitude:east(9),latitude:46.5}),'quarantined','10 m longitude padding uses local latitude');
    assert.equal(e.coverageAt({longitude:east(12),latitude:46.5}),'not-quarantined');
    assert.throws(()=>e.rewrite({...h,root:{...h.root,content:{uri:'unknown.pnts'}}}),/Unqualified structures manifest/);
    assert.equal(e.coverageAt({longitude:8,latitude:46.5}),'unknown');
});

test('bridge profile controls preserve source UUID, route bends, endpoints and bounded sampling',()=>{
    const id='{5D51F25F-57AC-4574-9E4F-29BD4E724CCE}',axis=[{longitude:8.052147,latitude:46.295329},{longitude:8.053,latitude:46.296},{longitude:8.054,latitude:46.2958}];
    const p=V.bridgeProfileControls(axis,id,25);assert.ok(p.length>3&&p.length<=64);
    assert.deepEqual([p[0].longitude,p[0].latitude],[axis[0].longitude,axis[0].latitude]);
    assert.deepEqual([p.at(-1).longitude,p.at(-1).latitude],[axis.at(-1).longitude,axis.at(-1).latitude]);
    assert.ok(p.every((x,i)=>x.featureId===id&&x.featureProperty==='UUID'&&(!i||x.alongM>p[i-1].alongM)));
    assert.throws(()=>V.bridgeProfileControls(axis,'missing',25),/Invalid/);
    assert.throws(()=>V.bridgeProfileControls([axis[0],axis[0]],id,25),/Invalid/);
});

test('native building CPU marker is restricted to corrected official pinned b3dm/GLB content and snapshots the rendered transform',()=>{
    const C=require('../../web/cesium/index.cjs'),M=C.Matrix4;
    const base='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/sb2_0/tileset.json';
    const r=[8.179,47.386,8.181,47.388].map(C.Math.toRadians).concat(400,450);
    const mk=uri=>({asset:{version:'1.0'},root:{boundingVolume:{region:r},geometricError:0,content:{uri}}});
    const e=V.createBuildingExperiment(C,grid,{nationwide:true,buildingCpu:true});
    for(const name of ['model.b3dm','model.glb']){
        const fixed=e.rewrite(mk(name),M.IDENTITY,base),tile={_header:fixed.root,computedTransform:M.unpack(fixed.root.transform)};
        assert.ok(fixed.root.extras.fpvBuildingCpu);const buffer=new ArrayBuffer(32),url=new URL(name,base).href;
        const capture=e.prepareHeaderCpu(tile,{url},buffer,0,{upAxis:'Y'});
        assert.ok(capture?.cpuSource.building);assert.equal(capture.buffer,buffer);assert.deepEqual(capture.cpuSource.sourceToEcef,M.pack(tile.computedTransform,[]));
        assert.equal(e.prepareHeaderCpu({...tile,_header:{}},{url},buffer,0,{upAxis:'Y'}),null);
        assert.equal(e.prepareHeaderCpu(tile,{url:url.replace('20261116','20261117')},buffer,0,{upAxis:'Y'}),null);
    }
    assert.equal(e.rewrite(mk('model.glb'),M.IDENTITY,base.replace('20261116','20261117')).root.extras?.fpvBuildingCpu,undefined);
    assert.equal(V.createBuildingExperiment(C,grid,{nationwide:true}).rewrite(mk('model.b3dm'),M.IDENTITY,base).root.extras?.fpvBuildingCpu,undefined);
});
