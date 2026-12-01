const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createImageryDetailController}=require('../../web/features/map/map_providers.js');
const scope={console,setTimeout,clearTimeout,URL,TextDecoder,TextEncoder,atob,btoa,
    TransformStream,ReadableStream,WritableStream,AbortController,Blob};scope.global=scope;
const C=vm.runInNewContext(fs.readFileSync(require.resolve('../../web/cesium/Cesium.js'),'utf8')+';Cesium',scope);
function fixture({resident=10,version=C.VERSION}={}){
    let time=0,reloads=0,renders=0,error=8;
    const provider=new C.UrlTemplateImageryProvider({url:'https://example.invalid/{z}/{x}/{y}.jpg',maximumLevel:19,tilingScheme:new C.WebMercatorTilingScheme()});
    provider._reload=()=>reloads++;
    const layer=new C.ImageryLayer(provider),original=layer._createTileImagerySkeletons;
    const terrain={getLevelMaximumGeometricError:()=>error},scheme=new C.GeographicTilingScheme();
    const controller=createImageryDetailController({version,residentCount:()=>resident,requestRender:()=>renders++});
    function frames(ms,step=10,options={}){for(let i=0;i<ms/step;i++){time+=step;controller.observe(time,{layer,eligible:true,targetFps:60,...options});}}
    function levels(level=14){const tile={level,rectangle:scheme.tileXYToRectangle(2**level+16,Math.floor(2**level/4),level),data:{imagery:[]}};
        layer._createTileImagerySkeletons(tile,terrain);const values=tile.data.imagery.map(v=>v.loadingImagery.level);tile.data.imagery.forEach(v=>v.freeResources());return values;}
    return {controller,layer,original,provider,terrain,frames,levels,setError:v=>error=v,get reloads(){return reloads;},get renders(){return renders;}};
}
test('pinned Cesium refines only imagery one zoom level with no terrain mutation or provider limit change',()=>{
    const f=fixture();const base=f.levels(),horizon=f.levels(9);assert.equal(base[0],14);
    f.frames(7000);assert.equal(f.controller.status().active,true);assert.equal(f.reloads,1);
    assert.ok(f.levels().every(v=>v===15));assert.deepEqual(f.levels(9),horizon);
    assert.equal(f.terrain.getLevelMaximumGeometricError(14),8);assert.equal(f.provider.maximumLevel,19);
    f.setError(.5);assert.ok(f.levels().every(v=>v===19));
    assert.equal(f.controller.status().maxRequestedLevel,19);
    f.setError(.1);assert.ok(f.levels().every(v=>v===19));
    f.frames(10000);assert.equal(f.reloads,1);
    f.controller.reset();assert.equal(f.layer._createTileImagerySkeletons,f.original);
});
test('refinement needs sustained frame headroom and settled loading; thermal or quality pressure disables it',()=>{
    const f=fixture();f.frames(10000,33);assert.equal(f.controller.status().active,false);
    f.frames(10000,10,{loading:true});assert.equal(f.controller.status().active,false);
    f.frames(8000);assert.equal(f.controller.status().active,true);
    f.frames(10,10,{thermalPressure:1});assert.equal(f.controller.status().active,false);
    f.frames(10000);assert.equal(f.controller.status().active,false,'cooldown prevents oscillation');
    f.frames(15000);assert.equal(f.controller.status().active,true);
    f.frames(10,10,{eligible:false});assert.equal(f.controller.status().active,false);assert.equal(f.reloads,1);
});
test('sustained bad frame pacing withdraws bias without forcing a texture reload',()=>{
    const f=fixture();f.frames(7000);assert.equal(f.controller.status().active,true);
    f.frames(6000,40);assert.equal(f.controller.status().active,false);assert.equal(f.reloads,1);
    assert.equal(f.levels()[0],14);
});
test('large resident sets skip bulk reload and unsupported Cesium versions stay unmodified',()=>{
    const f=fixture({resident:257});f.frames(7000);assert.equal(f.controller.status().active,true);assert.equal(f.reloads,0);assert.equal(f.levels()[0],15);
    const u=fixture({version:'1.146.0'});u.frames(7000);assert.equal(u.controller.status().active,false);assert.equal(u.layer._createTileImagerySkeletons,u.original);
});


test('fixed Quality refines immediately, regardless of FPS, loading or thermal state',()=>{
    const f=fixture();f.frames(40,40,{forced:true,loading:true,thermalPressure:2});
    assert.equal(f.controller.status().active,true);assert.equal(f.levels()[0],15);assert.equal(f.reloads,0);
    f.frames(8000,40,{forced:true,thermalPressure:2});assert.equal(f.controller.status().active,true);assert.equal(f.reloads,1);
    f.frames(40,40,{forced:false});assert.equal(f.controller.status().active,false,'switch to adaptive must earn promotion');
    f.frames(7000,10);assert.equal(f.controller.status().active,true);
});
