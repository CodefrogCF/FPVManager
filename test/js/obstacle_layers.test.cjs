const test = require('node:test');
const assert = require('node:assert/strict');
const {WMS,createWms,createVectors,createHazards} = require('../../web/features/infrastructure/obstacle_layers.js');
const {Request,RequestState,DistanceDisplayCondition,ShadowMode} = require('../../web/cesium/index.cjs');

function setup({image = () => Promise.resolve({}), yieldBatch, onFeatures,
    terrainReady = () => true, groundHeight = () => undefined} = {}) {
    const layers = [],sources = [],events = [],providers = [];
    let clock = 0, heightCalls = 0;
    const event = () => {const listeners = new Set(); return {
        addEventListener(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
        fire(...args){for(const fn of listeners)fn(...args);},get size(){return listeners.size;}
    };};
    const preRender=event(),tiles=event(),camera=event();
    let entityId = 0;
    const C = {
        DistanceDisplayCondition,ShadowMode,
        RequestState,
        WebMercatorTilingScheme:class { positionToTileXY() { return {x:133,y:90}; } },
        WebMapServiceImageryProvider:class { constructor(options) {
            Object.assign(this,options); providers.push(this);
            this.errorEvent = {addEventListener:fn => {this.onError=fn; return () => {this.onError=null;};}};
        } requestImage(...args) { return image(...args); } },
        ImageryLayer:class {constructor(provider,options) {Object.assign(this,options);this.imageryProvider=provider;}},
        Credit:class {constructor(html,onScreen) {Object.assign(this,{html,onScreen});}},
        Rectangle:{fromDegrees:(...bounds) => bounds},Cartographic:{fromDegrees:(lon,lat) => ({lon,lat})},
        CustomDataSource:class {constructor(name) {this.name=name;const values=[];
            this.entities={values,add:options => {const entity=options.id?options:{id:`e${++entityId}`,...options};values.push(entity);return entity;},
                remove:entity=>{const i=values.indexOf(entity);if(i>=0)values.splice(i,1);return i>=0;}};}},
        Cartesian3:{fromDegrees:(lon,lat,height) => [lon,lat,height]},
        CallbackProperty:class {constructor(callback,isConstant) {
            this.getValue=callback;this.isConstant=isConstant;
        }},
        Color:{fromCssColorString:s => s,BLACK:'black'},HeightReference:{NONE:'none',CLAMP_TO_GROUND:'ground'},ArcType:{NONE:'straight'}
    };
    const viewer = {imageryLayers:{add:l => layers.push(l),remove:l => {const i=layers.indexOf(l);if(i>=0)layers.splice(i,1);}},
        dataSources:{add:async s => sources.push(s),remove:s => {const i=sources.indexOf(s);if(i>=0)sources.splice(i,1);}},
        camera:{changed:camera,moveEnd:event()},
        scene:{primitives:{primitiveAdded:event()},preRender,globe:{tileLoadProgressEvent:tiles,getHeight:p=>{heightCalls++;return groundHeight(p);}},requestRender() {}}};
    const wms = createWms(C,viewer,(type,payload) => events.push({type,...payload}),{timeoutMs:20});
    const vectors = createVectors(C,viewer,{yieldBatch,onFeatures,isTerrainReady:terrainReady,now:()=>clock});
    return {C,viewer,layers,sources,events,providers,wms,vectors,preRender,tiles,camera,
        get heightCalls(){return heightCalls;},frame(ms=16){clock+=ms;preRender.fire();},
        refine(){tiles.fire();clock+=201;preRender.fire();}};
}
const tick = () => new Promise(r => setImmediate(r));

test('a cold Säntis model appears when its terrain tile arrives without replacing the obstacle batch',async()=>{
    let ground;
    const p=setup({groundHeight:()=>ground});
    try{
        await p.vectors.replace({revision:1,useModels:true,features:[{
            id:'saentis-cold',category:'masts',sourceType:'POLE',parts:[{
                kind:'Point',elevated:true,heightAgl:123.5,coordinates:[[9.342444,47.249464,2630]]}]}]});
        const source=p.sources[0],model=source.entities.values.find(e=>e.model);
        assert.equal(model.show,false,'Unknown terrain must not invent an AGL base');
        ground=2500;p.refine();
        assert.equal(model.show,true);assert.equal(p.sources[0],source);
        assert.equal(source.entities.values.find(e=>e.model),model);
        assert.deepEqual(model.position,[9.342444,47.249464,2500]);
    }finally{p.vectors.dispose();p.wms.dispose();}
});

test('a cached Säntis tower keeps its model and anchor during camera motion and terrain tile eviction',async()=>{
    let ground=2500;
    const p=setup({groundHeight:()=>ground});
    try{
        const feature={id:'saentis',category:'masts',sourceType:'POLE',parts:[{
            kind:'Point',elevated:true,heightAgl:123.5,coordinates:[[9.342444,47.249464,2630]]}]};
        await p.vectors.replace({revision:1,useModels:true,features:[feature]});
        const source=p.sources[0],model=source.entities.values.find(e=>e.model);
        assert.ok(model);assert.equal(model.show,true);
        const position=model.position;
        ground=undefined;
        for(let i=0;i<20;i++){p.camera.fire();p.frame(250);}
        assert.equal(p.sources[0],source);assert.equal(model.show,true);
        assert.equal(model.position,position);
        await p.vectors.replace({revision:2,useModels:true,features:[feature]});
        assert.equal(source.entities.values.find(e=>e.model),model);
        assert.equal(model.model.uri,'models/obstacles/communication-tower.glb');
        await p.vectors.replace({revision:3,useModels:true,features:[]});
        assert.equal(source.entities.values.length,0);
        await p.vectors.replace({revision:4,useModels:true,features:[feature]});
        const returned=source.entities.values.find(e=>e.model);
        assert.ok(returned);assert.equal(returned.show,true);
        assert.deepEqual(returned.position,position,
            'Returning after a far-view clear reuses the same-provider terrain anchor');
    }finally{p.vectors.dispose();p.wms.dispose();}
});
const line = {id:'source-id',category:'powerLines',parts:[{kind:'LineString',elevated:true,
    coordinates:[[8,46,550],[8.01,46.01,560]]}]};

test('bridge consumers receive only committed obstacle batches and are cleared on disposal',async()=>{
    const published=[];let release;
    const p=setup({onFeatures:features=>published.push(features),yieldBatch:()=>new Promise(resolve=>release=resolve)});
    const bridge={...line,id:'bridge',category:'other',sourceType:'BRIDGE'};
    await p.vectors.replace({revision:1,features:[bridge]});
    assert.deepEqual(published,[[bridge]]);
    const pending=p.vectors.replace({revision:2,features:Array.from({length:81},(_,i)=>({...bridge,id:`bridge-${i}`}))});
    await tick();assert.equal(typeof release,'function');
    await p.vectors.replace({revision:3,features:[]});release();await pending;
    assert.deepEqual(published,[[bridge],[]],'superseded staging never becomes a support source');
    p.vectors.dispose();assert.deepEqual(published.at(-1),[]);
});

test('optional models use exactly the published AGL at cached terrain base and retain picking',async () => {
    let ground=500;
    const p=setup({groundHeight:()=>ground});
    const feature={id:'pylon',sourceType:'TRANSMISSION_LINE',category:'powerLines',
        parts:[{kind:'Point',elevated:true,heightAgl:10,coordinates:[[8,46,580]]}]};
    await p.vectors.replace({revision:1,useModels:true,features:[feature,line]});
    const source=p.sources[0], model=source.entities.values.find(e=>e.model);
    assert.equal(p.vectors.hasVisibleModels(),true);
    assert.equal(p.vectors.hasRenderedCollisionModels(),true,'runtime without physical index must retain GPU fallback');
    assert.equal(model.model.uri,'models/obstacles/power-pylon.glb');
    assert.equal(model.model.scale,10);
    assert.equal(model.model.minimumPixelSize,0);
    assert.equal(model.model.maximumScale,10);
    assert.equal(model.model.enableVerticalExaggeration,false);
    assert.deepEqual(model.position,[8,46,500]);
    assert.deepEqual(p.vectors.pick(model),{id:'pylon',revision:1});
    const [marker,stem]=source.entities.values;
    assert.deepEqual(marker.position,[8,46,510]);
    assert.equal(marker.point.distanceDisplayCondition,undefined,'fallback visible while loading');
    const event=()=>{const fns=new Set();return {addEventListener(fn){fns.add(fn);return ()=>fns.delete(fn);},fire(){for(const fn of fns)fn();},get size(){return fns.size;}};};
    const primitive={id:model,readyEvent:event(),errorEvent:event()};
    p.viewer.scene.primitives.primitiveAdded.fire(primitive);
    primitive.readyEvent.fire();
    assert.equal(marker.point.distanceDisplayCondition.near,6000);
    assert.equal(stem.polyline.distanceDisplayCondition.near,6000);
    assert.equal(model.model.distanceDisplayCondition.far,6000);
    ground=515;p.refine();
    assert.deepEqual(model.position,[8,46,515]);
    assert.deepEqual(marker.position,[8,46,525]);
    assert.deepEqual(stem.polyline.positions,[[8,46,515],[8,46,525]]);
    primitive.errorEvent.fire();
    assert.equal(marker.point.distanceDisplayCondition.near,0);
    assert.equal(model.model.show,false);
    // Toggle off swaps the entire representation and releases model listeners.
    await p.vectors.replace({revision:2,useModels:false,features:[feature,line]});
    assert.equal(p.sources[0].entities.values.some(e=>e.model),false);
    assert.equal(p.vectors.hasRenderedCollisionModels(),false);
    assert.equal(primitive.readyEvent.size,0);assert.equal(primitive.errorEvent.size,0);
    assert.equal(p.viewer.scene.primitives.primitiveAdded.size,0);
    assert.equal(p.vectors.pick(model),undefined);
    p.vectors.dispose();
});

test('models keep unknown types, missing heights and KML line labels as the original geometry',async () => {
    const p=setup({groundHeight:()=>500});
    const point=(id,sourceType,heightAgl)=>({id,sourceType,category:'masts',parts:[{
        kind:'Point',elevated:true,coordinates:[[8,46,550]],...(heightAgl==null?{}:{heightAgl})}]});
    const label={...point('label','POLE',20),parts:[...point('x','POLE',20).parts,...line.parts]};
    await p.vectors.replace({revision:1,useModels:true,features:[point('unknown','NEW_TYPE',10),point('no-height','MAST'),label]});
    assert.equal(p.sources[0].entities.values.some(e=>e.model),false);
    assert.equal(p.sources[0].entities.values.length,4);
    await assert.rejects(p.vectors.replace({revision:2,useModels:'yes',features:[]}),/Invalid/);
    await assert.rejects(p.vectors.replace({revision:2,useModels:true,features:[point('bad','x'.repeat(81),10)]}),/Invalid/);
    p.vectors.dispose();
    assert.equal(p.viewer.scene.primitives.primitiveAdded.size,0);
});

test('switching models preserves the exact existing cable anchoring geometry',async () => {
    const p=setup({groundHeight:()=>500});
    const support={id:'support',sourceType:'TRANSMISSION_LINE',category:'powerLines',parts:[{
        kind:'Point',elevated:true,heightAgl:10,coordinates:[[8,46,580]]}]};
    const cable={...line,parts:[{kind:'LineString',elevated:true,coordinates:[[8,46,580],[8.01,46.01,570]]}]};
    await p.vectors.replace({revision:1,features:[support,cable]});
    const old=p.sources[0].entities.values.find(e=>p.vectors.pick(e)?.id===line.id).polyline.positions;
    await p.vectors.replace({revision:2,useModels:true,features:[support,cable]});
    const next=p.sources[0].entities.values.find(e=>p.vectors.pick(e)?.id===line.id).polyline.positions;
    assert.deepEqual(next,old);
    assert.deepEqual(next[0],[8,46,510]);
    assert.equal(p.sources[0].entities.values.filter(e=>e.model).length,1);
    p.vectors.dispose();
});

test('superseded and disposed model batches release their primitive listeners',async () => {
    let release;
    const p=setup({groundHeight:()=>500,yieldBatch:()=>new Promise(resolve=>release=resolve)});
    const point={id:'mast',category:'masts',sourceType:'MAST',parts:[{
        kind:'Point',heightAgl:10,elevated:true,coordinates:[[8,46,510]]}]};
    const batch=Array.from({length:81},(_,i)=>({...point,id:`mast-${i}`}));
    const pending=p.vectors.replace({revision:1,useModels:true,features:batch});await tick();
    await p.vectors.replace({revision:2,useModels:true,features:[point]});
    release();await pending;
    assert.equal(p.sources.length,1);
    assert.equal(p.viewer.scene.primitives.primitiveAdded.size,1);
    const pending2=p.vectors.replace({revision:3,useModels:true,features:batch});await tick();
    p.vectors.dispose();release();await pending2;
    assert.equal(p.sources.length,0);
    assert.equal(p.viewer.scene.primitives.primitiveAdded.size,0);
});

test('WMS uses capabilities-verified transparent EPSG:3857 parameters and separate imagery layer',async () => {
    const p=setup(); const base={base:true};p.layers.push(base);
    p.wms.set({visible:true,opacity:.65}); await tick();
    assert.equal(p.wms.status().state,'ready'); assert.equal(p.layers.length,2);
    const provider=p.providers[0];assert.equal(provider.url,WMS.url);assert.equal(provider.layers,WMS.layer);
    assert.equal(provider.crs,'EPSG:3857');assert.equal(provider.parameters.version,'1.3.0');
    assert.equal(provider.parameters.transparent,true);assert.equal(provider.parameters.styles,'default');
    assert.deepEqual(provider.rectangle,WMS.bounds);assert.equal(provider.enablePickFeatures,false);
    assert.ok(provider.credit.html.includes('BAZL'));assert.equal(provider.credit.onScreen,false);
    // Changing the base layer leaves the obstacle layer present and unchanged.
    p.viewer.imageryLayers.remove(base);p.viewer.imageryLayers.add({base:'topographic'});
    p.wms.set({visible:true,opacity:.2});assert.equal(p.providers.length,1);assert.equal(p.layers[0].alpha,.2);
    p.wms.set({visible:false,opacity:.2});assert.equal(p.layers.length,1);assert.equal(p.wms.status().state,'off');
    p.wms.dispose();
});
test('tile/network failure remains local and explicit retry recovers',async () => {
    let fail=true; const p=setup({image:() => fail ? Promise.reject(new Error('offline')) : Promise.resolve({})});
    p.wms.set({visible:true,opacity:1});await tick();
    assert.equal(p.wms.status().state,'failed');assert.equal(p.layers.length,1);
    assert.equal(p.events.every(e => e.type==='obstacle-wms-status'),true);
    fail=false;p.wms.set({visible:true,opacity:.7,retry:true});await tick();
    assert.equal(p.wms.status().state,'ready');assert.equal(p.layers.length,1);p.wms.dispose();
});
test('tile timeout, disabling and disposal invalidate late completions',async () => {
    let resolve;const p=setup({image:() => new Promise(r => resolve=r)});
    p.wms.set({visible:true,opacity:1});await new Promise(r => setTimeout(r,35));
    assert.equal(p.wms.status().state,'failed');resolve({});await tick();
    assert.equal(p.wms.status().state,'failed');
    p.wms.set({visible:true,opacity:1,retry:true});p.wms.set({visible:false,opacity:1});resolve({});await tick();
    assert.equal(p.wms.status().state,'off');assert.equal(p.layers.length,0);
    p.wms.set({visible:true,opacity:1});p.wms.dispose();const count=p.events.length;resolve({});await tick();
    assert.equal(p.layers.length,0);assert.equal(p.events.length,count);
});
test('renderer recreation accepts requested WMS state without accumulating layers',async () => {
    const old=setup();old.wms.set({visible:true,opacity:.4});old.wms.dispose();
    const next=setup();next.wms.set({visible:true,opacity:.4});await tick();
    assert.equal(old.layers.length,0);assert.equal(next.layers.length,1);assert.equal(next.layers[0].alpha,.4);next.wms.dispose();
});
test('camera-cancelled tile requests do not mark healthy WMS imagery unavailable',async () => {
    let stall=false;
    const p=setup({image:() => stall ? new Promise(() => {}) : Promise.resolve({})});
    p.wms.set({visible:true,opacity:.8});await tick();stall=true;
    const request={cancelled:true};
    await assert.rejects(p.providers[0].requestImage(1,2,3,request),/timeout/);
    assert.equal(p.wms.status().state,'ready');assert.equal(p.layers.length,1);p.wms.dispose();
});

test('scheduler cancellation without the explicit cancelled flag retains the same WMS layer',async () => {
    let rejectTile=false;
    const p=setup({image:()=>rejectTile ? Promise.reject(new Error('Request cancelled')) : Promise.resolve({})});
    p.wms.set({visible:true,opacity:.8});await tick();
    const layer=p.layers[0],request=new Request();
    // Cesium's scheduler also cancels requests directly by changing state.
    request.state=RequestState.CANCELLED;
    assert.equal(request.cancelled,false);
    rejectTile=true;
    await assert.rejects(p.providers[0].requestImage(1,2,3,request));
    assert.equal(p.wms.status().state,'ready');
    assert.equal(p.layers[0],layer);assert.equal(p.providers.length,1);
    p.wms.dispose();
});

test('scheduler backpressure defers tiles without failing or replacing the layer',async () => {
    let throttled=true;
    const p=setup({image:()=>throttled ? undefined : Promise.resolve({})});
    p.wms.set({visible:true,opacity:.8});await tick();
    const layer=p.layers[0],provider=p.providers[0];
    assert.equal(p.wms.status().state,'loading');
    assert.equal(provider.requestImage(1,2,3,new Request()),undefined);
    throttled=false;await provider.requestImage(1,2,3,new Request());
    assert.equal(p.wms.status().state,'ready');assert.equal(p.layers[0],layer);
    p.wms.dispose();
});

test('individual failed tiles retain loaded imagery, retry at most twice and recover in place',async () => {
    let fail=false;
    const p=setup({image:(x)=>fail && x===1 ? Promise.reject(new Error('temporary failure')) : Promise.resolve({})});
    p.wms.set({visible:true,opacity:.8});await tick();
    const provider=p.providers[0],layer=p.layers[0],request=new Request();
    let cancelled=0;request.cancel=()=>cancelled++;
    fail=true;
    await assert.rejects(provider.requestImage(1,2,3,request));
    assert.equal(p.layers[0],layer);assert.equal(p.wms.status().state,'failed');
    assert.equal(cancelled,0,'A network failure must not become an automatically rescheduled cancellation');
    await provider.requestImage(2,2,3,new Request());
    assert.equal(p.wms.status().state,'failed','A different successful tile must not conceal a missing tile');
    for(const retry of [true,true,false]){
        const error={x:1,y:2,level:3};provider.onError(error);assert.equal(error.retry,retry);
    }
    fail=false;await provider.requestImage(1,2,3,new Request());
    assert.equal(p.wms.status().state,'ready');assert.equal(p.wms.status().error,null);
    assert.equal(p.layers[0],layer);assert.equal(p.providers.length,1);
    p.wms.dispose();
});

test('tile timeout aborts its transport while retaining imagery and bounded retry semantics',async () => {
    let stall=false;
    const p=setup({image:()=>stall ? new Promise(()=>{}) : Promise.resolve({})});
    p.wms.set({visible:true,opacity:.8});await tick();
    const layer=p.layers[0],request=new Request();let aborted=0;
    request.cancelFunction=()=>aborted++;
    stall=true;
    await assert.rejects(p.providers[0].requestImage(1,2,3,request),/timeout/);
    assert.equal(aborted,1);assert.equal(request.cancelled,false);
    assert.equal(p.wms.status().state,'failed');assert.equal(p.layers[0],layer);
    p.wms.set({visible:false,opacity:.8});assert.equal(p.layers.length,0);
    assert.equal(p.wms.status().state,'off');p.wms.dispose();
});
test('vector geometry retains actual converted heights; unknown heights remain ground-projected',async () => {
    const p=setup();
    await p.vectors.replace({revision:1,features:[line,{id:'unknown',category:'unknown',parts:[{
        kind:'LineString',elevated:false,coordinates:[[8.4,46.7,null],[8.5,46.8,null]]}]}]});
    assert.equal(p.sources.length,1);
    const [cable,unknown]=p.sources[0].entities.values;
    assert.deepEqual(cable.polyline.positions,[[8,46,550],[8.01,46.01,560]]);
    assert.equal(cable.polyline.clampToGround,false);assert.equal(cable.polyline.arcType,'straight');
    assert.equal(unknown.point.heightReference,'ground');assert.equal(unknown.position[2],0);
    assert.deepEqual(p.vectors.pick(cable),{id:'source-id',revision:1});
    await p.vectors.replace({revision:2,features:[]});assert.equal(p.vectors.pick(cable),undefined);p.vectors.dispose();assert.equal(p.sources.length,0);
});
test('invalid replacement, obsolete revisions and cancellation preserve the committed dataset',async () => {
    const p=setup();await p.vectors.replace({revision:1,features:[line]});const first=p.sources[0];
    await assert.rejects(p.vectors.replace({revision:2,features:[{...line,parts:[{kind:'LineString',elevated:true,coordinates:[[8,46,null],[8,46,600]]}]}]}));
    assert.equal(p.sources[0],first);
    await p.vectors.replace({revision:0,features:[]});assert.equal(p.sources[0],first);
    const abort=new AbortController();abort.abort();await p.vectors.replace({revision:3,features:[]},abort.signal);
    assert.equal(p.sources.length,1);assert.equal(p.sources[0],first);p.vectors.dispose();
});
test('bounded batches can be superseded and disposed without leaking staging entities',async () => {
    let release;const p=setup({yieldBatch:() => new Promise(r => release=r)});
    await p.vectors.replace({revision:1,features:[line]});
    const batch=Array.from({length:81},(_,i) => ({...line,id:`feature-${i}`}));
    const pending=p.vectors.replace({revision:2,features:batch});await tick();
    await p.vectors.replace({revision:3,features:[{...line,id:'new'}]});release();await pending;
    assert.equal(p.sources.length,1);assert.equal(p.vectors.pick(p.sources[0].entities.values[0]).id,'new');
    const pending2=p.vectors.replace({revision:4,features:batch});await tick();p.vectors.dispose();release();await pending2;
    assert.equal(p.sources.length,0);
    await assert.rejects(setup().vectors.replace({revision:1,features:Array(1201).fill(line)}));
});

// For point obstacles the Skyguide/BAZL schema applies maxHeightAGL at
// the same horizontal coordinate. Both endpoints MUST derive from the same
// terrain sample or a 50-m mast will not be rendered as 50 metres tall.
test('isolated Point: a 50 m crane is EXACTLY 50 m above the rendered terrain, not the unrelated AMSL top',async () => {
    let ground=529.25, ready=true;
    const p=setup({groundHeight:position => {
        assert.deepEqual(position,{lon:8.1,lat:46.2});
        return ground;
    },terrainReady:() => ready});
    await p.vectors.replace({revision:1,features:[
        {id:'crane',category:'masts',parts:[{kind:'Point',elevated:true,
            coordinates:[[8.1,46.2,690.5]],heightAgl:50}]},
        line
    ]});
    const [point,stem,cable]=p.sources[0].entities.values;
    assert.equal(point.position instanceof p.C.CallbackProperty,false);
    assert.equal(stem.polyline.positions instanceof p.C.CallbackProperty,false);
    assert.equal(point.show,true);
    assert.deepEqual(point.position,[8.1,46.2,579.25]);
    assert.equal(stem.polyline.show,true);
    assert.deepEqual(stem.polyline.positions,[[8.1,46.2,529.25],[8.1,46.2,579.25]]);
    assert.equal(stem.polyline.positions[1][2]-stem.polyline.positions[0][2],50);
    assert.equal(point.point.heightReference,'none');
    // Terrain LOD/refinement adjusts BOTH endpoints by the same delta.
    ground=531.75;
    p.refine();
    assert.deepEqual(point.position,[8.1,46.2,581.75]);
    assert.deepEqual(stem.polyline.positions,[[8.1,46.2,531.75],[8.1,46.2,581.75]]);
    assert.equal(stem.polyline.positions[1][2]-stem.polyline.positions[0][2],50);
    // Source geometry for elevated cables is untouched.
    assert.deepEqual(cable.polyline.positions,[[8,46,550],[8.01,46.01,560]]);
    assert.equal(cable.polyline.clampToGround,false);
    assert.deepEqual(p.vectors.pick(stem),{id:'crane',revision:1});
    assert.deepEqual(p.vectors.pick(point),{id:'crane',revision:1});
    ready=false;
    p.vectors.terrainChanged();
    assert.equal(point.show,false);
    assert.equal(stem.polyline.show,false);
    ready=true;
    for (const invalidHeight of [undefined,NaN,Infinity,-2000]) {
        ground=invalidHeight;
        p.refine();
        assert.equal(point.show,false);
        assert.equal(stem.polyline.show,false);
    }
    ground=530;
    p.refine();
    assert.equal(point.show,true);
    assert.deepEqual(point.position,[8.1,46.2,580]);
    assert.deepEqual(stem.polyline.positions,[[8.1,46.2,530],[8.1,46.2,580]]);
    p.vectors.dispose();
});

test('point without trusted AGL retains source absolute top without a fabricated stem',async () => {
    const p=setup({groundHeight:()=>532});
    await p.vectors.replace({revision:1,features:[{id:'unknown-agl',category:'other',parts:[
        {kind:'Point',elevated:true,coordinates:[[8.1,46.2,740]]}]}]});
    const [point]=p.sources[0].entities.values;
    assert.deepEqual(point.position,[8.1,46.2,740]);
    assert.equal(p.sources[0].entities.values.length,1);
    p.vectors.dispose();
});

test('extra KML label Point on line is not a free-floating obstacle marker',async () => {
    const p=setup();
    await p.vectors.replace({revision:2,features:[{id:'cable-and-label',category:'cableways',parts:[
        {kind:'LineString',elevated:true,coordinates:[[8.1,46.2,600],[8.2,46.3,610]]},
        {kind:'Point',elevated:true,coordinates:[[8.1,46.2,790]]}]}]});
    const [cable]=p.sources[0].entities.values;
    assert.equal(p.sources[0].entities.values.length,1);
    assert.deepEqual(cable.polyline.positions,[[8.1,46.2,600],[8.2,46.3,610]]);
    assert.deepEqual(p.vectors.pick(cable),{id:'cable-and-label',revision:2});
    p.vectors.dispose();
});

test('untrusted AGL cannot be sent to nonpoint parts or as NaN, negative, or huge',async () => {
    for (const part of [
        {kind:'LineString',elevated:true,coordinates:[[8,46,500],[8.1,46,510]],heightAgl:50},
        ...[NaN,Infinity,-1,0,2000].map(heightAgl =>
            ({kind:'Point',elevated:true,coordinates:[[8,46,500]],heightAgl}))
    ]) {
        const p=setup();
        await assert.rejects(p.vectors.replace({revision:1,features:[
            {id:'malformed',category:'masts',parts:[part]}]}),/Invalid obstacle AGL/);
    }
});

test('isolated point with AGL remains accurately drawable even if the absolute datum is unavailable',async () => {
    const p=setup({groundHeight:()=>402.5});
    await p.vectors.replace({revision:1,features:[{id:'height-only',category:'masts',parts:[
        {kind:'Point',elevated:false,coordinates:[[8,46,null]],heightAgl:50}]}]});
    const [point,stem]=p.sources[0].entities.values;
    assert.deepEqual(point.position,[8,46,452.5]);
    assert.deepEqual(stem.polyline.positions,[[8,46,402.5],[8,46,452.5]]);
    assert.equal(p.sources[0].entities.values.length,2);
    p.vectors.dispose();
});

test('cable attachment vertices follow the same terrain and AGL as published mast tops', async () => {
    let ground=600;
    const p=setup({groundHeight:()=>ground});
    const mast=(id,lon,lat,top,agl,supportOnly=false)=>({id,category:'masts',supportOnly,
        parts:[{kind:'Point',elevated:true,coordinates:[[lon,lat,top]],heightAgl:agl}]});
    const cable={id:'cable',category:'powerLines',parts:[{kind:'LineString',elevated:true,
        coordinates:[[8.1,46.2,740],[8.15,46.25,750],[8.2,46.3,760]]}]};
    await p.vectors.replace({revision:1,features:[cable,mast('a',8.1,46.2,740,50),mast('b',8.2,46.3,760,70)]});
    const [line,marker]=p.sources[0].entities.values;
    let positions=line.polyline.positions;
    assert.equal(positions[0][2],marker.position[2]);
    assert.equal(positions[0][2],650);assert.equal(positions[1][2],660);assert.equal(positions[2][2],670);
    ground=620;p.refine();positions=line.polyline.positions;
    assert.equal(positions[0][2],670);assert.equal(marker.position[2],670);
    assert.equal(positions[2][2],690);
    ground=undefined;p.refine();assert.equal(line.polyline.show,true);
    assert.equal(marker.show,true);
    assert.equal(line.polyline.positions[0][2],670,'A temporary terrain eviction retains the last known anchor');
    assert.deepEqual(p.vectors.pick(line),{id:'cable',revision:1});
    // Support-only records keep the line anchored when mast markers are hidden.
    ground=600;
    await p.vectors.replace({revision:2,features:[cable,mast('a',8.1,46.2,740,50,true),mast('b',8.2,46.3,760,70,true)]});
    assert.equal(p.sources[0].entities.values.length,1);
    assert.equal(p.sources[0].entities.values[0].polyline.positions[0][2],650);
    p.vectors.dispose();
});

test('unrelated or ambiguous masts cannot replace cable source heights',async()=>{
    const p=setup({groundHeight:()=>600});
    const mast={id:'mast',category:'masts',parts:[{kind:'Point',elevated:true,coordinates:[[8,46,900]],heightAgl:50}]};
    await p.vectors.replace({revision:1,features:[line,mast]});
    assert.deepEqual(p.sources[0].entities.values[0].polyline.positions,line.parts[0].coordinates);
    const matching={...mast,parts:[{...mast.parts[0],coordinates:[[8,46,550]]}]};
    await p.vectors.replace({revision:2,features:[line,matching,{...matching,id:'another'}]});
    assert.deepEqual(p.sources[0].entities.values[0].polyline.positions,line.parts[0].coordinates);
    p.vectors.dispose();
});

function hazards(options={}) {
    const p=setup();
    const C={...p.C,CornerType:{ROUNDED:'rounded'},Color:{fromCssColorString:color=>({withAlpha:alpha=>({color,alpha})})}};
    return {...p,hazards:createHazards(C,p.viewer,options)};
}

test('advisory radial areas and metric corridors remain independently selectable',async()=>{
    const p=hazards();
    const point={id:'p',category:'masts',parts:[{kind:'Point',coordinates:[[8,46,null]]}]};
    await p.vectors.replace({revision:1,features:[line]});
    await p.hazards.replace({revision:1,bufferMeters:30,features:[line,point]});
    assert.equal(p.sources.length,2);
    const [corridor,radial]=p.sources[1].entities.values;
    assert.equal(corridor.corridor.width,60);assert.equal(corridor.corridor.cornerType,'rounded');
    assert.equal(radial.ellipse.semiMajorAxis,30);assert.equal(radial.ellipse.heightReference,'ground');
    assert.equal(radial.ellipse.material.alpha,.22);
    assert.deepEqual(p.hazards.pick(corridor),{id:'source-id',revision:1,layer:'hazard'});
    await p.hazards.replace({revision:2,bufferMeters:0,features:[line,point]});
    assert.equal(p.sources[1].entities.values.length,0);assert.equal(p.sources[0].entities.values.length,1);
    assert.equal(p.hazards.pick(corridor),undefined);
    p.hazards.dispose();p.vectors.dispose();assert.equal(p.sources.length,0);
});

test('advisory areas reject invalid buffers and discard obsolete batches',async()=>{
    let release;
    const p=hazards({yieldBatch:()=>new Promise(r=>release=r)});
    for(const bufferMeters of [-1,NaN,Infinity,1001])await assert.rejects(p.hazards.replace({revision:1,bufferMeters,features:[]}));
    await p.hazards.replace({revision:1,bufferMeters:10,features:[line]});
    const pending=p.hazards.replace({revision:2,bufferMeters:20,features:Array.from({length:81},(_,i)=>({...line,id:`f${i}`}))});
    await tick();await p.hazards.replace({revision:3,bufferMeters:40,features:[line]});release();await pending;
    assert.equal(p.sources.length,1);assert.equal(p.sources[0].entities.values[0].corridor.width,80);
    const aborted=new AbortController();aborted.abort();
    await p.hazards.replace({revision:4,bufferMeters:20,features:[]},aborted.signal);
    assert.equal(p.sources.length,1);p.hazards.dispose();assert.equal(p.sources.length,0);
});

test('isolated TRANSMISSION_LINE support points also anchor published cable geometry',async()=>{
    const p=setup({groundHeight:()=>600});
    const support={id:'published-support',category:'powerLines',parts:[{
        kind:'Point',elevated:true,coordinates:[[8,46,550]],heightAgl:35}]};
    await p.vectors.replace({revision:1,features:[line,support]});
    const [cable,marker]=p.sources[0].entities.values;
    assert.equal(cable.polyline.positions[0][2],635);
    assert.equal(cable.polyline.positions[0][2],marker.position[2]);
    p.vectors.dispose();
});

test('100 cables share two terrain samples; stable frames never resample or replace geometry',async()=>{
    const p=setup({groundHeight:()=>600});
    const supports=[8,8.01].map((lon,i)=>({id:'support-'+i,category:'masts',parts:[{
        kind:'Point',elevated:true,coordinates:[[lon,46+i*.01,550+i*10]],heightAgl:50}]}));
    await p.vectors.replace({revision:1,features:[...Array.from({length:100},(_,i)=>({...line,id:'cable-'+i})),...supports]});
    assert.equal(p.heightCalls,2);
    const cable=p.sources[0].entities.values[0],positions=cable.polyline.positions;
    for(let i=0;i<600;i++)p.frame();
    assert.equal(p.heightCalls,2);assert.equal(cable.polyline.positions,positions);
    p.refine();assert.equal(p.heightCalls,4);assert.equal(cable.polyline.positions,positions,'Identical refined heights do not recreate static geometry');
    p.vectors.dispose();assert.equal(p.preRender.size,0);assert.equal(p.tiles.size,0);assert.equal(p.camera.size,0);
    p.refine();assert.equal(p.heightCalls,4);
});

test('terrain refinement is sampled in bounded batches and publishes one consistent height snapshot',async()=>{
    let ground=600;
    const p=setup({groundHeight:()=>ground});
    await p.vectors.replace({revision:1,features:Array.from({length:130},(_,i)=>({id:'mast-'+i,category:'masts',parts:[{
        kind:'Point',elevated:true,coordinates:[[8+i*.001,46,700]],heightAgl:50}]}))});
    const first=p.sources[0].entities.values[0];assert.equal(first.position[2],650);assert.equal(p.heightCalls,130);
    ground=620;p.refine();assert.equal(p.heightCalls,258);assert.equal(first.position[2],650);
    p.frame();assert.equal(p.heightCalls,260);assert.equal(first.position[2],670);
    p.vectors.dispose();
});

test('viewport reconciliation retains unchanged cable/model entities and geometry while adding and removing neighbours',async()=>{
 let ground=600;
 const p=setup({groundHeight:()=>ground});
 const mast={id:'mast',category:'powerLines',sourceType:'TRANSMISSION_LINE',parts:[{kind:'Point',elevated:true,heightAgl:50,coordinates:[[8,46,550]]}]};
 await p.vectors.replace({revision:1,useModels:true,features:[line,mast]});
 const source=p.sources[0],cable=source.entities.values[0],positions=cable.polyline.positions,model=source.entities.values.find(e=>e.model);
 ground=undefined;
 await p.vectors.replace({revision:2,useModels:true,features:[line,mast,{...line,id:'neighbour'}]});
 assert.equal(p.sources.length,1);assert.equal(p.sources[0],source);
 assert.equal(source.entities.values.find(e=>e.id===model.id),model);
 assert.equal(model.show,true);assert.equal(cable.polyline.show,true);
 assert.equal(cable.polyline.positions,positions,'Unchanged anchors must not rebuild static line primitives');
 assert.deepEqual(p.vectors.pick(model),{id:'mast',revision:2});
 await p.vectors.replace({revision:3,useModels:true,features:[line,mast]});
 assert.equal(source.entities.values.length,4);assert.equal(source.entities.values.find(e=>e.model),model);
 ground=620;p.refine();assert.equal(model.position[2],620);assert.equal(cable.polyline.positions[0][2],670);
 p.viewer.terrainProvider={};p.vectors.terrainChanged();
 assert.equal(model.show,false,'A changed terrain source invalidates old AGL anchors');
 ground=undefined;p.refine();assert.equal(model.show,false);
 ground=700;p.refine();assert.equal(model.show,true);assert.equal(model.position[2],700);
 p.vectors.dispose();
});

test('an unsampled offscreen support cannot hide otherwise valid absolute cable geometry',async()=>{
 const p=setup();
 const mast={id:'support',category:'masts',parts:[{kind:'Point',elevated:true,heightAgl:50,coordinates:[[8,46,550]]}]};
 await p.vectors.replace({revision:1,features:[line,mast]});
 const [cable,marker]=p.sources[0].entities.values;
 assert.equal(cable.polyline.show,true);assert.deepEqual(cable.polyline.positions,line.parts[0].coordinates);
 assert.equal(marker.show,false,'No ground or AGL base is fabricated');p.vectors.dispose();
});

test('a terrain source change during a staged height scan cannot publish obsolete anchors',async()=>{
 let ground=600,changed=false,p;
 p=setup({groundHeight:()=>ground,yieldBatch:async()=>{
  if(p.heightCalls>=128&&!changed){changed=true;ground=undefined;p.viewer.terrainProvider={};p.vectors.terrainChanged();}
 }});
 await p.vectors.replace({revision:1,features:Array.from({length:130},(_,i)=>({id:'mast-'+i,category:'masts',parts:[{
  kind:'Point',elevated:true,coordinates:[[8+i*.001,46,700]],heightAgl:50}]}))});
 assert.equal(p.sources[0].entities.values.some(e=>e.show===true),false);
 ground=700;p.refine();p.frame();
 assert.equal(p.sources[0].entities.values.filter(e=>e.point).every(e=>e.show&&e.position[2]===750),true);
 p.vectors.dispose();
});

test('disposing before the initial data-source attachment completes removes its late attachment',async()=>{
 let release;const p=setup();
 p.viewer.dataSources.add=source=>new Promise(resolve=>{release=()=>{p.sources.push(source);resolve(source);};});
 const pending=p.vectors.replace({revision:1,features:[line]});
 p.vectors.dispose();release();await pending;assert.equal(p.sources.length,0);
});

test('high BAZL poles and OSM-tagged towers select non-wooden geometry with terrain-aligned height',async()=>{
 const p=setup({groundHeight:()=>2502});
 const mk=(id,lon,lat,height,osmTags)=>({id,category:'masts',sourceType:'POLE',
  ...(osmTags?{osmTags}:{}),parts:[{kind:'Point',elevated:true,heightAgl:height,
   coordinates:[[lon,lat,2600]]}]});
 const samples=[
  mk('saentis',9.342444,47.249464,123.5),
  mk('generic-tall',9.4,47.2,100),
  mk('utility-pole',9.3,47.2,12),
  mk('lattice',9.2,47.2,90,{'man_made':'tower','tower:type':'communication','tower:construction':'lattice'}),
  mk('observation',9.1,47.2,30,{'man_made':'tower','tower:type':'observation'})
 ];
 await p.vectors.replace({revision:1,useModels:true,features:samples});
 const models=p.sources[0].entities.values.filter(e=>e.model);
 assert.deepEqual(models.map(m=>m.model.uri),[
  'models/obstacles/communication-tower.glb',
  'models/obstacles/antenna-mast.glb',
  'models/obstacles/utility-pole.glb',
  'models/obstacles/communication-lattice.glb',
  'models/obstacles/observation-tower.glb'
 ]);
 assert.deepEqual(models[0].position,[9.342444,47.249464,2502]);
 assert.equal(models[0].model.scale,123.5);
 assert.equal(models[0].model.distanceDisplayCondition.far,49400);
 assert.equal(models[1].model.distanceDisplayCondition.far,40000);
 assert.equal(models[2].model.distanceDisplayCondition.far,6000);
 assert.deepEqual(p.vectors.pick(models[0]),{id:'saentis',revision:1});
 await p.vectors.replace({revision:2,useModels:false,features:samples});
 assert.equal(p.sources[0].entities.values.some(e=>e.model),false);
 p.vectors.dispose();
});

test('invalid OSM metadata is rejected without loading external assets or replacing committed entities',async()=>{
 const p=setup({groundHeight:()=>500});
 const f={id:'tower',category:'masts',sourceType:'TOWER',osmTags:{'man_made':'tower'},
  parts:[{kind:'Point',elevated:true,heightAgl:100,coordinates:[[8.1,46.9,650]]}]};
 await p.vectors.replace({revision:1,useModels:true,features:[f]});
 const count=p.sources[0].entities.values.length;
 await assert.rejects(p.vectors.replace({revision:2,useModels:true,features:[{...f,
  osmTags:{'tower:type':42}}]}),/Invalid/);
 assert.equal(p.sources[0].entities.values.length,count);
 await assert.rejects(p.vectors.replace({revision:2,useModels:true,features:[{...f,
  osmTags:{'man_made':'x'.repeat(101)}}]}),/Invalid/);
 p.vectors.dispose();
});

test('opt-in diagnostics distinguish reused and rebuilt obstacle records',async()=>{
    const p=setup();
    try{
        assert.equal(p.vectors.diagnostics(),null);
        p.vectors.setDiagnosticsEnabled(true);
        await p.vectors.replace({revision:1,features:[line]});
        let d=p.vectors.diagnostics();
        assert.equal(d.vectors.loadedFeatures,1);assert.equal(d.vectors.sourceVertices,2);
        assert.equal(d.vectors.admittedFeatures,1);assert.equal(d.vectors.polylineEntities,1);
        assert.equal(d.vectors.fullRebuilds,1);assert.equal(d.vectors.rendered,null);
        assert.equal(d.vectors.commands,null);assert.equal(d.models.requested,0);
        const old=p.sources[0].entities.values[0];
        await p.vectors.replace({revision:2,features:[line,{...line,id:'second'}]});
        d=p.vectors.diagnostics();assert.equal(d.vectors.incrementalUpdates,1);
        assert.equal(d.vectors.reusedFeatures,1);assert.equal(d.vectors.createdFeatures,2);
        assert.equal(p.sources[0].entities.values[0],old);
        p.vectors.setDiagnosticsEnabled(false);assert.equal(p.vectors.diagnostics(),null);
        p.vectors.setDiagnosticsEnabled(true);d=p.vectors.diagnostics();
        assert.equal(d.vectors.admittedFeatures,2);assert.equal(d.vectors.batches,0);
    }finally{p.vectors.dispose();p.wms.dispose();}
});

test('orientation-only camera events do not resample validated obstacle heights; tile streaming is coalesced',async()=>{
    let ground=600;
    const p=setup({groundHeight:()=>ground});
    p.viewer.camera.positionWC={x:1000,y:2000,z:3000};
    await p.vectors.replace({revision:1,features:[{id:'mast',category:'masts',parts:[{
        kind:'Point',elevated:true,coordinates:[[8,46,650]],heightAgl:50}]}]});
    p.camera.fire();p.frame(2001);
    const count=p.heightCalls;
    for(let i=0;i<30;i++){p.camera.fire();p.frame(100);}
    assert.equal(p.heightCalls,count);
    for(let i=0;i<20;i++){p.tiles.fire(i%2);p.frame(100);}
    assert.ok(p.heightCalls-count<=1,'rapid tile-progress changes are coalesced');
    ground=620;p.tiles.fire(0);p.frame(2001);
    assert.equal(p.sources[0].entities.values[0].position[2],670);
    p.vectors.dispose();
});

test('noisy repeated zero tile events and minor camera movement do not resample known anchors',async()=>{
    let ground=600;const p=setup({groundHeight:()=>ground});
    await p.vectors.replace({revision:1,features:[{id:'refine',category:'masts',parts:[{kind:'Point',elevated:true,heightAgl:50,coordinates:[[8,46,650]]}]}]});
    p.viewer.camera.positionWC={x:1000,y:1000,z:1000};p.camera.fire();
    p.tiles.fire(0);p.frame(2100);const calls=p.heightCalls;
    for(let i=0;i<20;i++){p.tiles.fire(0);p.viewer.camera.positionWC.x+=5;p.camera.fire();p.frame(500);}
    assert.equal(p.heightCalls,calls);
    ground=620;p.tiles.fire(5);p.frame(2100);p.tiles.fire(0);p.frame(2100);
    assert.ok(p.heightCalls>calls);assert.equal(p.sources[0].entities.values[0].position[2],670);
    p.vectors.dispose();
});

test('terrain mesh hints skip unchanged anchors and recheck only changed meshes',async()=>{
 const p=setup({groundHeight:point=>point.lon===8?600:620});
 const a={data:{renderedMesh:{}},level:1,x:0,y:0},b={data:{renderedMesh:{}},level:1,x:1,y:0};
 p.viewer.terrainProvider={tilingScheme:{positionToTileXY:point=>({x:point.lon===8?0:1,y:0})}};
 p.viewer.scene.globe._surface={_tilesToRender:[a,b]};p.vectors.terrainChanged();p.vectors.setDiagnosticsEnabled(true);
 await p.vectors.replace({revision:1,features:[8,9].map((lon,i)=>({id:`a${i}`,category:'masts',parts:[{kind:'Point',elevated:true,heightAgl:20,coordinates:[[lon,46,650]]}]}))});
 const before=p.heightCalls;p.tiles.fire(0);p.frame(2100);assert.equal(p.heightCalls,before);
 b.data.renderedMesh={};p.tiles.fire(1);p.frame(100);p.tiles.fire(0);p.frame(2100);
 assert.equal(p.heightCalls,before+1);assert.ok(p.vectors.diagnostics().vectors.terrainAnchorReuses>=3);
 assert.equal(p.vectors.diagnostics().vectors.terrainAnchorTileChanges,1);p.vectors.dispose();
});


test('quality admits 2400 unique visible features with independent bounded attachment points',async()=>{
 const p=setup({yieldBatch:async()=>{}});
 const features=Array.from({length:2400},(_,i)=>({...line,id:`quality-${i}`}));
 const support={id:'hidden-anchor',category:'masts',supportOnly:true,parts:[{kind:'Point',elevated:true,coordinates:[[8,46,550]],heightAgl:20}]};
 await assert.rejects(p.vectors.replace({revision:1,features}));
 await p.vectors.replace({revision:2,featureLimit:2400,features:[...features,support]});
 assert.equal(p.sources[0].entities.values.length,2400);
 assert.deepEqual(p.vectors.pick(p.sources[0].entities.values.at(-1)),{id:'quality-2399',revision:2});
 await assert.rejects(p.vectors.replace({revision:3,featureLimit:1200,features}));
 await assert.rejects(p.vectors.replace({revision:3,featureLimit:99999,features:[]}));
 p.vectors.dispose();
});

test('near coverage requires matching committed renderer revision',async()=>{
 const p=setup({groundHeight:()=>600});await p.vectors.replace({revision:1,features:[line]});
 assert.equal(p.vectors.setProtected([line.id],'committed',1),true);let d=p.vectors.nearStatus();assert.equal(d.nearCoverageComplete,true);assert.equal(d.nearGeometryReady,true);assert.equal(d.populationHash,d.nearPopulationHash);
 await p.vectors.replace({revision:2,features:[{...line,id:'next'}]});assert.equal(p.vectors.nearStatus().nearCoverageComplete,false);
 assert.equal(p.vectors.setProtected([line.id],'committed',1),false);assert.equal(p.vectors.setProtected(['next'],'partial',2),true);assert.equal(p.vectors.nearStatus().nearGeometryReady,false);
 assert.equal(p.vectors.setProtected(['next'],'committed',2),true);assert.equal(p.vectors.nearStatus().nearVisualReady,true);p.vectors.dispose();
});

test('older same-revision coverage reports cannot overwrite newer reports',async()=>{
 const p=setup({groundHeight:()=>600});await p.vectors.replace({revision:1,features:[line]});
 assert.equal(p.vectors.setProtected([line.id],'committed',1,2),true);
 assert.equal(p.vectors.setProtected([],'partial',1,1),false);
 assert.equal(p.vectors.nearStatus().protectedReportId,2);
 assert.equal(p.vectors.nearStatus().nearGeometryReady,true);p.vectors.dispose();
});

test('readmitted exact terrain anchor reuses its resident mesh evidence and protected IDs are sorted',async()=>{
 const p=setup({groundHeight:()=>600});const tile={data:{renderedMesh:{}},level:1,x:0,y:0};
 p.viewer.terrainProvider={tilingScheme:{positionToTileXY:()=>({x:0,y:0})}};
 p.viewer.scene.globe._surface={_tilesToRender:[tile]};p.vectors.terrainChanged();p.vectors.setDiagnosticsEnabled(true);
 const feature=id=>({id,category:'masts',parts:[{kind:'Point',elevated:true,heightAgl:20,coordinates:[[8,46,650]]}]});
 await p.vectors.replace({revision:1,features:[feature('z'),feature('a')]});const calls=p.heightCalls;
 await p.vectors.replace({revision:2,features:[]});
 await p.vectors.replace({revision:3,features:[feature('z'),feature('a')]});
 assert.equal(p.heightCalls,calls);assert.equal(p.vectors.setProtected(['z','a'],'committed',3,1),true);
 assert.deepEqual(p.vectors.protectedFeatureIds(),['a','z']);assert.equal(p.vectors.nearStatus().nearGeometryReady,true);
 p.vectors.dispose();
});

test('flight cable presentation is thinner for existing and newly streamed lines, without changing geometry',async()=>{
    const p=setup();
    try{
        await p.vectors.replace({revision:1,features:[line]});
        const entity=p.sources[0].entities.values[0],positions=entity.polyline.positions;
        assert.equal(entity.polyline.width,3);
        p.vectors.setFlightPresentation(true);
        assert.equal(entity.polyline.width,1.5);
        assert.equal(entity.polyline.positions,positions);
        await p.vectors.replace({revision:2,features:[line,{...line,id:'new-cable'}]});
        assert.equal(p.sources[0].entities.values.length,2);
        assert.ok(p.sources[0].entities.values.every(e=>e.polyline.width===1.5));
        p.vectors.setFlightPresentation(false);
        assert.ok(p.sources[0].entities.values.every(e=>e.polyline.width===3));
        assert.equal(entity.polyline.positions,positions);
    }finally{p.vectors.dispose();p.wms.dispose();}
});
