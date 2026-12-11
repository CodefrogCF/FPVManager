const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../../web/features/infrastructure/bridge_offline_index.js'),T=require('../../web/features/infrastructure/tunnel_offline_index.js');
const center={longitude:8.4,latitude:46.8},cell=T.key(8.4,46.8);
function catalogue(){return {schemaVersion:1,generated:true,fixture:false,source:'OpenStreetMap (Geofabrik Switzerland extract)',license:'ODbL-1.0',tileDegrees:.25,sourceSha256:'a'.repeat(64),snapshotDateUtc:'2026-12-11T00:00:00Z',entries:[['way',123,0,{highway:'primary',bridge:'yes'},[[8.38,46.8],[8.42,46.8]]],['node',124,0,{'bridge:support':'pier'},[[8.4,46.8]]],['way',123,1,{highway:'primary',bridge:'yes'},[[8.4,46.8],[8.405,46.8]]],['way',125,0,{highway:'primary',bridge:'yes'},[[8.46,46.85],[8.47,46.85]]]],tiles:{[cell]:[0,1,2,3]}};}
test('offline index fetches once, admits crossing segments and mapped piers, keeps distinct parts',async()=>{
    let calls=0;const i=B.create({fetcher:async url=>{calls++;assert.equal(url,B.URL);return {ok:true,text:async()=>JSON.stringify(catalogue())};}});
    const [a,b]=await Promise.all([i.query(center),i.query(center)]);assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(i.status().state,'ready');assert.equal(a.elements.length,3);
    assert.deepEqual(a.elements.filter(e=>e.id===123).map(e=>e.part).sort(),[0,1]);assert.equal(a.elements.find(e=>e.id===124).lon,8.4);assert.equal(a.elements.find(e=>e.id===125),undefined);
    assert.equal(await i.query({longitude:0,latitude:0}),null);
});
test('missing/placeholder index is unavailable, not a successful empty search, with retry backoff',async()=>{
    let calls=0,now=1000;const i=B.create({now:()=>now,fetcher:async()=>{calls++;return {ok:true,text:async()=>JSON.stringify({...catalogue(),generated:false})};}});
    assert.equal(await i.query(center),null);assert.equal(i.status().state,'unavailable');assert.equal(await i.query(center),null);assert.equal(calls,1);now+=61000;await i.query(center);assert.equal(calls,2);
    assert.throws(()=>B.verify({...catalogue(),fixture:true}),/missing or invalid/);assert.throws(()=>B.verify({...catalogue(),tiles:{[cell]:[99]}}),/Invalid bridge tile/);
});
