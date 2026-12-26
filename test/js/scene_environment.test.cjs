const test=require('node:test'),assert=require('node:assert/strict');
const {create,time}=require('../../web/features/scene/scene_environment.js');
class Event{
    constructor(){this.listeners=new Set();}
    addEventListener(f){this.listeners.add(f);return ()=>this.listeners.delete(f);}
    fire(...v){for(const f of this.listeners)f(...v);}
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('bridge supports follow infrastructure visibility, opacity, graphics profile and disposal',async()=>{
    const values={enabled:false,opacity:1,profile:'balanced',refresh:0,disposed:false};
    const bridgeSupports={setEnabled:v=>{values.enabled=v;},setOpacity:v=>{values.opacity=v;},
        performance:v=>{values.profile=v;},refresh:()=>{values.refresh++;},dispose:()=>{values.disposed=true;}};
    const f=fixture(null,{bridgeSupports});
    f.set({structures:true,structuresOpacity:.6});await flush();
    assert.equal(values.enabled,true);
    assert.equal(values.opacity,.6);
    assert.equal(values.refresh,1);
    assert.equal(f.manager.structuresTileset(),f.primitives[0]);
    f.viewer.camera.positionCartographic.height=30000;f.viewer.scene.preUpdate.fire();
    assert.equal(values.enabled,false);
    f.viewer.camera.positionCartographic.height=1000;f.viewer.scene.preUpdate.fire();
    assert.equal(values.enabled,true);
    f.manager.performance('performance');assert.equal(values.profile,'performance');
    f.manager.navigationActive(true);assert.equal(values.profile,'navigation');
    f.manager.navigationActive(false);assert.equal(values.profile,'performance');
    f.set({structures:false});assert.equal(values.enabled,false);
    f.manager.dispose();assert.equal(values.disposed,true);
});
function fixture(loader,options={}){
    const requests=[],states=[],primitives=[],credits=new Set(),timers=new Map();let nextTimer=0;
    const C={JulianDate:{clone:x=>({...x}),fromIso8601:value=>({value})},ClockStep:{SYSTEM_CLOCK:2},SunLight:class{},Credit:class{},ShadowMode:{DISABLED:0},
        Cesium3DTileset:{fromUrl:(url,options)=>{requests.push({url,options});return loader?.(url,options)??Promise.resolve(tile(options));}}};
    const viewer={clock:{currentTime:{value:'2026-01-01T12:00:00.000Z'},clockStep:1,shouldAnimate:false},camera:{positionCartographic:{height:1000}},
        cesiumWidget:{creditDisplay:{addStaticCredit:c=>credits.add(c),removeStaticCredit:c=>credits.delete(c)}},
        scene:{light:{original:true},globe:{enableLighting:false,dynamicAtmosphereLightingFromSun:false},preUpdate:new Event(),requestRender(){},
            primitives:{add:p=>primitives.push(p),remove:p=>{primitives.splice(primitives.indexOf(p),1);p.destroy();}}}};
    function tile(options){let destroyed=false;return {...options,tileFailed:new Event(),loadProgress:new Event(),destroy(){destroyed=true;},isDestroyed:()=>destroyed};}
    const manager=create(C,viewer,(type,event)=>states.push({type,...event}),{setTimer:f=>{timers.set(++nextTimer,f);return nextTimer;},clearTimer:id=>timers.delete(id),...options});
    const set=(options={})=>manager.set({buildings:false,vegetation:false,lighting:false,...options});
    return {manager,set,C,viewer,requests,states,primitives,credits,timers,tile};
}
test('flight preparation primes shared model lighting only for requested 3D layers and reuses its texture',()=>{
    const f=fixture();let updates=0;
    const generator={colorTexture:undefined,update(state){
        assert.equal(state,f.viewer.scene.frameState);updates++;this.colorTexture={resident:true};
    }};
    f.viewer.scene.frameState={brdfLutGenerator:generator};
    f.manager.prepareGraphics();assert.equal(updates,0);
    f.set({structures:true});f.manager.prepareGraphics();assert.equal(updates,1);
    f.manager.prepareGraphics();assert.equal(updates,1,'A later flight retains the context-owned lookup');
    generator.colorTexture=undefined;
    generator.update=()=>{throw Error('unsupported lookup generator');};
    assert.doesNotThrow(()=>f.manager.prepareGraphics(),'Optional preparation must retain ordinary model loading');
    f.manager.dispose();generator.update=()=>{updates++;};
    f.manager.prepareGraphics();assert.equal(updates,1);
});

test('3D sources are opt-in and toggling retains loaded tiles without new imports or credits',async()=>{
    const p=fixture();p.set();await flush();assert.equal(p.requests.length,0);
    p.set({buildings:true});p.set({buildings:true});await flush();
    assert.equal(p.requests.length,1);const model=p.primitives[0];assert.ok(model.show);assert.equal(p.credits.size,1);
    p.set();assert.equal(model.show,false);assert.equal(model.isDestroyed(),false);assert.equal(p.credits.size,0);
    p.set({buildings:true});assert.equal(p.requests.length,1);assert.equal(model.show,true);
    p.viewer.camera.positionCartographic.height=30000;p.viewer.scene.preUpdate.fire();assert.equal(model.show,false);
    p.viewer.camera.positionCartographic.height=1000;p.viewer.scene.preUpdate.fire();assert.equal(model.show,true);
    p.manager.dispose();assert.ok(model.isDestroyed());assert.equal(p.credits.size,0);assert.equal(p.timers.size,0);
});
test('metadata failure, timeout and late completion stay local to the layer and allow retry',async()=>{
    let resolve;const p=fixture(()=>new Promise(r=>resolve=r));p.set({vegetation:true});await flush();
    const late=p.tile({});[...p.timers.values()][0]();resolve(late);await flush();
    assert.ok(late.isDestroyed());assert.equal(p.primitives.length,0);assert.equal(p.states.at(-1).state,'failed');
    p.set({vegetation:true,retry:'vegetation'});await flush();const replacement=p.tile({});resolve(replacement);await flush();
    assert.equal(p.primitives[0],replacement);assert.equal(p.states.at(-1).state,'ready');
    replacement.tileFailed.fire();assert.equal(p.states.at(-1).state,'partial');assert.ok(replacement.show);
    replacement.loadProgress.fire(0,0);assert.equal(p.states.at(-1).state,'partial');
    p.manager.dispose();assert.equal(replacement.tileFailed.listeners.size,0);
    const q=fixture(()=>Promise.reject(Error('offline')));q.set({buildings:true});await flush();
    assert.equal(q.states.at(-1).state,'failed');assert.ok(q.states.every(e=>e.type==='scene-layer-status'));q.manager.dispose();
});
test('disposal rejects late results and loading uses the current flight budget',async()=>{
    let resolve;const p=fixture(()=>new Promise(r=>resolve=r));p.set({buildings:true});await flush();
    p.manager.performance('performance');const model=p.tile({});resolve(model);await flush();
    assert.equal(model.maximumScreenSpaceError,40);assert.ok(model.cacheBytes+model.maximumCacheOverflowBytes<=32*1024*1024);
    assert.equal(model.shadows,0);assert.equal(model.preloadWhenHidden,false);
    p.manager.performance('quality');assert.equal(model.maximumScreenSpaceError,12);assert.ok(model.cacheBytes<=48*1024*1024);p.manager.dispose();
    const q=fixture(()=>new Promise(r=>resolve=r));q.set({buildings:true});await flush();q.manager.dispose();const late=q.tile({});resolve(late);await flush();
    assert.ok(late.isDestroyed());assert.equal(q.primitives.length,0);assert.equal(q.timers.size,0);
});
test('fixed route and flight times have scoped priority and restore current map lighting',()=>{
    const p=fixture();const initial=p.viewer.clock.currentTime;p.set({lighting:true});assert.equal(p.viewer.clock.clockStep,2);
    p.manager.setTime({scope:'route',enabled:true,timeUtc:'2026-06-21T12:00:00Z'});assert.equal(p.viewer.clock.currentTime.value,'2026-06-21T12:00:00.000Z');assert.equal(p.viewer.clock.shouldAnimate,false);
    p.manager.setTime({scope:'flight',enabled:true,timeUtc:'2026-12-21T17:00:00Z'});assert.equal(p.viewer.clock.currentTime.value,'2026-12-21T17:00:00.000Z');
    p.manager.setTime({scope:'flight',enabled:false});assert.equal(p.viewer.clock.currentTime.value,'2026-06-21T12:00:00.000Z');
    p.manager.setTime({scope:'route',enabled:false});assert.equal(p.viewer.clock.clockStep,2);
    p.set();assert.deepEqual(p.viewer.clock.currentTime,initial);assert.equal(p.viewer.scene.globe.enableLighting,false);
    p.manager.setTime({scope:'route',enabled:true});assert.equal(p.viewer.scene.globe.enableLighting,true);p.manager.dispose();
});
test('calendar times reject malformed, out-of-range and timezone-ambiguous values',()=>{
    for(const value of ['yesterday','2026-02-31T12:00:00Z','1800-01-01T12:00:00Z','2026-06-01T12:00:00','2026-06-01T12:00:00+02:00'])assert.throws(()=>time(value));
    assert.equal(time('2026-06-01T12:00:00.123456Z'),'2026-06-01T12:00:00.123Z');assert.equal(time(null),null);
});

test('navigation inherits or overrides each model layer independently and restores map budgets without reimports',async()=>{
    const p=fixture();p.set({buildings:true});await flush();const building=p.primitives[0];
    p.manager.navigation({buildings:false,vegetation:true});assert.equal(building.show,true,'inactive navigation cannot change map');
    p.manager.navigationActive(true);await flush();assert.equal(building.show,false);assert.equal(p.primitives.length,2);
    const trees=p.primitives[1];assert.equal(trees.show,true);assert.equal(trees.cacheBytes,12*1024*1024);
    assert.equal(building.cacheBytes,24*1024*1024);assert.equal(trees.maximumScreenSpaceError,56);
    p.manager.performance('quality');assert.equal(building.maximumScreenSpaceError,32,'navigation retains its own budget');
    p.set({buildings:true,vegetation:false});assert.equal(trees.show,true,'map updates cannot overwrite enabled navigation');
    p.manager.navigation({buildings:null,vegetation:null});assert.equal(building.show,true);assert.equal(trees.show,false);
    p.manager.navigation({buildings:true,vegetation:true});p.manager.navigationActive(false);
    assert.equal(building.show,true);assert.equal(trees.show,false);assert.equal(building.maximumScreenSpaceError,12);
    assert.equal(p.requests.length,2);assert.throws(()=>p.manager.navigation({buildings:'enabled',vegetation:null}));
    assert.equal(trees.show,false);p.manager.dispose();
});

test('offline navigation model failure remains local and a late request cannot replace restored map settings',async()=>{
    let resolve;const p=fixture(()=>new Promise(r=>resolve=r));
    p.manager.navigation({buildings:true,vegetation:false});p.manager.navigationActive(true);await flush();
    p.manager.navigationActive(false);const model=p.tile({});resolve(model);await flush();
    assert.equal(model.show,false);assert.equal(model.cacheBytes,32*1024*1024);p.manager.dispose();
    const q=fixture(()=>Promise.reject(Error('offline')));
    q.manager.navigation({buildings:false,vegetation:true});q.manager.navigationActive(true);await flush();
    assert.equal(q.states.at(-1).state,'failed');assert.ok(q.states.every(s=>s.type==='scene-layer-status'));
    q.manager.navigationActive(false);assert.equal(q.states.at(-1).state,'hidden');q.manager.dispose();
});

test('navigation overrides precede inherited map imports; cached-only and offline sources recover without inventing models',async()=>{
    const p=fixture();p.manager.navigation({active:true,buildings:false,vegetation:false});
    p.set({buildings:true,vegetation:true});await flush();assert.equal(p.requests.length,0);
    p.manager.navigationActive(false);await flush();assert.equal(p.requests.length,2);p.manager.dispose();
    const q=fixture(undefined,{cachedOnly:true});q.manager.navigation({active:true,buildings:true,vegetation:true});await flush();
    assert.equal(q.requests.length,0);assert.equal(q.primitives.length,0);assert.equal(q.states.at(-1).state,'offline');q.manager.dispose();
    let online=false;const r=fixture(undefined,{isOnline:()=>online});r.set({buildings:true});
    assert.equal(r.requests.length,0);online=true;r.manager.networkChanged();await flush();
    assert.equal(r.requests.length,1);assert.equal(r.primitives.length,1);const model=r.primitives[0];
    online=false;r.manager.networkChanged();assert.equal(r.states.at(-1).state,'offline');assert.equal(model.show,true);
    online=true;r.manager.networkChanged();assert.equal(r.requests.length,1);assert.equal(r.states.at(-1).state,'ready');r.manager.dispose();
});

test('sun lighting remains active close to ground for satellite and relief imagery and restores defaults',()=>{
 const p=fixture(),g=p.viewer.scene.globe;
 Object.assign(g,{lightingFadeInDistance:20000000,lightingFadeOutDistance:10000000,
  nightFadeInDistance:50000000,nightFadeOutDistance:10000000,vertexShadowDarkness:.3});
 // Capture a fresh manager after configuring the source defaults.
 p.manager.dispose();const manager=create(p.C,p.viewer);
 manager.set({buildings:false,vegetation:false,lighting:true});
 assert.equal(g.lightingFadeOutDistance,0);assert.equal(g.lightingFadeInDistance,1);
 assert.equal(g.nightFadeOutDistance,0);assert.equal(g.nightFadeInDistance,1);
 assert.equal(g.vertexShadowDarkness,.06);
 manager.set({buildings:false,vegetation:false,lighting:false});
 assert.equal(g.lightingFadeOutDistance,10000000);assert.equal(g.lightingFadeInDistance,20000000);
 assert.equal(g.nightFadeOutDistance,10000000);assert.equal(g.nightFadeInDistance,50000000);
 assert.equal(g.vertexShadowDarkness,.3);manager.dispose();
});

test('official swisstopo infrastructure tileset loads independently, is selectable and releases resources',async()=>{
    const p=fixture();p.set({buildings:false,vegetation:false,structures:true});await flush();
    assert.equal(p.requests.length,1);
    assert.match(p.requests[0].url,/ch\.swisstopo\.swisstlm3d\.3d\/v1\/tileset\.json/);
    const tile=p.primitives[0];assert.equal(tile.show,true);
    assert.equal(tile.cacheBytes,16*1024*1024);
    assert.equal(p.credits.size,1);
    const selected=[];
    // The tile selection preserves only metadata actually published by the service.
    const pick={content:{tileset:tile},getPropertyIds:()=>['sourceId','name'],
        getProperty:key=>key==='sourceId'?'swiss-5':'Bridge'};
    const status=p.manager.pick(pick);
    assert.equal(status,true);
    assert.equal(p.states.at(-1).type,'infrastructure-selected');
    assert.equal(p.states.at(-1).datasetSource,'ch.swisstopo.swisstlm3d.3d');
    assert.equal(p.states.at(-1).attributes.sourceId,'swiss-5');
    assert.equal(p.manager.pick({}),false);
    p.set({structures:false});
    assert.equal(p.primitives.length,0);
    assert.equal(tile.isDestroyed(),true);
    assert.equal(p.credits.size,0);
    p.set({structures:true});await flush();assert.equal(p.requests.length,2);
    assert.equal(p.primitives.length,1);
    p.manager.dispose();assert.equal(p.primitives.length,0);
});
test('offline, tile errors and renderer disposal keep infrastructure incomplete without inventing geometry',async()=>{
    const p=fixture(undefined,{cachedOnly:true});p.set({structures:true});await flush();
    assert.equal(p.primitives.length,0);
    assert.equal(p.states.at(-1).state,'offline');
    p.manager.dispose();
    const q=fixture();q.set({structures:true});await flush();
    const tile=q.primitives[0];tile.tileFailed.fire();
    assert.equal(q.states.at(-1).state,'partial');
    q.manager.dispose();
    assert.equal(tile.isDestroyed(),true);
});


test('structure transparency is independently configurable and rejects invalid ranges',async()=>{
 const p=fixture();
 p.C.Cesium3DTileStyle=class{constructor(style){this.color=style.color}};
 p.set({structures:true,structuresOpacity:.5});await flush();
 assert.equal(p.primitives[0].style.color,"color('white', 0.5)");
 p.set({buildings:true,structures:true,structuresOpacity:.8});await flush();
 assert.equal(p.primitives[0].style.color,"color('white', 0.8)");
 assert.throws(()=>p.set({structures:true,structuresOpacity:1.5}));
 p.manager.dispose();
});

test('camera preUpdate and repeated scene commands avoid redundant 3D setters and render requests',async()=>{
    const p=fixture();let draws=0;
    p.viewer.scene.requestRender=()=>{draws++;};
    p.set({buildings:true,structures:true});await flush();
    const buildings=p.primitives[0],structures=p.primitives[1];
    const originalBuildingShow=buildings.show,originalStructuresShow=structures.show;
    // Proxy the Cesium property setters to catch redundant assignments.
    const counters=new Map();
    for(const tileset of [buildings,structures]){
        let value=tileset.show,showWrites=0,detail=tileset.maximumScreenSpaceError,detailWrites=0;
        Object.defineProperty(tileset,'show',{configurable:true,get:()=>value,set:newValue=>{showWrites++;value=newValue;}});
        Object.defineProperty(tileset,'maximumScreenSpaceError',{configurable:true,get:()=>detail,set:newValue=>{detailWrites++;detail=newValue;}});
        counters.set(tileset,()=>({showWrites,detailWrites}));
    }
    const before=draws;
    for(let n=0;n<1000;n++)p.viewer.scene.preUpdate.fire();
    for(let n=0;n<50;n++)p.set({buildings:true,structures:true});
    assert.equal(draws,before,'unchanged settings do not schedule new frames');
    for(const tile of [buildings,structures])assert.deepEqual(counters.get(tile)(),{showWrites:0,detailWrites:0});
    p.viewer.camera.positionCartographic.height=30000;
    p.viewer.scene.preUpdate.fire();p.viewer.scene.preUpdate.fire();
    for(const tile of [buildings,structures])assert.equal(counters.get(tile)().showWrites,1);
    p.viewer.camera.positionCartographic.height=1000;
    p.viewer.scene.preUpdate.fire();
    for(const tile of [buildings,structures])assert.equal(counters.get(tile)().showWrites,2);
    assert.equal(buildings.show,originalBuildingShow);
    assert.equal(structures.show,originalStructuresShow);
    p.manager.performance('quality');p.manager.performance('quality');
    assert.equal(counters.get(buildings)().detailWrites,1);
    assert.equal(counters.get(structures)().detailWrites,0,'structure precision is unchanged between these profiles');
    assert.equal(p.manager.resourceStats().resident,2);
    assert.equal(p.manager.resourceStats().visible,2);
    p.manager.dispose();assert.equal(p.manager.resourceStats().resident,0);
});

test('structure alpha style is changed only when explicitly needed and selection remains intact',async()=>{
    const p=fixture();let styles=0;
    p.C.Cesium3DTileStyle=class{constructor(options){styles++;this.options=options;}};
    p.set({structures:true,structuresOpacity:.6});await flush();
    const model=p.primitives[0];
    assert.equal(styles,1);
    for(let n=0;n<20;n++)p.set({structures:true,structuresOpacity:.6});
    assert.equal(styles,1);
    p.manager.performance('quality');assert.equal(styles,1);
    p.set({structures:true,structuresOpacity:.8});assert.equal(styles,2);
    assert.equal(model.style.options.color,"color('white', 0.8)");
    const result=p.manager.pick({content:{tileset:model},getPropertyIds:()=>['identifier'],getProperty:()=>123});
    assert.equal(result,true);
    assert.equal(p.states.at(-1).datasetSource,'ch.swisstopo.swisstlm3d.3d');
    p.manager.dispose();assert.equal(styles,2);
});

test('building roofs and facades use an optional Cesium surface shader only on detailed profiles',async()=>{
    const actual=require('../../web/cesium/index.cjs');
    const p=fixture();
    p.C.CustomShader=actual.CustomShader;
    p.C.VaryingType=actual.VaryingType;
    p.C.UniformType=actual.UniformType;
    p.set({buildings:true});await flush();
    const building=p.primitives[0];
    const detailed=building.customShader;
    assert.ok(detailed instanceof actual.CustomShader,'Cesium 3D building tiles receive an optional CustomShader');
    assert.match(detailed.fragmentShaderText,/roofDetail/);
    assert.match(detailed.fragmentShaderText,/wallDetail/);
    assert.equal(detailed.uniforms.u_fpv_detail.value,.50);
    p.manager.performance('quality');
    assert.equal(building.customShader,detailed,'detail level changes without reloading 3D Tiles');
    assert.equal(detailed.uniforms.u_fpv_detail.value,.85);
    p.manager.performance('compatibility');
    assert.equal(building.customShader,undefined,'compatibility leaves the source materials untouched');
    p.manager.performance('performance');
    assert.equal(building.customShader,undefined);
    p.manager.performance('balanced');
    assert.ok(building.customShader instanceof actual.CustomShader);
    p.manager.dispose();
});

test('loaded structures and building walls follow shared tunnel apertures and release masks independently of detail',async()=>{
    const actual=require('../../web/cesium/index.cjs');let specs=[],clock=0;
    const p=fixture(null,{getTunnelApertures:()=>specs,now:()=>clock});
    for(const name of ['CustomShader','UniformType','VaryingType','Cartesian3','Cartesian4','Matrix4','EncodedCartesian3',
        'ClippingPlane','ClippingPlaneCollection','Transforms'])p.C[name]=actual[name];
    p.set({buildings:true,structures:true});await flush();
    p.viewer.camera.viewMatrix=actual.Matrix4.clone(actual.Matrix4.IDENTITY);
    const buildings=p.primitives[0],structures=p.primitives[1];
    assert.equal(structures.customShader,undefined);
    specs=[{longitude:8.6,latitude:46.7,floor:500,forward:{east:0,north:1},halfWidth:3.5,
        before:8,after:26,below:1,above:6,shape:'rectangular',grade:.1}];
    clock=500;p.viewer.scene.preUpdate.fire();
    assert.ok(structures.customShader instanceof actual.CustomShader);
    assert.match(buildings.customShader.fragmentShaderText,/fpvBuildingDetail/);
    assert.match(buildings.customShader.fragmentShaderText,/fpvPortalClips/);
    p.set({buildings:true,structures:true,buildingAppearance:'detail'});
    assert.match(buildings.customShader.fragmentShaderText,/fpvMaterialHash/);
    const code=buildings.customShader.fragmentShaderText;
    assert.match(code,/fwidth\(brickUv\)[\s\S]*if\(roof<1\.0\)[\s\S]*float grain=[\s\S]*if\(roof>0\.0\)[\s\S]*float seam=/);
    assert.match(code,/float along = dot[^;]+;\s*if .*return false;\s*float across = dot/);
    assert.match(buildings.customShader.fragmentShaderText,/fpvPortalClips/);
    p.set({buildings:true,structures:true,buildingAppearance:'source'});
    assert.doesNotMatch(buildings.customShader.fragmentShaderText,/fpvBuildingDetail/);
    assert.match(buildings.customShader.fragmentShaderText,/fpvPortalClips/);
    const shader=structures.customShader;
    specs=[{...specs[0],grade:.15}];clock=1000;p.viewer.scene.preUpdate.fire();
    assert.equal(structures.customShader,shader,'only uniforms change while the mask layout is stable');
    assert.equal(shader.uniforms.fpvApertureRoof.value.w,.15);
    const before=actual.Cartesian3.clone(shader.uniforms.fpvApertureOriginHigh.value);
    p.viewer.camera.viewMatrix=actual.Matrix4.fromTranslation(new actual.Cartesian3(-100,0,0));
    p.viewer.scene.preUpdate.fire();
    assert.ok(Math.abs(shader.uniforms.fpvApertureOriginHigh.value.x-(before.x-100))<1e-6,
        'model aperture eye coordinates track camera changes without rebuilding geometry');
    p.manager.performance('compatibility');
    assert.ok(buildings.customShader instanceof actual.CustomShader,'floor-preserving clipping survives lightweight graphics');
    specs=[];clock=1500;p.viewer.scene.preUpdate.fire();
    assert.equal(structures.customShader,undefined);assert.equal(buildings.customShader,undefined);
    p.manager.dispose();
});

test('a changed tunnel aperture reaches native model walls on the next frame rather than one throttle period late',async()=>{
    const actual=require('../../web/cesium/index.cjs');let specs=[],revision=0,reads=0,visualInvalidations=0,fullInvalidations=0;
    const p=fixture(null,{bridgeSupports:{invalidateVisualPicking:()=>visualInvalidations++,invalidateDeckCache:()=>fullInvalidations++},getTunnelApertures:()=>{reads++;return specs;},getTunnelApertureRevision:()=>revision,
        now:()=>1000});
    for(const name of ['CustomShader','UniformType','VaryingType','Cartesian3','Cartesian4','Matrix4','EncodedCartesian3',
        'ClippingPlane','ClippingPlaneCollection','Transforms'])p.C[name]=actual[name];
    p.viewer.camera.viewMatrix=actual.Matrix4.clone(actual.Matrix4.IDENTITY);
    p.set({structures:true});await flush();p.viewer.scene.preUpdate.fire();
    const visualBaseline=visualInvalidations;
    specs=[{longitude:8.6,latitude:46.7,floor:500,forward:{east:0,north:1},halfWidth:3.5,
        before:8,after:26,below:1,above:6,shape:'rectangular',grade:0}];
    revision++;p.viewer.scene.preUpdate.fire();
    const shader=p.primitives[0].customShader;
    assert.ok(shader instanceof actual.CustomShader);
    const count=reads;
    for(let i=0;i<120;i++)p.viewer.scene.preUpdate.fire();
    assert.equal(reads,count,'unchanged apertures do not clone or stringify specifications per frame');
    assert.equal(visualInvalidations,visualBaseline+1);assert.equal(fullInvalidations,0);
    specs=[{...specs[0],floor:501}];revision++;p.viewer.scene.preUpdate.fire();
    assert.equal(p.primitives[0].customShader,shader,'movement keeps the existing GPU shader');
    const position=actual.Cartesian3.fromDegrees(8.6,46.7,501);
    assert.ok(actual.Cartesian3.equalsEpsilon(shader.uniforms.fpvApertureOriginHigh.value,position,1e-9),
        'a same-time revision updates geometry without waiting another 400 ms');
    specs=[];revision++;p.viewer.scene.preUpdate.fire();
    assert.equal(p.primitives[0].customShader,undefined);
    p.manager.dispose();
});

test('per-layer diagnostics are opt-in and keep building and vegetation progress separate',async()=>{
    const p=fixture();p.set({buildings:true,vegetation:true});await flush();
    assert.equal(p.manager.resourceStats().layerStats,null);
    p.manager.setDiagnosticsEnabled(true);
    const b=p.manager.buildingsTileset(),v=p.primitives.find(t=>t!==b);
    b.loadProgress.fire(4,2);v.loadProgress.fire(1,0);b.loadProgress.fire(0,0);
    let stats=p.manager.resourceStats().layerStats;
    assert.equal(stats.buildings.peak,6);assert.equal(stats.buildings.pending,0);
    assert.ok(stats.buildings.lastBusyMs>=0);assert.equal(stats.vegetation.pending,1);
    p.manager.setDiagnosticsEnabled(false);assert.equal(p.manager.resourceStats().layerStats,null);
    p.manager.setDiagnosticsEnabled(true);assert.equal(p.manager.resourceStats().layerStats.buildings.progressEvents,0);
    p.manager.dispose();
});

test('benchmark layer overrides take precedence over map/navigation and restore original preferences',async()=>{
    const f=fixture();f.set({buildings:true,vegetation:false,structures:true});await flush();
    f.manager.navigation({active:true,buildings:false,vegetation:true});await flush();
    assert.equal(f.manager.buildingsTileset().show,false);
    const structures=f.manager.structuresTileset();
    f.manager.benchmark({buildings:true,vegetation:false,structures:false});await flush();
    assert.equal(f.manager.buildingsTileset().show,true);
    assert.equal(f.manager.structuresTileset(),null);
    assert.equal(structures.show,false);assert.equal(structures.isDestroyed(),false);
    f.manager.setDiagnosticsEnabled(true);
    assert.equal(f.manager.resourceStats().layerStats.vegetation.visible,false);
    assert.throws(()=>f.manager.benchmark({buildings:true}),/Invalid benchmark layers/);
    f.manager.benchmark(null);await flush();
    assert.equal(f.manager.buildingsTileset().show,false);
    assert.equal(f.manager.resourceStats().layerStats.vegetation.visible,true);
    assert.equal(f.manager.structuresTileset(),structures);assert.equal(structures.show,true);
    f.manager.navigationActive(false);assert.equal(f.manager.buildingsTileset().show,true);
    assert.equal(f.manager.resourceStats().layerStats.vegetation.visible,false);
    f.manager.dispose();
});

test('structures use independent distance-aware LOD and bounded profile budgets',async()=>{
    const f=fixture();f.set({buildings:true,structures:true,vegetation:true});await flush();
    const structures=f.manager.structuresTileset(),building=f.manager.buildingsTileset();
    assert.equal(structures.maximumScreenSpaceError,24);
    assert.equal(structures.dynamicScreenSpaceErrorFactor,24);
    assert.equal(structures.cacheBytes,16*1024*1024);
    assert.equal(building.dynamicScreenSpaceErrorFactor,undefined);
    f.manager.performance('quality');assert.equal(structures.maximumScreenSpaceError,24);
    assert.equal(structures.dynamicScreenSpaceErrorFactor,24);
    f.manager.performance('compatibility');assert.equal(structures.cacheBytes,16*1024*1024);
    assert.equal(structures.maximumScreenSpaceError,52);
    structures.statistics={selected:12,numberOfTrianglesSelected:123,visited:25,numberOfCommands:15,numberOfTilesWithContentReady:40};
    f.manager.setDiagnosticsEnabled(true);
    const stats=f.manager.resourceStats().layerStats.structures;
    assert.equal(stats.selectedTiles,12);assert.equal(stats.commands,15);assert.equal(stats.visitedTiles,25);
    f.manager.benchmark({buildings:true,structures:false,vegetation:true});
    assert.equal(f.manager.resourceStats().layerStats.structures.selectedTriangles,0);
    f.set({buildings:true,structures:false,vegetation:true});f.manager.benchmark(null);
    assert.equal(structures.isDestroyed(),true);f.manager.dispose();
});


test('structure tuning overrides only structures, recreates working set per case and restores settings',async()=>{
    const suppressed=[];const f=fixture(null,{bridgeSupports:{setBenchmarkSuppressed:v=>suppressed.push(v)}});
    f.set({buildings:true,vegetation:true,structures:true});await flush();
    const layers={buildings:true,vegetation:true,structures:true},building=f.manager.buildingsTileset(),original=f.manager.structuresTileset();
    const tuning={sse:40,cacheMiB:16,bridgeSupports:true};
    f.manager.benchmark(layers,tuning);await flush();
    const tuned=f.manager.structuresTileset();assert.notEqual(tuned,original);assert.equal(original.isDestroyed(),true);
    assert.equal(tuned.maximumScreenSpaceError,40);assert.equal(tuned.cacheBytes,16*1024*1024);assert.equal(tuned.maximumCacheOverflowBytes,4*1024*1024);
    assert.equal(tuned.dynamicScreenSpaceErrorFactor,24);assert.equal(tuned.foveatedConeSize,.1);
    assert.equal(f.manager.buildingsTileset(),building);
    f.manager.benchmark(layers,tuning,true);await flush();
    assert.equal(f.manager.structuresTileset(),tuned);assert.equal(tuned.isDestroyed(),false);
    for(const invalid of [{...tuning,sse:1},{...tuning,cacheMiB:999},{...tuning,bridgeSupports:'false'},{...tuning,extra:true}]){
        assert.throws(()=>f.manager.benchmark(layers,invalid),/Invalid benchmark structure tuning/);
        assert.equal(f.manager.structuresTileset(),tuned);
    }
    assert.throws(()=>f.manager.benchmark({...layers,structures:false},tuning),/requires all layers/);
    f.manager.performance('quality');f.manager.navigationActive(true);assert.equal(tuned.maximumScreenSpaceError,40);
    f.manager.benchmark(layers,{sse:24,cacheMiB:48,bridgeSupports:false});await flush();
    const second=f.manager.structuresTileset();assert.equal(tuned.isDestroyed(),true);assert.equal(second.cacheBytes,48*1024*1024);assert.equal(second.maximumScreenSpaceError,24);
    assert.equal(suppressed.at(-1),true);f.manager.setDiagnosticsEnabled(true);
    second.memoryAdjustedScreenSpaceError=42;const stats=f.manager.resourceStats().layerStats.structures;
    assert.equal(stats.memoryAdjustedScreenSpaceError,42);assert.equal(stats.maximumCacheOverflowBytes,4*1024*1024);
    f.manager.benchmark(null);await flush();assert.equal(second.isDestroyed(),true);assert.equal(suppressed.at(-1),false);
    assert.equal(f.manager.structuresTileset().cacheBytes,16*1024*1024);assert.equal(f.manager.structuresTileset().maximumScreenSpaceError,32);
    f.manager.navigationActive(false);assert.equal(f.manager.structuresTileset().maximumScreenSpaceError,24);f.manager.dispose();
});

test('bridge benchmark modes are scoped to tuning and freeze only at measurement; cleanup restores normal mode',async()=>{
    const modes=[];let frozen=0;
    const f=fixture(null,{bridgeSupports:{setBenchmarkMode:v=>modes.push(v),beginBenchmarkMeasurement:()=>frozen++}});
    f.set({buildings:true,vegetation:true,structures:true});await flush();
    const layers={buildings:true,structures:true,vegetation:true},tuning={sse:24,cacheMiB:16,bridgeSupports:true};
    f.manager.benchmark(layers,{...tuning,bridgeMode:1});await flush();
    assert.equal(modes.at(-1),1);assert.equal(frozen,0);
    f.manager.beginBenchmarkMeasurement();assert.equal(frozen,1);
    assert.throws(()=>f.manager.benchmark(layers,{...tuning,bridgeMode:3}),/Invalid benchmark/);
    assert.throws(()=>f.manager.benchmark(layers,{...tuning,bridgeMode:2,bridgeSupports:false}),/Invalid benchmark/);
    f.manager.benchmark(layers,{...tuning,bridgeMode:2});await flush();
    f.manager.beginBenchmarkMeasurement();assert.equal(frozen,1);assert.equal(modes.at(-1),2);
    f.manager.benchmark(null);await flush();assert.equal(modes.at(-1),0);f.manager.dispose();
});



test('Structures defaults remain 16 MiB across navigation and graphics profiles',async()=>{
    const f=fixture();f.set({structures:true});await flush();
    for(const mode of ['quality','balanced','performance','compatibility']){
        f.manager.performance(mode);assert.equal(f.manager.structuresTileset().cacheBytes,16*1024*1024);
    }
    f.manager.navigationActive(true);assert.equal(f.manager.structuresTileset().cacheBytes,16*1024*1024);f.manager.dispose();
});

test('adaptive Structures SSE updates only visual traversal, preserving tile identity, cache and confirmed support lifecycle',async()=>{
    let visual=0,invalidations=0,releases=0;
    const f=fixture(null,{bridgeSupports:{invalidateVisualPicking:()=>visual++,invalidateLod:()=>invalidations++,invalidateSource:()=>releases++,setEnabled(){},refresh(){},setOpacity(){},dispose(){}}});
    f.set({structures:true});await flush();const tile=f.manager.structuresTileset(),cache=tile.cacheBytes,initial=invalidations,source=releases;
    const base=f.manager.baselineStructuresSse();assert.equal(base,24);
    f.manager.setAdaptiveSse(48);assert.equal(tile.maximumScreenSpaceError,48);assert.equal(f.manager.structuresTileset(),tile);
    assert.equal(tile.cacheBytes,cache);assert.equal(visual,1);assert.equal(invalidations,initial);assert.equal(releases,source);
    f.manager.setAdaptiveSse(48);assert.equal(visual,1);
    f.manager.setAdaptiveSse(null);assert.equal(tile.maximumScreenSpaceError,base);assert.equal(visual,2);assert.equal(f.requests.length,1);
    f.manager.dispose();
});

test('building appearance presets retain geometry, update uniforms, and respect source and performance modes',async()=>{
    const actual=require('../../web/cesium/index.cjs');
    const p=fixture();
    for(const name of ['CustomShader','UniformType','VaryingType'])p.C[name]=actual[name];
    p.set({buildings:true,buildingAppearance:'materials'});await flush();
    const building=p.primitives[0],shader=building.customShader;
    assert.ok(shader instanceof actual.CustomShader);
    assert.match(shader.vertexShaderText,/czm_model\[3\]/);
    assert.match(shader.fragmentShaderText,/HAS_BASE_COLOR_TEXTURE/);
    assert.doesNotMatch(shader.fragmentShaderText,/discard|material\.alpha|gl_FragDepth/);
    assert.equal(shader.uniforms.u_fpv_close.value,0);
    p.set({buildings:true,buildingAppearance:'detail'});
    assert.equal(building.customShader,shader);
    p.manager.performance('quality');assert.equal(shader.uniforms.u_fpv_close.value,1);
    p.manager.performance('balanced');assert.equal(shader.uniforms.u_fpv_close.value,0);
    assert.equal(p.requests.length,1);
    assert.equal(p.manager.resourceStats().buildingAppearance.requested,'detail');
    p.set({buildings:true,buildingAppearance:'source'});
    assert.equal(building.customShader,undefined);assert.ok(shader.isDestroyed());
    p.set({buildings:true,buildingAppearance:'materials'});
    assert.ok(building.customShader);p.manager.performance('performance');
    assert.equal(building.customShader,undefined);assert.equal(p.requests.length,1);
    assert.throws(()=>p.set({buildings:true,buildingAppearance:'unknown'}),/Invalid building appearance/);
    p.manager.dispose();
});
test('enhanced building appearance leaves third-party shaders alone and falls back without required shader types',async()=>{
    const actual=require('../../web/cesium/index.cjs'),p=fixture();
    p.C.CustomShader=actual.CustomShader;p.C.UniformType=actual.UniformType;
    p.C.VaryingType={FLOAT:actual.VaryingType.FLOAT};
    p.set({buildings:true,buildingAppearance:'detail'});await flush();
    const building=p.primitives[0];assert.equal(building.customShader,undefined);
    const external={};building.customShader=external;p.C.VaryingType=actual.VaryingType;
    p.manager.performance('quality');assert.equal(building.customShader,external);
    p.manager.dispose();assert.equal(building.customShader,external);
});

test('experimental desktop urban cache grows with sustained pressure and does not thrash under transient SSE changes',async()=>{
    let clock=0;const p=fixture(null,{stableSceneRendering:true,now:()=>clock});p.set({buildings:true});await flush();
    const m=p.primitives[0],mb=1024*1024;assert.equal(m.cacheBytes,192*mb);assert.equal(m.maximumCacheOverflowBytes,64*mb);
    assert.equal(m.foveatedScreenSpaceError,false);assert.equal(m.cullRequestsWhileMoving,false);assert.equal(m.loadSiblings,false);
    m.memoryAdjustedScreenSpaceError=40;
    for(let i=0;i<3;i++){clock+=1000;p.viewer.scene.preUpdate.fire();}
    assert.equal(m.cacheBytes,288*mb);
    for(let i=0;i<3;i++){clock+=1000;p.viewer.scene.preUpdate.fire();}
    assert.equal(m.cacheBytes,384*mb);
    m.memoryAdjustedScreenSpaceError=24;for(let i=0;i<6;i++){clock+=1000;p.viewer.scene.preUpdate.fire();}
    assert.equal(m.cacheBytes,384*mb,'No automatic eviction pressure oscillation');
    assert.equal(p.manager.sceneStabilityObservation().layers.buildings.cacheBytes,384*mb);
    p.manager.performance('compatibility');assert.equal(m.cacheBytes,16*mb);p.manager.dispose();
    const mobile=fixture(null,{stableSceneRendering:true,mobile:true});mobile.set({buildings:true});await flush();assert.equal(mobile.primitives[0].cacheBytes,32*mb);mobile.manager.dispose();
});

test('quarantined structures invalidate local depth reuse without declaring empty space safe',async()=>{
    const p=fixture();p.set({structures:true});await flush();const t=p.manager.structuresTileset();
    t._selectedTiles=[{contentReady:true,content:{}}];t.fpvVerticalExperiment={quarantined:1};
    t.fpvVerticalCoverageAt=point=>point.longitude<8.5?'quarantined':'not-quarantined';
    assert.equal(p.manager.collisionResidencySignature({longitude:8.4,latitude:47.4}),null);
    assert.ok(p.manager.collisionResidencySignature({longitude:8.6,latitude:47.4}));
    t.fpvVerticalExperiment.quarantined=0;
    t.fpvVerticalCoverageAt=()=> 'unknown';assert.equal(p.manager.collisionResidencySignature({longitude:8.6,latitude:47.4}),null);
    t.fpvVerticalCoverageAt=()=> 'not-resident';assert.equal(p.manager.collisionResidencySignature({longitude:8.6,latitude:47.4}),null);
    t.fpvVerticalCoverageAt=()=> 'not-quarantined';assert.ok(p.manager.collisionResidencySignature({longitude:8.6,latitude:47.4}));
    assert.equal(p.manager.structureMeshInventory(),null);t.fpvStructureMeshInventory=()=>({total:1});assert.deepEqual(p.manager.structureMeshInventory(),{total:1});p.manager.dispose();
});

test('desktop urban quality keeps the building budget during flight and grows under moving churn',async()=>{
    let clock=0,q;const mb=1048576;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),{urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({buildings:true});await flush();const b=q.primitives[0];
    q.manager.performance('quality');assert.equal(b.cacheBytes,384*mb);assert.equal(b.maximumCacheOverflowBytes,128*mb);assert.equal(b.maximumScreenSpaceError,12);
    q.manager.navigationActive(true);assert.equal(b.cacheBytes,384*mb);assert.equal(b.maximumScreenSpaceError,12);
    b.totalMemoryUsageInBytes=b.cacheBytes*.99;b.memoryAdjustedScreenSpaceError=12;
    for(let i=0;i<5;i++){clock+=1000;q.viewer.scene.preUpdate.fire();}assert.equal(b.cacheBytes,384*mb,'Quiet high occupancy alone is insufficient');
    for(let i=0;i<9;i++){
        b.totalMemoryUsageInBytes=b.cacheBytes*.99;
        for(let j=0;j<3;j++){b.tileLoad.fire();b.tileUnload.fire();}
        q.viewer.camera.heading=i*.01;clock+=1000;q.viewer.scene.preUpdate.fire();
    }
    assert.equal(b.cacheBytes,1024*mb);assert.equal(b.maximumScreenSpaceError,12);
    q.manager.navigationActive(false);assert.equal(b.cacheBytes,1024*mb);
    q.manager.setDiagnosticsEnabled(true);const d=q.manager.resourceStats().layerStats.buildings;
    assert.equal(d.cacheGrowths,3);assert.equal(d.urbanBuildingCacheCapMiB,1024);assert.equal(d.tileLoads,27);assert.equal(d.tileUnloads,27);
    b.tileFailed.fire({message:'private source'});assert.equal(q.manager.resourceStats().layerStats.buildings.tileFailureCount,1);
    q.manager.performance('performance');assert.equal(b.cacheBytes,48*mb);q.manager.dispose();
    const low=fixture(null,{urbanBuildingStreaming:true,deviceMemoryGiB:4});low.manager.performance('quality');low.set({buildings:true});await flush();assert.equal(low.primitives[0].cacheBytes,48*mb);low.manager.dispose();
});


test('layer profiler exposes only bounded numeric vertical qualification and distinct failure state',async()=>{
    const f=fixture();f.set({structures:true});await flush();f.manager.setDiagnosticsEnabled(true);
    try{
        const t=f.manager.structuresTileset();let d=f.manager.resourceStats().layerStats.structures;
        assert.equal(d.verticalQualification,null);assert.equal(d.layerFailed,false);
        t.fpvVerticalExperiment={corrected:2463,quarantined:568,meshCandidates:570,meshAccepted:2,meshStageFailures:{"private URL":1},meshAttempts:2,meshReady:2,
            meshResident:1,meshFailed:0,failedManifests:[],meshErrors:[{uri:'private URL'}]};
        d=f.manager.resourceStats().layerStats.structures;
        t.fpvVerticalCoverageAt=()=> 'not-resident';
        d=f.manager.resourceStats().layerStats.structures;
        assert.equal(d.verticalQualification.cameraNotResident,true);
        assert.equal(d.verticalQualification.cameraQuarantined,false);
        assert.equal(d.verticalQualification.quarantined,568,'local status never clears national quarantine');
        assert.equal(d.verticalQualification.meshPending,568);assert.deepEqual(d.verticalQualification.meshStageFailures,{});
        assert.equal(d.verticalQualification.corrected,2463);assert.equal(d.verticalQualification.meshReady,2);
        assert.equal(d.verticalQualification.meshResident,1);assert.equal(d.verticalQualification.meshFailed,0);
        assert.equal(d.verticalQualification.meshMaxBoundM,null);assert.equal(d.verticalQualification.meshErrors,undefined);
        t.tileFailed.fire({});d=f.manager.resourceStats().layerStats.structures;
        assert.equal(d.layerFailed,true);assert.equal(d.state,'partial');
    }finally{f.manager.dispose();}
});

test('directional native source admits only selected current visible building/structure features',async()=>{
    const f=fixture();try{
        f.set({buildings:true,structures:true,vegetation:true});await flush();
        const building=f.manager.buildingsTileset(),structure=f.manager.structuresTileset(),tree=f.primitives.find(t=>t!==building&&t!==structure);
        const featureFor=t=>{const tile={contentReady:true},content={tile,tileset:t};tile.content=content;t._selectedTiles=[tile];return {content,tileset:t,show:true};};
        const b=featureFor(building),s=featureFor(structure),v=featureFor(tree);
        assert.equal(f.manager.nativeCollisionRaySource(b,true),'buildings');assert.equal(f.manager.nativeCollisionRaySource(s,true),'structures');
        assert.equal(f.manager.nativeCollisionRaySource(v,true),false);b.show=false;assert.equal(f.manager.nativeCollisionRaySource(b,true),false);b.show=true;
        building._selectedTiles=[];assert.equal(f.manager.nativeCollisionRaySource(b,true),false);assert.equal(f.manager.nativeCollisionRaySource(b,false),'buildings');
        s.content.tile.content={};assert.equal(f.manager.nativeCollisionRaySource(s,false),false);
        f.set({buildings:false,structures:false,vegetation:true});assert.equal(f.manager.hasNativeCollisionModels(),false);
        assert.equal(f.manager.nativeCollisionRaySource(b,false),false);
    }finally{f.manager.dispose();}
});

test('native CPU portal exclusion is local to the swept radius and contains sloped round portal envelopes',()=>{
    const C=require('../../web/cesium/index.cjs'),{nativePortalCollisionBounds,nativePortalSweepOverlaps}=require('../../web/features/scene/scene_environment.js');
    const spec={longitude:8.2,latitude:47.3,floor:450,forward:{east:0,north:1},halfWidth:4,before:12,after:30,below:1,above:6,grade:.3,approachGrade:-.2,shape:'circular'};
    const frame=C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(spec.longitude,spec.latitude,spec.floor));
    const at=(x,y,z)=>C.Matrix4.multiplyByPoint(frame,new C.Cartesian3(x,y,z),new C.Cartesian3());
    const bounds=nativePortalCollisionBounds(C,[spec]);
    const overlap=(a,b)=>nativePortalSweepOverlaps(bounds,at(...a),at(...b),.25);
    assert.equal(overlap([0,-20,1],[0,40,1]),true,'segment crosses portal despite both endpoints outside');
    assert.equal(overlap([4.3,1,1],[4.3,2,1]),true,'radius and precision padding');
    assert.equal(overlap([5,1,1],[5,2,1]),false,'outside width');
    assert.equal(overlap([0,25,12],[0,26,12]),true,'grade expands vertical extent');
    assert.equal(overlap([0,25,16],[0,26,16]),false,'above bounded clipping region');
    assert.equal(overlap([100,0,1],[110,0,1]),false,'remote portal cannot suppress wall collision');
    assert.equal(nativePortalSweepOverlaps(nativePortalCollisionBounds(C,[{...spec,halfWidth:NaN}]),at(100,0,1),at(110,0,1),.25),true,'unknown aperture is conservative');
});

test('scene collision manager integration keeps distant portal apertures from disabling building and bridge CPU geometry',async()=>{
    const C=require('../../web/cesium/index.cjs'),Loader=require('../../web/features/scene/scene_tile_loading.js'),Registry=require('../../web/features/scene/structure_cpu_registry.js'),B=require('../../web/features/scene/structure_cpu_bvh.js'),S=require('../../web/features/scenery/scenery_collision.js');
    const orig=Loader.create,oldRegistry=globalThis.FPVStructureCpuRegistry,entries=new Map(),residents=new Map();let f;
    const origin=C.Cartesian3.fromDegrees(8.2,47.3,450),frame=C.Transforms.eastNorthUpToFixedFrame(origin),at=(x,y,z)=>C.Matrix4.multiplyByPoint(frame,new C.Cartesian3(x,y,z),new C.Cartesian3());
    const pose=(x,y,z)=>{const a=C.Cartographic.fromCartesian(at(x,y,z));return {longitude:C.Math.toDegrees(a.longitude),latitude:C.Math.toDegrees(a.latitude),height:a.height};};
    const spec=(x,y,z)=>({...pose(x,y,z),floor:pose(x,y,z).height,forward:{east:0,north:1},halfWidth:4,before:12,after:30,below:1,above:6,grade:0});
    let apertures=Array.from({length:6},(_,i)=>spec(150+i*40,0,0)),revision=1;
    Loader.create=runtime=>({load:(url,opts)=>runtime.Cesium3DTileset.fromUrl(url,opts),dispose(){},nativeCpuForTile:(_t,tile)=>entries.get(tile),nativeCpuResidentTiles:t=>residents.get(t)??[]});
    // The integration contract is geometry and portal locality, not host CPU
    // scheduling. Exercise the real traversal with a deterministic clock;
    // keep the production work caps and 1 ms deadline intact. A loaded CI
    // runner can otherwise exhaust the deadline before the first triangle.
    let expireSweep=false;
    globalThis.FPVStructureCpuRegistry={...Registry,firstSurface(tiles,get,from,to,options){return Registry.firstSurface(tiles,get,from,to,{...options,now:()=>0});},shadowSweep(tiles,get,from,to,radius,options){
        assert.equal(options.budgetMs,1);
        assert.equal(options.maxNodes,1024);assert.equal(options.maxTriangles,256);
        assert.equal(options.maxTiles,512);
        assert.equal(options.allowInitialEscape,true);assert.equal(options.positiveOnly,true);
        let reads=0;
        return Registry.shadowSweep(tiles,get,from,to,radius,{...options,now:()=>expireSweep&&reads++>0?options.budgetMs:0});
    }};
    try{
        f=fixture(undefined,{nationwideDatumExperiment:true,getTunnelApertures:()=>apertures,getTunnelApertureRevision:()=>revision});
        Object.assign(f.C,{Cartesian3:C.Cartesian3,Cartographic:C.Cartographic});
        f.set({buildings:true,structures:true});await flush();
        const building=f.manager.buildingsTileset(),structure=f.manager.structuresTileset();
        function attach(t,positions,indices){const mesh=S.parse(B.build({positions:new Float32Array(positions),indices:new Uint32Array(indices)}).buffer),tile={contentReady:true,children:[],boundingSphere:{center:origin,radius:30}};
            entries.set(tile,{mesh,enuToEcef:C.Matrix4.pack(frame,[]),headerCorrected:true});residents.set(t,[tile]);t._selectedTiles=[];t.fpvVerticalExperiment={};return tile;}
        const wall=attach(building,[0,-6,-6,0,6,-6,0,6,6,0,-6,6],[0,1,2,0,2,3]);
        // Two separate narrow decks: the gap and space underneath stay open.
        const deck=attach(structure,[-6,-5,2,6,-5,2,6,-2,2,-6,-2,2,-6,2,2,6,2,2,6,5,2,-6,5,2],[0,1,2,0,2,3,4,5,6,4,6,7]);
        f.viewer.scene.preUpdate.fire();
        const sweep=(method,a,b)=>f.manager[method](pose(...a),pose(...b),.25);
        const wallSweep=(a,b)=>sweep('nativeBuildingCollisionSweep',a,b),deckSweep=(a,b)=>sweep('nativeStructureCollisionSweep',a,b);
        assert.equal(wallSweep([-2,0,0],[2,0,0]).hit,true,'distant six portals no longer disable the building CPU path');
        assert.equal(wallSweep([2,0,0],[-2,0,0]).hit,true);
        assert.equal(deckSweep([0,-3,6],[0,-3,-2]).hit,true,'deck contact from above');
        assert.equal(deckSweep([0,3,-2],[0,3,6]).hit,true,'narrow deck contact from below');
        assert.equal(deckSweep([0,0,-2],[0,0,6]).hit,false,'gap between deck parts is not a solid envelope');
        assert.equal(deckSweep([-4,-3,0],[4,-3,0]).hit,false,'open volume beneath deck');
        const corridor=f.manager.benchmarkNativeCorridorReport(pose(-2,0,0),pose(2,0,0));
        assert.equal(corridor.blocked,true,'planning sees a resident wall across the runway');
        assert.ok(corridor.tested>0);
        const scope={from:pose(-10,0,0),to:pose(10,0,0)};
        assert.equal(f.manager.benchmarkNativeCorridorReport(pose(-2,0,0),pose(2,0,0),scope).blocked,true);
        const gap=f.manager.benchmarkNativeCorridorReport(pose(3,0,-2),pose(3,0,6));
        assert.equal(gap.blocked,false,'planning preserves the open gap');

        expireSweep=true;
        for(const result of [wallSweep([-2,0,0],[2,0,0]),deckSweep([0,-3,6],[0,-3,-2])]){
            assert.equal(result.state,'budget');assert.equal(result.hit,null);
            assert.equal(result.triangles,0);assert.equal(result.completeCoverage,false);
        }
        expireSweep=false;
        assert.equal(wallSweep([-2,0,0],[2,0,0]).hit,true,'next query can recover after a deadline');
        assert.equal(deckSweep([0,-3,6],[0,-3,-2]).hit,true);
        apertures=[spec(0,0,0)];revision++;f.viewer.scene.preUpdate.fire();
        assert.equal(wallSweep([-2,0,0],[2,0,0]).reason,'portal');
        assert.equal(deckSweep([0,-3,6],[0,-3,-2]).reason,'portal');
        apertures=[];revision++;f.viewer.scene.preUpdate.fire();
        assert.equal(wallSweep([-2,0,0],[2,0,0]).hit,true);
        building.clippingPolygons={enabled:true,length:1};assert.equal(wallSweep([-2,0,0],[2,0,0]).reason,'visual');building.clippingPolygons=undefined;
        structure.style={show:false};assert.equal(deckSweep([0,-3,6],[0,-3,-2]).reason,'visual');structure.style=undefined;
        wall.contentReady=false;assert.equal(wallSweep([-2,0,0],[2,0,0]).reason,'mesh');
        deck.contentReady=false;assert.equal(deckSweep([0,-3,6],[0,-3,-2]).reason,'mesh');
    }finally{f?.manager.dispose();Loader.create=orig;if(oldRegistry===undefined)delete globalThis.FPVStructureCpuRegistry;else globalThis.FPVStructureCpuRegistry=oldRegistry;}
});

test('native structure cache follows desktop profiles during flight and grows under SSE pressure',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),{urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({structures:true});await flush();const t=q.manager.structuresTileset();
    q.manager.performance('balanced');assert.equal(t.cacheBytes,48*mb);assert.equal(t.maximumScreenSpaceError,24);
    q.manager.navigationActive(true);assert.equal(t.cacheBytes,48*mb);
    t.memoryAdjustedScreenSpaceError=40;
    for(let i=0;i<6;i++){clock+=1000;q.viewer.scene.preUpdate.fire();}
    assert.equal(t.cacheBytes,96*mb);
    q.manager.performance('compatibility');assert.equal(t.cacheBytes,16*mb);
    q.manager.dispose();
});

test('quality facade shader skips zero-distance-weight masks while keeping derivatives outside the branch',()=>{
    const source=require('../../web/features/scene/scene_environment.js').enhancedBuildingShaderSource({VaryingType:{FLOAT:1,VEC3:2},UniformType:{FLOAT:1}},'quality','detail').fragmentShaderText;
    const branch=source.indexOf('if(detail>0.0)');assert.ok(branch>0);assert.ok(source.includes('smoothstep(45.0,110.0,dist)'));assert.ok(!source.slice(branch).includes('fwidth('));assert.ok(source.slice(branch).includes('fpvMaterialHash(floor(wallUv*8.0))'));
});

test('desktop native structure cache borrows only unused building allowance and reclaims it under pressure',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event(),update(){return 42;}}),{urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({structures:true,buildings:true});await flush();const t=q.manager.structuresTileset(),b=q.manager.buildingsTileset();
    b.totalMemoryUsageInBytes=32*mb;t.totalMemoryUsageInBytes=96*mb;t.memoryAdjustedScreenSpaceError=40;
    for(let i=0;i<15;i++){clock+=1000;q.viewer.scene.preUpdate.fire();}
    assert.equal(t.cacheBytes,288*mb);assert.equal(b.cacheBytes,192*mb);assert.equal(t.maximumScreenSpaceError,24);
    q.manager.setDiagnosticsEnabled(true);assert.equal(t.update(),42);t.loadProgress.fire(2,1);
    const tile={_contentResource:{url:'https://test/one.b3dm'}};
    t.tileLoad.fire(tile);t.tileUnload.fire(tile);clock+=1000;t.tileLoad.fire(tile);
    let stats=q.manager.resourceStats().layerStats.structures;
    assert.equal(stats.tileReloads,1);assert.equal(stats.tileRapidReloads,1);assert.equal(stats.sharedCacheBorrowedMiB,192);assert.equal(stats.cpuTilesetUpdate.calls,1);assert.equal(stats.peak,3);assert.equal(stats.progressEvents,1);
    b.totalMemoryUsageInBytes=b.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();
    stats=q.manager.resourceStats().layerStats.structures;assert.equal(t.cacheBytes,288*mb);assert.equal(stats.sharedCacheBorrowedMiB,192,'occupancy alone cannot revoke allocated headroom');
    b.memoryAdjustedScreenSpaceError=b.maximumScreenSpaceError*2;
    for(let i=0;i<9;i++){b.totalMemoryUsageInBytes=b.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();
        assert.ok(t.cacheBytes+b.cacheBytes<=672*mb,'combined allocation remains bounded');}
    stats=q.manager.resourceStats().layerStats.structures;assert.equal(b.cacheBytes,576*mb);assert.equal(t.cacheBytes,96*mb);assert.equal(stats.sharedCacheBorrowedMiB,0);assert.ok(stats.sharedCacheReclaims>=1);
    q.manager.performance('performance');assert.equal(t.cacheBytes,24*mb);q.manager.dispose();
});


test('moving structure request culling survives quiet moving windows and releases when stationary',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),{urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({structures:true});await flush();const t=q.manager.structuresTileset();
    const camera=q.viewer.camera;Object.assign(camera,{heading:0,pitch:0,roll:0});Object.assign(camera.positionCartographic,{longitude:0,latitude:.8});
    const tick=(moving,cycling)=>{t.totalMemoryUsageInBytes=t.cacheBytes*.99;if(moving)camera.positionCartographic.longitude+=.00001;if(cycling)for(let i=0;i<4;i++){t.tileLoad.fire();t.tileUnload.fire();}clock+=1000;q.viewer.scene.preUpdate.fire();};
    tick(false,false);tick(true,true);tick(true,true);assert.equal(t.cullRequestsWhileMoving,true);
    for(let i=0;i<6;i++)tick(true,false);
    assert.equal(t.cullRequestsWhileMoving,true,'quiet moving windows do not oscillate the request policy');
    for(let i=0;i<3;i++)tick(false,false);
    assert.equal(t.cullRequestsWhileMoving,false);assert.equal(t.maximumScreenSpaceError,24);q.manager.dispose();
});

test('native portal shader receives eye-space axes, without per-fragment world rotations',async()=>{
    const actual=require('../../web/cesium/index.cjs');let specs=[],revision=0;
    const p=fixture(null,{getTunnelApertures:()=>specs,getTunnelApertureRevision:()=>revision});
    for(const name of ['CustomShader','UniformType','VaryingType','Cartesian3','Cartesian4','Matrix4','EncodedCartesian3','Transforms'])p.C[name]=actual[name];
    p.viewer.camera.viewMatrix=actual.Matrix4.clone(actual.Matrix4.IDENTITY);
    p.set({structures:true});await flush();
    specs=[{longitude:8.6,latitude:46.7,floor:500,forward:{east:0,north:1},halfWidth:3.5,before:8,after:26,below:1,above:6,shape:'rectangular',grade:0}];
    revision++;p.viewer.scene.preUpdate.fire();const shader=p.primitives[0].customShader;
    assert.doesNotMatch(shader.fragmentShaderText,/czm_viewRotation \* (east|north|up)/);
    const world=actual.Cartesian3.clone(shader.uniforms.fpvApertureEast.value);
    const view=actual.Matrix4.fromRotationTranslation(actual.Matrix3.fromRotationZ(Math.PI/3),new actual.Cartesian3(-100,30,20));
    p.viewer.camera.viewMatrix=view;p.viewer.scene.preUpdate.fire();
    const expected=actual.Matrix4.multiplyByPointAsVector(view,world,new actual.Cartesian3());
    assert.ok(actual.Cartesian3.equalsEpsilon(shader.uniforms.fpvApertureEast.value,expected,1e-12));
    assert.equal(p.primitives[0].customShader,shader);p.manager.dispose();
});

test('balanced structure reserve requires repeated rapid reloads and pressure on both layers',async()=>{
    let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({structures:true,buildings:true});await flush();
    const t=q.manager.structuresTileset(),b=q.manager.buildingsTileset(),mb=1048576;
    b.totalMemoryUsageInBytes=b.cacheBytes;t.memoryAdjustedScreenSpaceError=40;
    const tick=()=>{t.totalMemoryUsageInBytes=t.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();};
    for(let i=0;i<8;i++)tick();
    assert.equal(t.cacheBytes,96*mb);
    const churn=(count=3)=>{for(let i=0;i<count;i++){
        const tile={_contentResource:{url:'https://test/reload'+i}};
        t.tileUnload.fire(tile);t.tileLoad.fire(tile);
    }tick();};
    churn();churn();assert.equal(t.cacheBytes,96*mb);
    churn();assert.equal(t.cacheBytes,160*mb);
    q.manager.setDiagnosticsEnabled(true);
    assert.equal(q.manager.resourceStats().layerStats.structures.rapidReserveMiB,64);
    for(let i=0;i<6;i++)churn();
    assert.equal(t.cacheBytes,160*mb,'moderate churn stays at the first reserve');
    for(let i=0;i<2;i++)churn(10);
    assert.equal(t.cacheBytes,160*mb);
    churn(10);assert.equal(t.cacheBytes,224*mb);
    for(let i=0;i<8;i++)churn(10);
    assert.equal(t.cacheBytes,224*mb,'bounded despite prolonged severe churn');
    assert.equal(q.manager.resourceStats().layerStats.structures.rapidReserveMiB,128);
    assert.equal(t.maximumScreenSpaceError,24);
    q.manager.performance('performance');assert.equal(t.cacheBytes,24*mb);
    assert.equal(q.manager.resourceStats().layerStats.structures.rapidReserveMiB,0);
    q.manager.dispose();
});

test('prepared model masks retain shader instances through empty and full selections',async()=>{
    const actual=require('../../web/cesium/index.cjs');
    let specs=[],capacity=0,revision=0,scheduled=null;
    const f=fixture(null,{beforePortalUpdate:()=>{if(scheduled){specs=scheduled;scheduled=null;revision++;}},
        getTunnelApertures:()=>specs,getTunnelApertureCapacity:()=>capacity,
        getTunnelApertureRevision:()=>revision});
    for(const name of ['CustomShader','UniformType','VaryingType','Cartesian3','Cartesian4','Matrix4','EncodedCartesian3'])
        f.C[name]=actual[name];
    f.viewer.camera.viewMatrix=actual.Matrix4.IDENTITY;
    f.set({buildings:true,structures:true});await flush();
    try{
        const tick=()=>f.viewer.scene.preUpdate.fire();
        tick();capacity=3;tick();
        const shaders=f.primitives.map(t=>t.customShader);
        for(const shader of shaders){
            assert.equal(shader.uniforms.fpvApertureBounds.value.x,0);
            assert.ok(shader.uniforms.fpvApertureBounds2);
            assert.equal(shader.uniforms.fpvApertureBounds3,undefined);
        }
        const spec={longitude:8.6,latitude:46.7,floor:500,forward:{east:0,north:1},
            halfWidth:4,before:8,after:26,below:1,above:6,shape:'rectangular'};
        for(const n of [1,3,0,2,0]){
            scheduled=Array(n).fill(spec);tick();
            for(const [i,t] of f.primitives.entries()){
                assert.equal(t.customShader,shaders[i]);
                for(let j=0;j<3;j++)assert.equal(t.customShader.uniforms['fpvApertureBounds'+(j||'')].value.x,j<n?4:0);
            }
        }
        capacity=0;tick();assert.equal(f.primitives[1].customShader,undefined);
    }finally{f.manager.dispose();}
});

test('geometry admission follows local flight, planned corridor and station Fresnel envelope',()=>{
    let radio={required:true,pilot:null},enabled=true;
    const f=fixture(null,{focusAdmissionEnabled:()=>enabled,radioGeometryFocus:()=>radio});
    const C=require('../../web/cesium/index.cjs');f.C.Cartesian3=C.Cartesian3;
    const at=(x,y,z=600)=>({longitude:7.45+x/76000,latitude:46.95+y/111000,height:z});
    const tile=(x,y,z,radius=5)=>{const p=at(x,y,z);return {boundingSphere:{center:C.Cartesian3.fromDegrees(p.longitude,p.latitude,p.height),radius}};};
    f.manager.setNativeFlightFocus(at(-10,0));f.manager.setNativeFlightFocus(at(0,0));
    const interested=t=>f.manager.nativeGeometryInterested(t);
    const remote=tile(1000,700,600);
    assert.equal(interested(remote),true,'unknown radio station must retain admission');
    radio={required:false};
    assert.equal(interested(tile(0,0,600)),true);
    assert.equal(interested(tile(175,0,600)),true,'forward corridor includes the safety margin');
    assert.equal(interested(tile(-45,0,600)),true,'rear and lateral proximity still matter');
    assert.equal(interested(remote),false);
    assert.equal(interested({}),true,'unknown bounds are never discarded');
    radio={required:true,pilot:at(-1000,0)};
    assert.equal(interested(tile(-500,80,600)),true,'retain a corridor including the Fresnel margin');
    assert.equal(interested(remote),false);
    f.manager.setNativeBenchmarkFocus({target:at(1000,700),standOff:at(900,700),corridor:[at(0,0),at(900,700)]});
    assert.equal(interested(remote),true,'retain planned approach despite current heading');
    f.manager.setNativeBenchmarkFocus(null);
    f.manager.setNativeFlightFocus(at(1000,700));
    assert.equal(interested(remote),true,'a tile must become eligible when focus moves');
    enabled=false;
    assert.equal(interested(tile(-1000,700,600)),true,'startup and paused modes retain the ordinary path');
    f.manager.dispose();
});

test('native ray scope includes off-camera resident tiles, missing bounds and current selection',async()=>{
    let f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event(),_selectedTiles:[]}));
    f.set({structures:true});await flush();
    const t=f.manager.structuresTileset(),p={x:0,y:0,z:0},q={x:15,y:0,z:0};
    const far={boundingSphere:{center:{x:50,y:0,z:0},radius:2}},near={boundingSphere:{center:{x:10,y:2,z:0},radius:1}};
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'no resident evidence');
    t.tileLoad.fire(far);t._selectedTiles=[far];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),false);
    t.tileLoad.fire(near);assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'off-camera resident leaf');
    t.tileUnload.fire(near);assert.equal(f.manager.nativeCollisionRayMayHit(p,q),false);
    t._selectedTiles=[near];assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true);
    t._selectedTiles=[{}];assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true);
    f.manager.dispose();
});

test('desktop small profiles spend a bounded reserve only on sustained severe rapid reloads',async()=>{
    for(const [profile,cap,reserve] of [['performance',48,32],['compatibility',16,16]]){
        let now=0,f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
            {urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>now});
        f.manager.performance(profile);f.set({structures:true});await flush();
        const t=f.manager.structuresTileset(),mb=1048576;
        t.memoryAdjustedScreenSpaceError=t.maximumScreenSpaceError*2;
        const tick=()=>{t.totalMemoryUsageInBytes=t.cacheBytes;now+=1000;f.viewer.scene.preUpdate.fire();};
        for(let i=0;i<10;i++)tick();
        assert.equal(t.cacheBytes,cap*mb);
        const churn=()=>{for(let i=0;i<3;i++){const tile={_contentResource:{url:'https://test/rapid/'+i}};t.tileUnload.fire(tile);t.tileLoad.fire(tile);}tick();};
        churn();churn();assert.equal(t.cacheBytes,cap*mb);churn();
        assert.equal(t.cacheBytes,(cap+reserve)*mb);
        for(let i=0;i<10;i++)churn();assert.equal(t.cacheBytes,(cap+reserve)*mb);
        f.manager.dispose();
    }
});

test('sprint limits speculative native requests and restores the current profile on release',async()=>{
    let clock=0;const f=fixture(null,{stableSceneRendering:true,now:()=>clock});
    f.manager.performance('quality');f.set({buildings:true});await flush();
    const m=f.primitives[0],sse=m.maximumScreenSpaceError;
    assert.equal(m.loadSiblings,true);
    f.manager.flightSprint(true);assert.equal(m.loadSiblings,false);assert.equal(m.cullRequestsWhileMoving,true);
    for(let i=0;i<4;i++){clock+=1000;f.viewer.scene.preUpdate.fire();}
    assert.equal(m.cullRequestsWhileMoving,true);assert.equal(m.maximumScreenSpaceError,sse);
    f.manager.flightSprint(false);assert.equal(m.loadSiblings,true);assert.equal(m.cullRequestsWhileMoving,false);
    f.manager.flightSprint(true);f.manager.performance('balanced');f.manager.flightSprint(false);
    assert.equal(m.loadSiblings,false);assert.equal(m.cullRequestsWhileMoving,false);f.manager.dispose();
});

test('native ray rejects empty space in conservative content boxes but retains edge, unknown and degenerate bounds',async()=>{
    const C=require('../../web/cesium/index.cjs');
    let f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event(),_selectedTiles:[]}));
    f.C.OrientedBoundingBox=C.OrientedBoundingBox;
    f.set({structures:true});await flush();
    const t=f.manager.structuresTileset(),p={x:0,y:0,z:0},q={x:15,y:0,z:0};
    const tile=(y,z=1)=>({contentBoundingVolume:{
        boundingSphere:new C.BoundingSphere(new C.Cartesian3(50,y,0),60),
        boundingVolume:new C.OrientedBoundingBox(new C.Cartesian3(50,y,0),C.Matrix3.fromScale(new C.Cartesian3(60,1,z)))},
        boundingSphere:new C.BoundingSphere(new C.Cartesian3(),1000)});
    const far=tile(10),near=tile(3),degenerate=tile(10,0);
    t.tileLoad.fire(far);t._selectedTiles=[far];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),false,'sphere overlaps but narrow content box does not');
    t.tileLoad.fire(near);assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'padded edge');
    t.tileUnload.fire(near);t._selectedTiles=[degenerate];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'degenerate box fails open');
    t._selectedTiles=[{contentBoundingVolume:{boundingSphere:{center:{x:50,y:0,z:0},radius:60}}}];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'unknown tight bound fails open');
    f.manager.dispose();
});

test('ray scope excludes traversal-only JSON, tolerates dense native caches, and retains expired content',async()=>{
    let f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event(),_selectedTiles:[]}));
    f.set({structures:true});await flush();
    const t=f.manager.structuresTileset(),p={x:0,y:0,z:0},q={x:15,y:0,z:0};
    const header={hasRenderableContent:false,boundingSphere:{center:p,radius:10000}};
    const far=()=>({hasRenderableContent:true,boundingSphere:{center:{x:50,y:0,z:0},radius:2}});
    for(let i=0;i<2500;i++)t.tileLoad.fire({...header});
    const residents=Array.from({length:3000},far);for(const tile of residents)t.tileLoad.fire(tile);
    t._selectedTiles=[header,residents[0]];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),false,'hierarchy and dense cache do not disable the gate');
    t._selectedTiles=[{...header,_expiredContent:{}}];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'expired renderable evidence remains conservative');
    t._selectedTiles=[{boundingSphere:{center:p,radius:1}}];
    assert.equal(f.manager.nativeCollisionRayMayHit(p,q),true,'unknown content remains eligible');
    f.manager.dispose();
});

test('optional sprint native distant SSE does not require near terrain horizon and restores on descent',async()=>{
    const f=fixture(null,{urbanBuildingStreaming:true,deviceMemoryGiB:8});
    f.C.Cartesian3=require('../../web/cesium/index.cjs').Cartesian3;
    f.set({buildings:true,structures:true});await flush();
    const [building,structure]=f.primitives,base=building.maximumScreenSpaceError;
    const point={longitude:8,latitude:46,height:600,agl:115,verticalSpeed:0,terrainHorizon:'standard',flightStreaming:'sprint'};
    assert.equal(building.dynamicScreenSpaceError,false);
    f.manager.flightSprint(true);f.manager.setNativeFlightFocus(point);
    for(const t of [building,structure]){assert.equal(t.dynamicScreenSpaceError,true);assert.equal(t.dynamicScreenSpaceErrorDensity,.0008);}
    assert.equal(building.maximumScreenSpaceError,base);
    f.manager.setNativeFlightFocus({...point,verticalSpeed:-6});
    assert.equal(building.dynamicScreenSpaceError,false);assert.equal(building.dynamicScreenSpaceErrorDensity,.0002);
    f.manager.setNativeFlightFocus({...point,terrainHorizon:'near'});assert.equal(building.dynamicScreenSpaceError,true);
    f.manager.setNativeFlightFocus({...point,flightStreaming:'paced'});assert.equal(building.dynamicScreenSpaceError,false);
    f.manager.setNativeFlightFocus(point);f.manager.flightSprint(false);assert.equal(building.dynamicScreenSpaceError,false);
    f.manager.dispose();
});

test('Sprint tile visual SSE ramp protects aircraft, RF, unknown bounds and descent',async()=>{
    let radio={required:true,pilot:null};
    const f=fixture(null,{urbanBuildingStreaming:true,deviceMemoryGiB:8,focusAdmissionEnabled:()=>true,radioGeometryFocus:()=>radio});
    const C=require('../../web/cesium/index.cjs');f.C.Cartesian3=C.Cartesian3;
    f.set({buildings:true,structures:true});await flush();
    const at=(x,y)=>({longitude:7.45+x/76000,latitude:46.95+y/111000,height:600});
    const point={...at(0,0),agl:115,verticalSpeed:0,flightStreaming:'sprint'};
    const tile=(x,y,d,radius=2)=>{const p=at(x,y);return {_distanceToCamera:d,boundingSphere:{center:C.Cartesian3.fromDegrees(p.longitude,p.latitude,p.height),radius}};};
    const scale=t=>f.manager.nativeDistantSseScale('buildings',t);
    const requestLimit=t=>f.manager.nativeDistantRequestLimit('buildings',t);
    const far=tile(2400,0,2400);
    try{
        f.manager.flightSprint(true);f.manager.setNativeFlightFocus(point);
        assert.equal(scale(far),1,'unknown RF station fails open');assert.equal(requestLimit(far),null);
        radio={required:false};
        assert.equal(scale(tile(1000,0,450)),1);
        assert.equal(scale(tile(1000,0,1125)),2);
        assert.equal(scale(far),3);assert.equal(requestLimit(far),4);
        assert.equal(scale(tile(100,0,1600)),1,'close geometry protected even with inconsistent camera distance');assert.equal(requestLimit(tile(100,0,1600)),null);
        assert.equal(scale({...far,boundingSphere:null}),1);
        radio={required:true,pilot:at(3000,0)};
        assert.equal(scale(far),1,'RF corridor protected');assert.equal(requestLimit(far),null);
        assert.equal(scale(tile(2400,2400,3000)),3);
        assert.equal(f.manager.nativeDistantSseScale('vegetation',far),1);
        f.manager.setNativeFlightFocus({...point,verticalSpeed:-6});
        assert.equal(scale(far),1);assert.equal(requestLimit(far),null);
        f.manager.setNativeFlightFocus(point);
        f.manager.setNativeFlightFocus({...point,paused:true});
        assert.equal(scale(far),1);
    }finally{f.manager.dispose();}
});

test('depth scope includes vegetation, selected and off-camera resident tiles, and fails open for unknown bounds',async()=>{
    let f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event(),_selectedTiles:[]}));
    f.set({buildings:true,structures:true,vegetation:true});await flush();
    // The test fixture uses the actual request order, independent of source metadata.
    const all=f.primitives;
    assert.equal(all.length,3);
    const p={x:0,y:0,z:100},far=()=>({hasRenderableContent:true,boundingSphere:{center:{x:1000,y:0,z:0},radius:2}});
    assert.equal(f.manager.nativeDepthScope(p),'unknown','empty visible resident cache');
    for(const t of all){const tile=far();t.tileLoad.fire(tile);t._selectedTiles=[tile];}
    try{
        assert.equal(f.manager.nativeDepthScope(p),'clear');
        // All three native layers must contribute possible nearby geometry.
        const near={hasRenderableContent:true,boundingSphere:{center:{x:0,y:0,z:100},radius:1}};
        for(const t of all){t.tileLoad.fire(near);assert.equal(f.manager.nativeDepthScope(p),'overlap');t.tileUnload.fire(near);}
        const t=all[0],previous=t._selectedTiles;
        t._selectedTiles=[near];assert.equal(f.manager.nativeDepthScope(p),'overlap');
        t._selectedTiles=[{hasRenderableContent:true}];assert.equal(f.manager.nativeDepthScope(p),'unknown');
        t._selectedTiles=[{hasRenderableContent:false,boundingSphere:{center:p,radius:1000}}];
        assert.equal(f.manager.nativeDepthScope(p),'clear','hierarchy only is not a renderable mesh');
        t._selectedTiles=[{hasRenderableContent:false,_expiredContent:{},boundingSphere:{center:p,radius:1}}];
        assert.equal(f.manager.nativeDepthScope(p),'overlap','expired renderable coverage remains relevant');
        t._selectedTiles=previous;
        assert.equal(f.manager.nativeDepthScope({x:NaN,y:0,z:0}),'unknown');
    }finally{f.manager.dispose();}
});

test('depth scope does not certify custom native model sources',async()=>{
    let f;f=fixture((_url,options)=>Promise.resolve({...f.tile(options),tileLoad:new Event(),tileUnload:new Event(),_selectedTiles:[]}),
        {urls:{buildings:'https://example.test/tileset.json'}});
    f.set({buildings:true});await flush();
    try{
        const t=f.primitives[0],far={hasRenderableContent:true,boundingSphere:{center:{x:1000,y:0,z:1000},radius:1}};
        t.tileLoad.fire(far);t._selectedTiles=[far];
        assert.equal(f.manager.nativeDepthScope({x:0,y:0,z:0}),'unknown');
    }finally{f.manager.dispose();}
});

test('mobile official native tile reload diagnostics are bounded and count actual reloads',async()=>{
    let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),{mobile:true,now:()=>clock});
    q.set({buildings:true});await flush();
    const t=q.manager.buildingsTileset();
    const tile={_contentResource:{url:'https://test/building.b3dm'}};
    q.manager.setDiagnosticsEnabled(true);
    try{
        t.tileLoad.fire(tile);t.tileUnload.fire(tile);clock+=1000;t.tileLoad.fire(tile);
        const stats=()=>q.manager.resourceStats().layerStats.buildings;
        assert.equal(stats().tileReloads,1);assert.equal(stats().tileRapidReloads,1);
        for(let i=0;i<1025;i++)t.tileLoad.fire({_contentResource:{url:'https://test/'+i+'.b3dm'}});
        assert.ok(stats().tileHistoryEvictions>=2);
        t.tileLoad.fire(tile);assert.equal(stats().tileReloads,1);
    }finally{q.manager.dispose();}
});

test('mobile native building cache grows only on sustained actual reload pressure, bounded and without LOD changes',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({buildings:true});await flush();q.manager.setDiagnosticsEnabled(true);
    try{
        const t=q.manager.buildingsTileset();
        const stats=()=>q.manager.resourceStats().layerStats.buildings;
        const old={sse:t.maximumScreenSpaceError,overflow:t.maximumCacheOverflowBytes,cull:t.cullRequestsWhileMoving,foveated:t.foveatedScreenSpaceError};
        const tiles=Array.from({length:6},(_,i)=>({_contentResource:{url:'https://test/building/'+i},hasRenderableContent:true}));
        function tick(reload=false,occupancy=1){
            if(reload)for(const x of tiles){t.tileUnload.fire(x);t.tileLoad.fire(x);}
            t.totalMemoryUsageInBytes=t.cacheBytes*occupancy;clock+=1000;q.viewer.scene.preUpdate.fire();
        }
        // New content, low occupancy, and a single burst do not grow the cache.
        for(const x of tiles)t.tileLoad.fire(x);tick();tick();tick();assert.equal(t.cacheBytes,32*mb);
        tick(true,.5);tick(true,.5);assert.equal(t.cacheBytes,32*mb);
        tick(true);tick();assert.equal(t.cacheBytes,32*mb);
        tick(true);tick(true);assert.equal(t.cacheBytes,48*mb);
        tick(true);tick(true);assert.equal(t.cacheBytes,72*mb);
        tick(true);tick(true);assert.equal(t.cacheBytes,96*mb);
        for(let i=0;i<8;i++)tick(true);
        assert.equal(t.cacheBytes,96*mb);assert.equal(stats().cacheGrowths,3);
        assert.deepEqual({sse:t.maximumScreenSpaceError,overflow:t.maximumCacheOverflowBytes,cull:t.cullRequestsWhileMoving,foveated:t.foveatedScreenSpaceError},old);
        assert.equal(stats().mobileBuildingCache.maximumMiB,96);
        assert.equal(stats().mobileBuildingCache.enabled,true);
        q.manager.navigationActive(true);q.manager.navigationActive(false);assert.equal(t.cacheBytes,96*mb);
        for(let i=0;i<5;i++)tick(false,.2);assert.equal(t.cacheBytes,96*mb,'quiet intervals do not evict the cache');
        q.manager.performance('performance');assert.equal(t.cacheBytes,24*mb);
        tick(true);tick(true);tick(true);tick(true);tick(true);assert.ok(t.cacheBytes<=48*mb);
        q.manager.performance('compatibility');assert.equal(t.cacheBytes,16*mb);
        for(let i=0;i<6;i++)tick(true);assert.equal(t.cacheBytes,16*mb);assert.equal(stats().mobileBuildingCache.enabled,false);
    }finally{q.manager.dispose();}
});

test('matched mobile cache benchmark controls get fresh building owners and restore automatic policy',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {mobile:true,urbanBuildingStreaming:true,now:()=>clock,deviceMemoryGiB:null});
    const layers={buildings:true,structures:false,vegetation:false};
    q.set({buildings:true});await flush();q.manager.setDiagnosticsEnabled(true);
    try{
        const stats=()=>q.manager.resourceStats().layerStats.buildings;
        const original=q.manager.buildingsTileset();
        assert.equal(stats().mobileBuildingCache.maximumMiB,64);
        q.manager.benchmark(layers,null,false,'fixed');await flush();
        const fixed=q.manager.buildingsTileset();assert.notEqual(fixed,original);assert.equal(original.isDestroyed(),true);
        assert.equal(stats().mobileBuildingCache.mode,'fixed');assert.equal(stats().mobileBuildingCache.enabled,false);
        const tile={hasRenderableContent:true,_contentResource:{url:'https://test/building'}};
        for(let i=0;i<5;i++){for(let j=0;j<4;j++){fixed.tileUnload.fire(tile);fixed.tileLoad.fire(tile);}fixed.totalMemoryUsageInBytes=32*mb;clock+=1000;q.viewer.scene.preUpdate.fire();}
        assert.equal(fixed.cacheBytes,32*mb);
        q.manager.benchmark(layers,null,false,'fixed');await flush();assert.equal(q.manager.buildingsTileset(),fixed);
        q.manager.benchmark(layers,null,false,'adaptive');await flush();const adaptive=q.manager.buildingsTileset();assert.notEqual(adaptive,fixed);
        assert.equal(stats().mobileBuildingCache.mode,'adaptive');assert.equal(stats().mobileBuildingCache.enabled,true);assert.equal(adaptive.cacheBytes,32*mb);
        assert.throws(()=>q.manager.benchmark(layers,null,false,'invalid'),/Invalid benchmark mobile building cache/);
        assert.throws(()=>q.manager.benchmark({...layers,buildings:false},null,false,'fixed'),/Invalid benchmark mobile building cache/);
        q.manager.benchmark(null);await flush();assert.notEqual(q.manager.buildingsTileset(),adaptive);assert.equal(stats().mobileBuildingCache.mode,'automatic');
    }finally{q.manager.dispose();}
});

test('mobile cache expansion disabled for legacy/custom/low memory and never changes desktop policy',async()=>{
    const mb=1048576;
    for(const options of [{mobile:true,urbanBuildingStreaming:false},{mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:2},
        {mobile:true,urbanBuildingStreaming:true,urls:{buildings:'https://test/custom'}},{mobile:false,urbanBuildingStreaming:true,deviceMemoryGiB:8}]){
        const q=fixture(null,options);q.set({buildings:true});await flush();q.manager.setDiagnosticsEnabled(true);
        try{
            const before=q.manager.buildingsTileset();const cap=before.cacheBytes;
            const layers={buildings:true,structures:false,vegetation:false};
            q.manager.benchmark(layers,null,false,'fixed');await flush();
            assert.equal(q.manager.buildingsTileset(),before);
            assert.equal(before.cacheBytes,options.mobile?32*mb:cap);
            assert.equal(q.manager.resourceStats().layerStats.buildings.mobileBuildingCache.applicable,false);
        }finally{q.manager.dispose();}
    }
});

test('mobile memory pressure restores baseline and prevents growth without recovery evidence',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({buildings:true});await flush();q.manager.setDiagnosticsEnabled(true);
    try{
        const t=q.manager.buildingsTileset();
        const tiles=Array.from({length:5},(_,i)=>({hasRenderableContent:true,_contentResource:{url:'https://test/'+i}}));
        function tick(){for(const x of tiles){t.tileUnload.fire(x);t.tileLoad.fire(x);}
            t.totalMemoryUsageInBytes=t.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();}
        for(let i=0;i<5;i++)tick();
        assert.ok(t.cacheBytes>32*mb);
        assert.equal(q.manager.trimMobileMemory().applied,true);
        assert.equal(q.manager.buildingsTileset(),t);assert.equal(t.cacheBytes,32*mb);
        for(let i=0;i<9;i++)tick();
        assert.equal(t.cacheBytes,32*mb);
        const stats=q.manager.resourceStats().layerStats.buildings.mobileBuildingCache;
        assert.equal(stats.memoryPressure,true);assert.equal(stats.enabled,false);assert.equal(stats.applicable,false);
        q.manager.performance('quality');assert.equal(t.cacheBytes,48*mb);
        for(let i=0;i<5;i++)tick();assert.equal(t.cacheBytes,48*mb);
        assert.equal(q.manager.trimMobileMemory().applied,false);
    }finally{q.manager.dispose();}
});

test('mobile memory recovery requires a fresh native headroom streak, respects newer trim epochs and restores the cache without recreating the owner',async()=>{
    const mb=1048576;let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({buildings:true});await flush();q.manager.setDiagnosticsEnabled(true);
    try{
        const t=q.manager.buildingsTileset();
        const epoch=q.manager.trimMobileMemory().pressureEpoch;
        const good={availableBytes:2200*mb,totalBytes:7200*mb,thresholdBytes:300*mb,lowMemory:false};
        function sample(dt,snapshot=good,id=epoch){clock+=dt;return q.manager.recoverMobileMemory(id,snapshot);}
        assert.equal(sample(15000).recoverySamples,1);
        assert.equal(sample(1).recoverySamples,1,'duplicate rapid samples cannot accelerate recovery');
        assert.equal(sample(14999,{...good,lowMemory:true}).recoverySamples,0);
        assert.equal(sample(15000).recoverySamples,1);
        assert.equal(sample(15000,{...good,availableBytes:1400*mb}).recoverySamples,0);
        assert.equal(sample(15000).recoverySamples,1);
        assert.equal(sample(30000).recoverySamples,1,'background / missing sample gap resets the streak');
        assert.equal(sample(15000,null).recoverySamples,0);
        assert.equal(sample(15000).recoverySamples,1);
        const next=q.manager.trimMobileMemory().pressureEpoch;
        assert.notEqual(next,epoch);
        assert.equal(sample(15000,good,epoch).recoverySamples,0,'stale recovery epoch is ignored');
        assert.equal(sample(0,good,next).recoverySamples,1);
        assert.equal(sample(15000,good,next).recoverySamples,2);
        const recovered=sample(15000,good,next);
        assert.equal(recovered.pressureActive,false);assert.equal(recovered.recoveries,1);
        assert.equal(q.manager.buildingsTileset(),t);assert.equal(t.cacheBytes,32*mb);
        const stats=()=>q.manager.resourceStats().layerStats.buildings.mobileBuildingCache;
        assert.equal(stats().memoryPressure,false);assert.equal(stats().enabled,true);
        const tiles=Array.from({length:5},(_,i)=>({hasRenderableContent:true,_contentResource:{url:'https://test/recovered/'+i}}));
        for(let i=0;i<5;i++){
            for(const x of tiles){t.tileUnload.fire(x);t.tileLoad.fire(x);}
            t.totalMemoryUsageInBytes=t.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();
        }
        assert.ok(t.cacheBytes>32*mb);
        const again=q.manager.trimMobileMemory();
        assert.equal(again.applied,true);assert.equal(t.cacheBytes,32*mb);assert.equal(stats().memoryPressure,true);
    }finally{q.manager.dispose();}
});

test('memory recovery cannot be forced by time alone or invalid/impossibly large headroom',async()=>{
    const mb=1048576;let clock=0;
    const q=fixture(null,{mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({buildings:true});await flush();
    try{
        const epoch=q.manager.trimMobileMemory().pressureEpoch;
        const invalid=[null,{availableBytes:9000*mb,totalBytes:7200*mb,thresholdBytes:300*mb,lowMemory:false},
            {availableBytes:2200*mb,totalBytes:7200*mb,thresholdBytes:0,lowMemory:false},
            {availableBytes:2200*mb,totalBytes:7200*mb,thresholdBytes:300*mb}];
        for(let i=0;i<12;i++){
            clock+=15000;
            const r=q.manager.recoverMobileMemory(epoch,invalid[i%invalid.length]);
            assert.equal(r.pressureActive,true);assert.equal(r.recoverySamples,0);
        }
        const good={availableBytes:2200*mb,totalBytes:7200*mb,thresholdBytes:300*mb,lowMemory:false};
        // Reset epoch; a rapid cluster cannot satisfy the elapsed cooldown.
        const newEpoch=q.manager.trimMobileMemory().pressureEpoch;
        for(let i=0;i<3;i++){clock+=10000;assert.equal(q.manager.recoverMobileMemory(newEpoch,good).pressureActive,true);}
        clock+=15000;assert.equal(q.manager.recoverMobileMemory(newEpoch,good).pressureActive,false);
    }finally{q.manager.dispose();}
});

test('memory recovery re-arms exact CPU memo budget without changing the live collision admission limits',async()=>{
    const Loader=require('../../web/features/scene/scene_tile_loading.js'),original=Loader.create,mb=1048576;
    let q,clock=0;const configured=[];
    Loader.create=runtime=>({load:(url,opts)=>runtime.Cesium3DTileset.fromUrl(url,opts),dispose(){},
        configureNativeCpu:(tileset,budget)=>configured.push({tileset,budget:{...budget}})});
    try{
        q=fixture(null,{mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
        q.set({buildings:true});await flush();
        const t=q.manager.buildingsTileset();
        q.manager.performance('quality');q.manager.performance('balanced');
        const normal=configured.at(-1).budget;
        assert.equal(normal.reloadCacheBytes,32*mb);
        const epoch=q.manager.trimMobileMemory().pressureEpoch;
        assert.deepEqual(configured.at(-1),{tileset:t,budget:{...normal,reloadCacheBytes:0}});
        const info={availableBytes:2200*mb,totalBytes:7200*mb,thresholdBytes:300*mb,lowMemory:false};
        for(let i=0;i<3;i++){clock+=15000;q.manager.recoverMobileMemory(epoch,info);}
        assert.deepEqual(configured.at(-1),{tileset:t,budget:normal});
        assert.equal(q.manager.buildingsTileset(),t);
        assert.equal(q.manager.trimMobileMemory().applied,true);
        assert.equal(configured.at(-1).budget.reloadCacheBytes,0);
    }finally{q?.manager.dispose();Loader.create=original;}
});

test('mobile Sprint keeps visual SSE stable while restricting only distant requests',async()=>{
    const f=fixture(null,{mobile:true,urbanBuildingStreaming:true,deviceMemoryGiB:8,focusAdmissionEnabled:()=>true,radioGeometryFocus:()=>({required:false})});
    const C=require('../../web/cesium/index.cjs');f.C.Cartesian3=C.Cartesian3;
    f.set({buildings:true});await flush();
    const [building]=f.primitives,base=building.maximumScreenSpaceError,dynamic=building.dynamicScreenSpaceError,density=building.dynamicScreenSpaceErrorDensity,cull=building.cullRequestsWhileMoving;
    const point={longitude:8,latitude:46,height:600,agl:115,verticalSpeed:0,flightStreaming:'sprint'};
    const tile={_distanceToCamera:2400,boundingSphere:{center:C.Cartesian3.fromDegrees(8.04,46,600),radius:2}};
    try{
        f.manager.flightSprint(true);f.manager.setNativeFlightFocus(point);
        assert.equal(building.maximumScreenSpaceError,base);
        assert.equal(building.dynamicScreenSpaceError,dynamic);
        assert.equal(building.dynamicScreenSpaceErrorDensity,density);
        assert.equal(building.cullRequestsWhileMoving,cull);
        assert.equal(f.manager.nativeDistantSseScale('buildings',tile),1);
        assert.equal(f.manager.nativeDistantRequestLimit('buildings',tile),2);
        f.manager.setNativeFlightFocus({...point,verticalSpeed:-6});
        assert.equal(f.manager.nativeDistantRequestLimit('buildings',tile),null);
        assert.equal(building.dynamicScreenSpaceError,dynamic);
        f.manager.flightSprint(false);
        assert.equal(building.maximumScreenSpaceError,base);
    }finally{f.manager.dispose();}
});

test('balanced desktop at the building cap admits a first structure reserve at Bern occupancy',async()=>{
    let clock=0,q;
    q=fixture((_url,options)=>Promise.resolve({...q.tile(options),tileLoad:new Event(),tileUnload:new Event()}),
        {urbanBuildingStreaming:true,deviceMemoryGiB:8,now:()=>clock});
    q.set({structures:true,buildings:true});await flush();
    const t=q.manager.structuresTileset(),b=q.manager.buildingsTileset(),mb=1048576;
    b.cacheBytes=576*mb;b.totalMemoryUsageInBytes=504*mb;t.cacheBytes=96*mb;
    const tick=()=>{t.totalMemoryUsageInBytes=t.cacheBytes;clock+=1000;q.viewer.scene.preUpdate.fire();};
    const churn=()=>{for(let i=0;i<12;i++){
        const tile={_contentResource:{url:'https://test/bern'+i}};
        t.tileUnload.fire(tile);t.tileLoad.fire(tile);
    }tick();};
    try{
        tick();churn();churn();assert.equal(t.cacheBytes,96*mb);
        churn();assert.equal(t.cacheBytes,160*mb);
        for(let i=0;i<6;i++)churn();
        assert.equal(t.cacheBytes,160*mb,'second reserve still requires >=90% building pressure');
        assert.equal(b.cacheBytes,576*mb);assert.equal(t.maximumScreenSpaceError,24);
    }finally{q.manager.dispose();}
});
