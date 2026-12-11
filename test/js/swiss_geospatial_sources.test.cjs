'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Sources=require('../../web/core/swiss_geospatial_sources.generated.js');
const Maps=require('../../web/offline_maps.js');
const Providers=require('../../web/features/map/map_providers.js');
const Preparation=require('../../web/features/offline/offline_preparation_engine.js');
const fs=require('node:fs');

test('generated provider descriptors are immutable and preserve explicit usage restrictions',()=>{
  assert.equal(Sources.schemaVersion,1);
  assert.equal(Object.keys(Sources.datasets).length,47);
  const ids=new Set();
  for(const entry of Object.values(Sources.datasets)){
    assert.ok(!ids.has(entry.datasetId));ids.add(entry.datasetId);
    for(const key of ['provider','publisher','metadataEndpoint','edition','horizontalReference','verticalReference','attribution','licenseUrl','caching','redistribution','formats'])assert.ok(Object.hasOwn(entry,key),key);
    assert.ok(Object.isFrozen(entry.services));
    for(const url of Object.values(entry.services))assert.equal(new URL(url).protocol,'https:');
  }
  assert.equal(Sources.datasets.forestVhi.datasetId,'ch.swisstopo.swisseo_vhi_v200');
  assert.equal(Sources.datasets.vegetationVhi.caching,'metadata-only');
  assert.equal(Sources.datasets.vegetationVhi.stacCollectionId,Sources.datasets.forestVhi.datasetId);
  assert.equal(Sources.datasets.vegetationVhi.services.stac,Sources.datasets.forestVhi.services.stac);
  assert.notEqual(Sources.datasets.vegetationVhi.datasetId,Sources.datasets.forestVhi.datasetId);
  assert.ok(new RegExp(Sources.datasets.vegetationVhi.stacAssetPattern).test('swisseo_vhi_v200_mosaic_1991-01-01t235959_vegetation-30m.tif'));
  assert.ok(!new RegExp(Sources.datasets.vegetationVhi.stacAssetPattern).test('swisseo_vhi_v200_mosaic_1991-01-01t235959_forest-30m.tif'));
  assert.equal(Sources.datasets.satellite.caching,'stream-only');
  assert.equal(Sources.datasets.surfaceLidar.datasetId,'ch.swisstopo.swisssurface3d');
  assert.equal(Sources.datasets.surfaceLidar.caching,'explicit-developer-download');
  assert.equal(Sources.datasets.surfaceLidar.redistribution,'not-authorized-by-registry');
  assert.equal(Sources.discovery.swissgeo.runtimeAdapter,false);
});
test('legacy map and offline requests keep the same official endpoints',()=>{
  assert.equal(Maps.source('terrain/layer.json'),'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/layer.json');
  assert.equal(Maps.source('terrain/20260101/2/3/1.terrain'),'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20260101/2/3/1.terrain');
  assert.equal(Maps.source('imagery/topographic/2/2/1.jpeg'),'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/2/2/1.jpeg');
  assert.equal(Maps.source('imagery/satellite/2/2/1.jpeg'),null);
  assert.equal(Preparation.collections.terrain,Sources.datasets.terrainRaster.datasetId);
  assert.equal(Preparation.collections.satellite,Sources.datasets.satelliteRaster.datasetId);
  assert.ok(Providers);
  assert.match(fs.readFileSync('web/offline_preparation_worker.js','utf8'),/importScripts\('core\/swiss_geospatial_sources.generated.js'/);
});
test('offline preparation rejects widened or foreign STAC continuation without asset downloads',async()=>{
  const c={west:8.5,south:47.3,east:8.51,north:47.31};
  for(const modify of [u=>u.searchParams.set('bbox','0,0,10,10'),u=>u.searchParams.append('limit','1'),u=>u.hostname='example.org']){
    let count=0;
    await assert.rejects(Preparation.discover(c,'terrain',{json:async href=>{count++;const u=new URL(href);modify(u);return {type:'FeatureCollection',features:[],links:[{rel:'next',href:u.href}]};}}));
    assert.equal(count,1);
  }
});
