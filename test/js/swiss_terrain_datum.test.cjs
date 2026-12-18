const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const C=require('../../web/cesium/index.cjs');
const {swissHeightGrid,correctSwissTile,wrapSwissTerrainProvider}=require('../../web/features/terrain/terrain_service.js');
const bytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin');
const buffer=()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
const grid=swissHeightGrid(buffer());
const controls=[
 [8.17981,47.387235,405.2,47.86369896],
 [8.23361,47.4436,394.9,47.83106302],
 [8.56778,46.55625,2087.5,51.98424316],
 [8.3377,46.5615,2164.5,52.35523021],
 [8.548298,46.373529,683.1,51.90985951],
];
function tile(rect,low=405,high=425){
 const ellipsoid=C.Ellipsoid.WGS84;
 const box=C.OrientedBoundingBox.fromRectangle(rect,low,high,ellipsoid);
 return new C.QuantizedMeshTerrainData({quantizedVertices:new Uint16Array([0,32767,0,32767,0,0,32767,32767,0,0,32767,32767]),
 indices:new Uint16Array([0,1,2,1,3,2]),minimumHeight:low,maximumHeight:high,
 boundingSphere:C.BoundingSphere.fromOrientedBoundingBox(box),orientedBoundingBox:box,horizonOcclusionPoint:new C.Cartesian3(1,1,1),
 westIndices:[0,2],southIndices:[0,1],eastIndices:[1,3],northIndices:[2,3],westSkirtHeight:10,southSkirtHeight:10,eastSkirtHeight:10,northSkirtHeight:10,childTileMask:15});
}
test('bundled grid agrees with all five measured LN02 conversion offsets',()=>{
 for(const [lon,lat,raw,expected] of controls){
   const offset=grid.offset(lon,lat);
   assert.ok(Math.abs(offset-expected)<0.02,`${lon}, ${lat}: ${offset}, expected ${expected}`);
   const r=C.Rectangle.fromDegrees(lon-0.001,lat-0.001,lon+0.001,lat+0.001);
   const original=tile(r,raw,raw),corrected=correctSwissTile(C,original,r,C.Ellipsoid.WGS84,grid);
   const h=corrected.interpolateHeight(r,C.Math.toRadians(lon),C.Math.toRadians(lat));
   assert.ok(Math.abs(h-raw-expected)<0.03,`mesh interpolation ${h}`);
   assert.equal(original._minimumHeight,raw);
   assert.deepEqual(corrected._indices,original._indices);
   assert.deepEqual(corrected._quantizedVertices.slice(0,8),original._quantizedVertices.slice(0,8));
   assert.ok(corrected._boundingSphere.radius>0);
 }
});
test('no extrapolation, invalid grids or nodata cells',()=>{
 assert.equal(grid.offset(0,0),null);assert.equal(grid.offset(NaN,47),null);
 assert.equal(grid.covers([0,0,180,90]),false);
 const copy=buffer();new DataView(copy).setUint32(8,2,true);assert.throws(()=>swissHeightGrid(copy),/grid/);
 const bad=buffer();const d=new DataView(bad),x=Math.floor((8.2-5.85)*120),y=Math.floor((47.85-47.4)*120);d.setFloat32(40+(y*559+x)*4,-9999,true);
 const broken=swissHeightGrid(bad);assert.equal(broken.offset(8.2,47.4),null);assert.equal(broken.covers([8.199,47.399,8.201,47.401]),false);
});
test('provider wrapper preserves request deferral, does not double-correct, and withholds unqualified samples',async()=>{
 const scheme=new C.GeographicTilingScheme();
 const pos=C.Cartographic.fromDegrees(8.17981,47.387235),xy=scheme.positionToTileXY(pos,14);
 const rect=scheme.tileXYToRectangle(xy.x,xy.y,14),source=tile(rect),root=tile(scheme.tileXYToRectangle(1,0,0));
 const provider={tilingScheme:scheme,requestTileGeometry:(x,y,z,request)=>request==='defer'?undefined:Promise.resolve(z===0?root:source)};
 wrapSwissTerrainProvider(C,provider,grid);
 assert.equal(provider.requestTileGeometry(xy.x,xy.y,14,'defer'),undefined);
 const first=await provider.requestTileGeometry(xy.x,xy.y,14);
 assert.equal(await provider.requestTileGeometry(xy.x,xy.y,14),first);
 assert.equal(wrapSwissTerrainProvider(C,provider,grid),provider);
 assert.ok(first.interpolateHeight(rect,pos.longitude,pos.latitude)>450);
 assert.equal((await provider.requestTileGeometry(1,0,0)).interpolateHeight(rect,pos.longitude,pos.latitude),undefined);
 assert.deepEqual(provider.fpvSwissDatumTest.stats,{correctedTiles:1,unqualifiedTiles:1,failedTiles:0});
});
test('adjacent fine tiles agree on corrected shared edge within height quantization',()=>{
 const scheme=new C.GeographicTilingScheme();const point=C.Cartographic.fromDegrees(8.18,47.3873),xy=scheme.positionToTileXY(point,12);
 const a=scheme.tileXYToRectangle(xy.x,xy.y,12),b=scheme.tileXYToRectangle(xy.x+1,xy.y,12);
 const aa=correctSwissTile(C,tile(a),a,scheme.ellipsoid,grid),bb=correctSwissTile(C,tile(b),b,scheme.ellipsoid,grid);
 for(const t of [0,0.5,1]){const lat=a.south+t*a.height;assert.ok(Math.abs(aa.interpolateHeight(a,a.east,lat)-bb.interpolateHeight(b,b.west,lat))<0.002);}
});

test('Cesium public sampler reads the corrected mesh without a separate correction pass',async()=>{
 const scheme=new C.GeographicTilingScheme();const point=C.Cartographic.fromDegrees(8.17981,47.387235),z=14;
 const xy=scheme.positionToTileXY(point,z),rect=scheme.tileXYToRectangle(xy.x,xy.y,z);
 const provider={tilingScheme:scheme,requestTileGeometry:()=>Promise.resolve(tile(rect,405.2,405.2))};
 wrapSwissTerrainProvider(C,provider,grid);
 const [p]=await C.sampleTerrain(provider,z,[point],true);
 assert.ok(Math.abs(p.height-453.06369896)<0.03,`${p.height}`);
});

test('official adapter opt-in loads only a local grid; default, custom and prepared providers are excluded',async()=>{
 const {createAdapters}=require('../../web/features/map/map_providers.js');
 const originalFetch=globalThis.fetch;const calls=[];const scheme=new C.GeographicTilingScheme();
 const engine={...C,CesiumTerrainProvider:{fromUrl:async(url,options)=>({tilingScheme:scheme,requestTileGeometry:()=>undefined,url,options})}};
 globalThis.fetch=async path=>{calls.push(path);return {ok:true,arrayBuffer:async()=>buffer()};};
 try{
  const raw=await createAdapters(engine).terrain();assert.equal(raw.fpvSwissDatumTest,undefined);assert.deepEqual(calls,[]);
  const fixed=await createAdapters(engine,{swissTerrainDatumTest:true}).terrain();assert.ok(fixed.fpvSwissDatumTest);assert.deepEqual(calls,['offline_height_grid.bin']);
  const custom=await createAdapters(engine,{swissTerrainDatumTest:true,terrain:{url:'https://example.invalid/terrain/',source:{id:'custom',name:'Custom',publisher:'Custom',attribution:'Custom',metadataUri:'https://example.invalid'}}}).terrain();assert.equal(custom.fpvSwissDatumTest,undefined);
  const prepared=await createAdapters(engine,{swissTerrainDatumTest:true,cacheRoot:'https://example.invalid/offline/maps/',prepared:{packageId:'a'.repeat(64),includeTerrain:true,west:8,south:47,east:9,north:48}}).terrain();assert.equal(prepared.fpvSwissDatumTest,undefined);assert.equal(calls.length,1);
 }finally{globalThis.fetch=originalFetch;}
});

test('real worker requantization matches synchronous Swiss conversion and shares the same raw tile',async()=>{
 const {Worker}=require('node:worker_threads');
 const factory=()=>{
   const w=new Worker(`const {parentPort,workerData}=require('node:worker_threads');global.FPVVerticalReference=require(workerData.vertical);global.FPVTerrain=require(workerData.terrain);global.importScripts=()=>{};global.self={postMessage:(data,transfer)=>parentPort.postMessage(data,transfer)};require(workerData.worker);parentPort.on('message',data=>self.onmessage({data}));`,{eval:true,workerData:{vertical:require.resolve('../../web/core/vertical_reference.js'),terrain:require.resolve('../../web/features/terrain/terrain_service.js'),worker:require.resolve('../../web/features/terrain/terrain_regrid_worker.js')}});
   const wrapper={postMessage:(...args)=>w.postMessage(...args),terminate:()=>w.terminate()};w.on('message',data=>wrapper.onmessage?.({data}));w.on('error',error=>wrapper.onerror?.(error));return wrapper;
 };
 const scheme=new C.GeographicTilingScheme(),pos=C.Cartographic.fromDegrees(8.17981,47.387235),xy=scheme.positionToTileXY(pos,14),rect=scheme.tileXYToRectangle(xy.x,xy.y,14),raw=tile(rect),original=raw._quantizedVertices.slice();
 const expected=correctSwissTile(C,raw,rect,scheme.ellipsoid,grid),provider={tilingScheme:scheme,requestTileGeometry:()=>Promise.resolve(raw)};
 wrapSwissTerrainProvider(C,provider,grid,{factory,minVertices:3,timeoutMs:5000,idleMs:10});
 const [a,b]=await Promise.all([provider.requestTileGeometry(xy.x,xy.y,14),provider.requestTileGeometry(xy.x,xy.y,14)]);
 assert.equal(a,b);assert.deepEqual(a._quantizedVertices,expected._quantizedVertices);assert.equal(a._minimumHeight,expected._minimumHeight);assert.equal(a._maximumHeight,expected._maximumHeight);assert.deepEqual(raw._quantizedVertices,original);
 assert.equal(provider.fpvSwissDatumTest.stats.correctedTiles,1);assert.equal(provider.fpvSwissDatumTest.workerStats.workerCompleted,1);
});

test('tagged RF-only mesh avoids render bounds and exactly matches corrected visual terrain',async()=>{
 const scheme=new C.GeographicTilingScheme(),pos=C.Cartographic.fromDegrees(8.17981,47.387235),xy=scheme.positionToTileXY(pos,14),rect=scheme.tileXYToRectangle(xy.x,xy.y,14),raw=tile(rect);
 const provider={tilingScheme:scheme,requestTileGeometry:()=>Promise.resolve(raw)};
 wrapSwissTerrainProvider(C,provider,grid);
 const request={fpvLiveTerrain:true,fpvLiveTerrainSampleOnly:true};
 const sample=await provider.requestTileGeometry(xy.x,xy.y,14,request);
 assert.equal(sample.fpvRfOnlyQuantized,true);assert.equal(sample.createMesh,undefined);assert.equal(sample._boundingSphere,undefined);
 assert.equal(await provider.requestTileGeometry(xy.x,xy.y,14,request),sample);
 const visual=await provider.requestTileGeometry(xy.x,xy.y,14);
 assert.ok(visual instanceof C.QuantizedMeshTerrainData);assert.ok(visual._boundingSphere.radius>0);assert.notEqual(sample,visual);
 for(let x=0;x<=10;x++)for(let y=0;y<=10;y++){
   const lon=rect.west+rect.width*x/10,lat=rect.south+rect.height*y/10;
   assert.equal(sample.interpolateHeight(rect,lon,lat),visual.interpolateHeight(rect,lon,lat));
 }
 assert.equal(provider.fpvSwissDatumTest.stats.correctedTiles,1);assert.equal(provider.fpvSwissDatumTest.rfStats.sampleOnlyTiles,1);
 assert.equal(provider.fpvSwissDatumTest.rfStats.sharedRequests,1);
 const root=await provider.requestTileGeometry(1,0,0,request);
 assert.equal(root.fpvRfOnlyQuantized,undefined,'never return a sampling record to root cache');
});

test('small Swiss terrain regrids avoid a worker roundtrip with exact synchronous conversion',async()=>{
 const scheme=new C.GeographicTilingScheme(),pos=C.Cartographic.fromDegrees(8.17981,47.387235),xy=scheme.positionToTileXY(pos,14),rect=scheme.tileXYToRectangle(xy.x,xy.y,14),raw=tile(rect);
 const provider={tilingScheme:scheme,requestTileGeometry:()=>Promise.resolve(raw)};
 wrapSwissTerrainProvider(C,provider,grid,{factory:()=>{throw Error('small job must not create worker');}});
 const sample=await provider.requestTileGeometry(xy.x,xy.y,14,{fpvLiveTerrain:true,fpvLiveTerrainSampleOnly:true});
 const visual=correctSwissTile(C,raw,rect,scheme.ellipsoid,grid);
 assert.equal(sample.interpolateHeight(rect,pos.longitude,pos.latitude),visual.interpolateHeight(rect,pos.longitude,pos.latitude));
 assert.equal(provider.fpvSwissDatumTest.workerStats.workerCheapFallbacks,1);
 assert.equal(provider.fpvSwissDatumTest.workerStats.workerJobs,0);
 assert.notEqual(sample._indices,raw._indices,'RF snapshot owns its index buffer');
});
