const test=require('node:test');
const assert=require('node:assert/strict');
const index=require('../../web/features/infrastructure/tunnel_offline_index.js');
const T=require('../../web/features/scene/scene_environment.js').FPVTunnelInfrastructure;
const generated={schemaVersion:1,generated:true,tileDegrees:.25,
    source:'OpenStreetMap (Geofabrik Switzerland extract)',snapshotDateUtc:'2026-11-06T00:00:00Z',
    routes:[
        [123,0,'tunnel','road','Alpine tunnel',[[8.1,46.6],[8.35,46.6]]],
        [124,0,'underpass','railway','Covered railway',[[8.3,46.61],[8.32,46.61]]]],
    tiles:{'9:4':[0],'10:4':[0,1]},
};
const response=document=>({ok:true,headers:{get:()=>null},text:async()=>JSON.stringify(document)});

test('local tunnel index validates provenance and rejects unbuilt placeholder',()=>{
    assert.equal(index.verify(generated),generated);
    assert.throws(()=>index.verify({schemaVersion:1,generated:false}),/not generated/);
    assert.throws(()=>index.verify({...generated,routes:[[123,0,'tunnel','road','Bad',[[90,0],[8.1,46.6]]]]}),/Invalid coordinates/);
});

test('viewport query finds long tunnel intersecting region despite endpoints outside',async()=>{
    let requests=0;
    const local=index.create({fetcher:async()=>{requests++;return response(generated);}});
    const region=[8.26,46.58,8.28,46.62];
    const result=await local.query(region);
    assert.equal(result.routes.length,1);
    assert.equal(result.routes[0].id,'osm:123:0');
    assert.equal(result.routes[0].source,generated.source);
    assert.equal(result.routes[0].endpointsVerified,false);
    assert.equal(result.incomplete,false);
    await local.query(region);
    assert.equal(requests,1,'once loaded, the index stays in local memory');
});

test('empty area is a valid completed offline query, not a network failure',async()=>{
    const local=index.create({fetcher:async()=>response(generated)});
    assert.deepEqual((await local.query([6.2,46.0,6.21,46.01])).routes,[]);
});

test('index rejects malformed tile references before allowing discovery',async()=>{
    const local=index.create({fetcher:async()=>response({...generated,tiles:{'9:4':[200]}})});
    await assert.rejects(()=>local.query([8.1,46.6,8.11,46.61]),/Invalid tile lookup/);
});

test('v2 catalogue preserves dimensions and suppresses closed geometry for covered ways',async()=>{
    const doc={...generated,classificationPolicy:'classified-cross-sections-v2',routeAttributes:{
        '123':{highway:'primary',tunnel:'yes','maxwidth:physical':'8 m','maxheight:physical':'4.8 m',width:'9',maxheight:'4'},
        '124':{railway:'rail',covered:'yes'}}};
    const local=index.create({fetcher:async()=>response(doc)});
    const result=await local.query([8.29,46.58,8.34,46.62]);
    const a=result.routes.find(r=>r.id==='osm:123:0'),b=result.routes.find(r=>r.id==='osm:124:0');
    assert.equal(a.widthMeters,8);assert.equal(a.heightMeters,4.8);assert.equal(a.dimensionSources.heightQuality,'physical-tag');
    assert.equal(b.generationAllowed,false);
    assert.throws(()=>index.verify({...doc,routeAttributes:{'123':doc.routeAttributes['123']}}),/Missing per-way/);
    const legacy=index.create({fetcher:async()=>response({...generated,classificationPolicy:'exclude-building-passages-v1'})});
    const old=(await legacy.query([8.29,46.58,8.34,46.62])).routes;
    assert.equal(old.find(r=>r.id==='osm:124:0').generationAllowed,false);
    assert.equal(old.find(r=>r.id==='osm:123:0').legacyAttributesMissing,true);
});
test('tagged clearances retain quality, physical dimensions outside bounds are not silently narrowed',()=>{
    for(const tags of [{tunnel:'building_passage'},{covered:'arcade'},{covered:'colonnade'},{tunnel:'culvert'},{highway:'corridor',tunnel:'yes'}])
        assert.equal(index.routeMetadata({highway:'footway',...tags}),null);
    const a=index.routeMetadata({highway:'footway',tunnel:'yes',layer:'-1',maxheight:'250 cm',width:'2,4 m'});
    assert.equal(a.heightMeters,2.5);assert.equal(a.widthMeters,2.4);assert.equal(a.explicitlySubsurface,false);
    assert.equal(a.dimensionSources.heightQuality,'legal-clearance-estimate');assert.equal(a.profile,'rectangular');
    assert.equal(index.routeMetadata({highway:'primary',tunnel:'yes','maxwidth:physical':'20'}).generationAllowed,false);
    assert.equal(index.metres('14 ft'),4.2672);assert.equal(index.metres('3;4'),null);
    assert.ok(Math.abs(index.metres(`8' 6"`)-2.5908)<1e-9);
});
test('official road width classes are estimates, not surveyed clearances',()=>{
    const a=T.parseIdentify({results:[{featureId:'1',geometry:{type:'LineString',coordinates:[[8.1,46.6],[8.11,46.6]]},properties:{KUNSTBAUTE:1000,OBJEKTART:9}}]}).routes[0];
    assert.equal(a.widthMeters,7.205);assert.equal(a.dimensionSources.widthQuality,'road-width-class');
});
