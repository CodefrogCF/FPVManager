'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../../web/cesium/index.cjs');
const P=require('../../web/features/map/map_providers.js');
const bounds=P.regionalBounds;
const candidate={latitude:52.484197,longitude:13.789789};

test('Ruedersdorf lies within the documented official Berlin/Brandenburg WMS rectangle',()=>{
    assert.ok(candidate.longitude>=bounds[0]&&candidate.longitude<=bounds[2]);
    assert.ok(candidate.latitude>=bounds[1]&&candidate.latitude<=bounds[3]);
    assert.ok(bounds[1]>50&&bounds[3]<55,'regional coverage cannot become a global imagery replacement');
});

test('country-wide CC BY basemap.de WMS plus detailed Brandenburg sources',()=>{
    const adapter=P.createAdapters(C);
    const nationwide={satellite:'de_basemapde_web_raster_farbe',topographic:'de_basemapde_web_raster_farbe',relief:'de_basemapde_web_raster_combshade'};
    for(const [style,layer] of Object.entries(nationwide)){
        const providers=adapter.regionalImagery(style);
        const national=providers[0];
        assert.ok(national instanceof C.WebMapServiceImageryProvider);
        assert.equal(national.layers,layer);
        assert.equal(national.rectangle.west,C.Math.toRadians(P.germanyBounds[0]));
        assert.equal(national.rectangle.north,C.Math.toRadians(P.germanyBounds[3]));
        assert.match(national.credit.html,/CC BY 4\.0/);
        assert.match(national.credit.html,/bkg\.bund\.de/);
        assert.match(national.credit.html,/verändert/);
        assert.equal(national.credit.showOnScreen,true);
        assert.match(national.credit.html,/creativecommons.org\/licenses\/by\/4.0/);
        assert.equal(adapter.describeRegionalImagery(style).licenseName,'CC BY 4.0');
        if(style==='topographic')assert.equal(providers.length,1);
        else{
            assert.equal(providers.length,2);
            const local=providers[1];
            assert.equal(local.layers,style==='satellite'?'bebb_dop20c':'dgmshade');
            assert.equal(local.rectangle.west,C.Math.toRadians(bounds[0]));
            assert.equal(local.rectangle.north,C.Math.toRadians(bounds[3]));
            assert.match(local.credit.html,/GeoBasis-DE\/LGB/);
            assert.match(local.credit.html,/Geoportal Berlin/);
            assert.equal(local.credit.showOnScreen,false);
            assert.match(local.credit.html,/govdata.de\/dl-de\/by-2-0/);
            assert.match(adapter.describeLocalRegionalImagery(style).licenseUri,/dl-de\/by-2-0/);
        }
    }
    assert.throws(()=>adapter.regionalImagery('other'),/Unknown regional map style/);
});

test('regional WMS is remote-only and never uses Swiss offline cache data',()=>{
    assert.deepEqual(P.createAdapters(C,{cacheOnly:true}).regionalImagery('satellite'),[]);
    assert.deepEqual(P.createAdapters(C).regionalImagery('satellite',true),[]);
    assert.deepEqual(P.createAdapters(C,{regionalImagery:false}).regionalImagery('satellite'),[]);
    assert.deepEqual(P.createAdapters(C,{imagery:{}}).regionalImagery('satellite'),[]);
    const offline={cacheRoot:'https://example.invalid/offline/',prepared:{packageId:'a'.repeat(64)}};
    assert.deepEqual(P.createAdapters(C,offline).regionalImagery('satellite'),[]);
});

test('Cesium 1.145 supports a WGS84 georeferenced model matrix at the Ruedersdorf anchor',()=>{
    const pose=C.Cartesian3.fromDegrees(candidate.longitude,candidate.latitude,0);
    const matrix=C.Transforms.eastNorthUpToFixedFrame(pose);
    const inverse=C.Matrix4.inverseTransformation(matrix,new C.Matrix4());
    const local=C.Matrix4.multiplyByPoint(inverse,pose,new C.Cartesian3());
    assert.ok(C.Cartesian3.magnitude(local)<1e-5);
    assert.equal(typeof C.Model.fromGltfAsync,'function');
    // Geometry/rendering of the actual 44.2 MB Ruedersdorf GLB is NOT tested.
});

test('official Swiss satellite retries HTTP 400 using same-layer WMS; known non-400 errors remain errors',async()=>{
    const seen=[];let error={statusCode:400};
    class XYZ{constructor(options){Object.assign(this,options);this.tileWidth=this.tileHeight=256;}requestImage(...args){seen.push(['xyz',...args]);return Promise.reject(error);}}
    class WMS{constructor(options){seen.push(['options',options]);}requestImage(...args){seen.push(['wms',...args]);return Promise.resolve('image');}}
    const adapter=P.createAdapters({...C,UrlTemplateImageryProvider:XYZ,WebMapServiceImageryProvider:WMS});
    const p=adapter.imagery('satellite');
    assert.ok(p.fpvImageryFallback);error={statusCode:503};await assert.rejects(p.requestImage(132,89,8));assert.equal(p.fpvImageryFallback.wmsRequests,0);
    error={statusCode:400};for(let i=0;i<4;i++)assert.equal(await p.requestImage(132,89,8),'image');
    assert.equal(p.fpvImageryFallback.xyzFailures,1);assert.equal(p.fpvImageryFallback.wmsRequests,4);assert.equal(p.fpvImageryFallback.negativeTileHits,3);assert.equal(p.fpvImageryFallback.usingWms,false);
    await p.requestImage(133,89,8);await p.requestImage(134,89,8);assert.equal(p.fpvImageryFallback.usingWms,true);
    const before=p.fpvImageryFallback.xyzRequests;await p.requestImage(135,89,8);assert.equal(p.fpvImageryFallback.xyzRequests,before);
    error={statusCode:503};await assert.rejects(p.requestImage(267,178,9));assert.equal(p.fpvImageryFallback.xyzRequests,before+1,'a different level is not in backoff');
    const opts=seen.find(x=>x[0]==='options')[1];assert.equal(opts.layers,'ch.swisstopo.swissimage');assert.equal(opts.tilingScheme,p.tilingScheme);assert.equal(opts.parameters.format,'image/jpeg');
});

test('SWISSIMAGE coarse levels use WMS directly without sending failing XYZ requests',async()=>{
    let xyz=0,wms=0;
    class XYZ{constructor(options){Object.assign(this,options);this.tileWidth=this.tileHeight=256;}requestImage(){xyz++;return Promise.resolve('xyz');}}
    class WMS{requestImage(){wms++;return Promise.resolve('wms');}}
    const provider=P.createAdapters({...C,UrlTemplateImageryProvider:XYZ,WebMapServiceImageryProvider:WMS}).imagery('satellite');
    assert.equal(await provider.requestImage(0,0,0),'wms');assert.equal(await provider.requestImage(1,0,1),'wms');
    assert.equal(await provider.requestImage(4,2,3),'xyz');assert.equal(xyz,1);assert.equal(wms,2);
    assert.equal(provider.fpvImageryFallback.coarseWms,2);assert.equal(provider.fpvImageryFallback.xyzFailures,0);
});

test('WMTS layer matrix limits and formats determine safe XYZ routing',()=>{
    const n=(localName,textContent='',children=[])=>({localName,textContent,children});
    const matrix=(z)=>n('TileMatrix','',[n('Identifier',String(z)),n('MatrixWidth',String(2**z)),n('MatrixHeight',String(2**z))]);
    const limits=n('TileMatrixLimits','',[n('TileMatrix','8'),n('MinTileCol','130'),n('MaxTileCol','135'),n('MinTileRow','87'),n('MaxTileRow','90')]);
    const layer=n('Layer','',[n('Identifier','ch.swisstopo.swissimage'),n('Format','image/jpeg'),n('Style','',[n('Identifier','default')]),n('Dimension','',[n('Identifier','Time'),n('Default','current')]),n('TileMatrixSetLink','',[n('TileMatrixSet','3857'),n('TileMatrixSetLimits','',[limits])])]);
    const doc={documentElement:n('Capabilities','',[n('Contents','',[layer,n('TileMatrixSet','',[n('Identifier','3857'),matrix(8),matrix(9)])])])};
    const meta=P.parseSatelliteCapabilities(doc);
    assert.equal(meta.minimumLevel,8);assert.equal(meta.maximumLevel,8);
    assert.equal(P.satelliteTileRoute(meta,133,88,8),'xyz');
    assert.equal(P.satelliteTileRoute(meta,136,88,8),'metadata-coverage-wms');
    assert.equal(P.satelliteTileRoute(meta,133,88,9),'metadata-level-wms');
    assert.equal(P.satelliteTileRoute({...meta,xyzCompatible:false},133,88,8),'metadata-format-wms');
    assert.throws(()=>P.parseSatelliteCapabilities({documentElement:n('parsererror')}),/Invalid/);
});

test('all recorded north-of-Switzerland failures are filtered before the network, but border tiles survive',async()=>{
    const bad=[[3,4,1],[4,8,3],[2,2,0],[4,8,4],[5,16,9],[5,16,10],[6,33,21],[3,4,0],[7,66,43],[7,67,43],[8,133,87],[8,134,87],[8,132,87],[8,135,87],[8,134,86],[8,133,86],[5,17,9],[5,17,10],[6,32,21],[7,65,43],[6,34,21],[7,68,43]];
    // Every recorded failure is disjoint from the generous Swiss envelope.
    const disjoint=bad.filter(([z,x,y])=>!P.satelliteIntersectsCoverage(x,y,z));
    assert.equal(disjoint.length,bad.length);
    let xyz=0,wms=0;
    class XYZ{constructor(o){Object.assign(this,o);}requestImage(){xyz++;return Promise.resolve('xyz');}}
    class WMS{requestImage(){wms++;return Promise.resolve('wms');}}
    const p=P.createAdapters({...C,UrlTemplateImageryProvider:XYZ,WebMapServiceImageryProvider:WMS}).imagery('satellite');
    for(const [z,x,y] of disjoint)assert.deepEqual(await p.requestImage(x,y,z),{width:1,height:1});
    assert.equal(xyz,0);assert.equal(wms,0);assert.equal(p.fpvImageryFallback.outsideCoverage,disjoint.length);
    assert.equal(await p.requestImage(133,88,8),'xyz');assert.equal(xyz,1);
});

test('WMTS linked matrix aliases are accepted only with explicit EPSG 3857 CRS',()=>{
    const n=(localName,textContent='',children=[])=>({localName,textContent,children});
    const matrix=n('TileMatrix','',[n('Identifier','GoogleMapsCompatible:8'),n('MatrixWidth','256'),n('MatrixHeight','256')]);
    const layer=n('Layer','',[n('Identifier','ch.swisstopo.swissimage'),n('Format','image/jpeg'),n('Style','',[n('Identifier','default')]),n('TileMatrixSetLink','',[n('TileMatrixSet','GoogleMapsCompatible')])]);
    const crs=n('SupportedCRS','urn:ogc:def:crs:EPSG::3857');
    const doc={documentElement:n('Capabilities','',[n('Contents','',[layer,n('TileMatrixSet','',[n('Identifier','GoogleMapsCompatible'),crs,matrix])])])};
    assert.equal(P.parseSatelliteCapabilities(doc).levels.get(8).matrixId,'GoogleMapsCompatible:8');
    crs.textContent='urn:ogc:def:crs:EPSG::2056';assert.throws(()=>P.parseSatelliteCapabilities(doc),/matrix set unavailable/);
});

test('advertised same-layer REST WMTS format/style can replace incompatible fixed JPEG template; untrusted host cannot',()=>{
    const n=(localName,textContent='',children=[],attrs={})=>({localName,textContent,children,getAttribute:key=>attrs[key]??null});
    const matrix=n('TileMatrix','',[n('Identifier','GoogleMapsCompatible:8'),n('MatrixWidth','256'),n('MatrixHeight','256')]);
    const resource=n('ResourceURL','',[],{resourceType:'tile',format:'image/png',template:'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/{Style}/{Time}/{TileMatrixSet}/{TileMatrix}/{TileCol}/{TileRow}.png'});
    const layer=n('Layer','',[n('Identifier','ch.swisstopo.swissimage'),n('Format','image/png'),n('Style','',[n('Identifier','standard')],{isDefault:'true'}),n('Dimension','',[n('Identifier','Time'),n('Default','current')]),n('TileMatrixSetLink','',[n('TileMatrixSet','GoogleMapsCompatible')]),resource]);
    const doc={documentElement:n('Capabilities','',[n('Contents','',[layer,n('TileMatrixSet','',[n('Identifier','GoogleMapsCompatible'),n('SupportedCRS','urn:ogc:def:crs:EPSG::3857'),matrix])])])};
    const meta=P.parseSatelliteCapabilities(doc);assert.equal(meta.xyzCompatible,false);assert.equal(meta.xyzChecks.jpeg,false);assert.equal(meta.chosenStyle,'standard');assert.equal(meta.restFormat,'image/png');
    assert.equal(meta.restTemplate,'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/standard/current/GoogleMapsCompatible/{wmtsMatrix}/{x}/{y}.png');
    assert.equal(P.satelliteTileRoute(meta,133,88,8),'metadata-wmts');assert.equal(P.satelliteTileRoute(meta,133,88,9),'metadata-level-wms');
    const old=resource.getAttribute;resource.getAttribute=k=>k==='template'?'https://example.test/ch.swisstopo.swissimage/{TileMatrix}/{TileCol}/{TileRow}.png':old(k);
    assert.equal(P.parseSatelliteCapabilities(doc).restTemplate,null);
});
