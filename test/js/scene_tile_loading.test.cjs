'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../web/cesium/index.cjs');
const {partition,create}=require('../../web/features/scene/scene_tile_loading.js');
const base='https://3d.geo.admin.ch/test/root.json?token=fixture&v=old';
function tree(depth=4,width=4){
    let index=0;
    function node(level){
        const id=index++,position=new C.Cartesian3(id%7,level,1);
        return {boundingVolume:{box:[0,0,0,40,0,0,0,40,0,0,0,40]},geometricError:128/(level+1),
            transform:C.Matrix4.pack(C.Matrix4.fromRotationTranslation(C.Matrix3.fromRotationZ(id*.07),position),[]),
            refine:level%2?'ADD':'REPLACE',extras:{id},
            ...(level===depth||id%3===0?{content:{uri:`../models/${id}.b3dm?local=${id}`,metadata:{class:'test',properties:{id}}}}:{}),
            ...(level<depth?{children:Array.from({length:width},()=>node(level+1))}:{})};
    }
    return {asset:{version:'1.0',tilesetVersion:'fixture-version',copyright:'Test source'},properties:{id:{minimum:0,maximum:100000}},root:node(0)};
}
function nodes(root){return 1+(root.children||[]).reduce((sum,child)=>sum+nodes(child),0);}
function uri(value){const u=new URL(value);u.searchParams.sort();return u.href;}
function collect(json,fragments=new Map(),resource=base){
    const list=[];const r=new C.Resource(resource);
    if(json.asset.tilesetVersion!==undefined)r.setQueryParameters({v:json.asset.tilesetVersion});
    function visit(header,parent=C.Matrix4.IDENTITY,inherited='REPLACE'){
        const transform=C.Matrix4.multiply(parent,header.transform?C.Matrix4.unpack(header.transform):C.Matrix4.IDENTITY,new C.Matrix4());
        const refine=header.refine||inherited;
        const contents=header.contents||(header.content?[header.content]:[]);
        for(const content of contents){
            const fragment=fragments.get(content.uri);
            if(fragment){visit(fragment.root,transform,refine);continue;}
            list.push({uri:uri(r.getDerivedResource({url:content.uri||content.url}).url),
                transform:C.Matrix4.pack(transform,[]),refine,error:header.geometricError,bounds:header.boundingVolume,
                extras:header.extras,metadata:content.metadata});
        }
        for(const child of header.children||[])visit(child,transform,refine);
    }
    visit(json.root);return list.sort((a,b)=>a.uri.localeCompare(b.uri));
}

test('lazy external headers retain every LOD geometry URI, query, transform and metadata field',async()=>{
    const source=tree(),unchanged=JSON.stringify(source),fragments=new Map();let yields=0,ticks=0;
    const result=await partition(source,base,{maxNodes:32,now:()=>++ticks,pause:async()=>yields++,
        makeUrl:value=>{const url='blob:fixture/'+fragments.size;fragments.set(url,value);return url;}});
    assert.notEqual(result,source);assert.ok(fragments.size>0);assert.ok(yields>0);
    assert.ok(nodes(result.root)<=32);
    for(const fragment of fragments.values()){
        assert.ok(nodes(fragment.root)<=32);assert.equal(fragment.asset.copyright,source.asset.copyright);
        assert.equal(fragment.asset.tilesetVersion,undefined,'A local fragment does not reapply the provider version');
    }
    assert.deepEqual(collect(result,fragments),collect(source));
    assert.equal(JSON.stringify(source),unchanged,'Source JSON is never mutated');
});

test('wide, deep and multiple-content trees keep bounded fragments and exact transforms',async()=>{
    for(const source of [tree(1,600),tree(80,1),tree(3,5)]){
        source.root.contents=[{uri:'first.glb'},{uri:'second.glb'},{uri:'data:application/octet-stream;base64,AAE='}];delete source.root.content;
        const fragments=new Map(),result=await partition(source,base,{maxNodes:16,
            makeUrl:value=>{const url='blob:fixture/'+fragments.size;fragments.set(url,value);return url;}});
        assert.ok(nodes(result.root)<=16);
        for(const fragment of fragments.values())assert.ok(nodes(fragment.root)<=16);
        assert.deepEqual(collect(result,fragments),collect(source));
    }
});

test('small, implicit and unsupported trees preserve ordinary Cesium loading; cancellation yields promptly',async()=>{
    for(const source of [tree(1,2),{...tree(),root:{implicitTiling:{},boundingVolume:{region:[0,0,1,1,0,1]}}}]){
        assert.equal(await partition(source,base,{makeUrl(){throw Error('must not be used');}}),source);
    }
    const controller=new AbortController();let ticks=0;
    await assert.rejects(partition(tree(),base,{now:()=>++ticks,signal:controller.signal,
        pause:async()=>controller.abort(),makeUrl:()=>''}),{name:'AbortError'});
});

test('actual pinned Cesium tile construction retains content bounds, resource versions and world matrices',async()=>{
    const source=tree(3,4),fragments=new Map();
    source.root.transform=C.Matrix4.pack(C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(8.4,46.7,1000)),[]);
    const result=await partition(source,base,{maxNodes:16,makeUrl:data=>{
        const url='blob:fixture/'+fragments.size;fragments.set(url,data);return url;}});
    function construct(json,parts){
        const tileset=new C.Cesium3DTileset({});tileset._basePath=base;
        const resource=new C.Resource(base),root=tileset.loadTileset(resource,json),values=[];
        tileset._root=root;
        function visit(tile,currentResource){
            const content=tile._header.content,fragment=content&&parts.get(content.uri);
            if(fragment){
                const next=currentResource.getDerivedResource({url:content.uri});
                const child=tileset.loadTileset(next,fragment,tile);visit(child,next);return;
            }
            if(content){const sphere=tile.contentBoundingVolume.boundingSphere;
                values.push({uri:uri(tile._contentResource.url),matrix:C.Matrix4.pack(tile.computedTransform,[]),
                    center:C.Cartesian3.pack(sphere.center,[]),radius:sphere.radius,refine:tile.refine,error:tile.geometricError});}
            for(const child of tile.children)visit(child,currentResource);
        }
        try{visit(root,resource);return values.sort((a,b)=>a.uri.localeCompare(b.uri));}finally{tileset.destroy();}
    }
    assert.deepEqual(construct(result,fragments),construct(source,new Map()));
});

function fixture(){
    const calls=[];
    const factory={externalTileset:(tileset,tile,resource,json)=>{calls.push(json);return {json};}};
    const original=factory.externalTileset;
    const runtime={Resource:C.Resource,RequestState:C.RequestState,Cesium3DTileContentFactory:factory,Cesium3DTileset:{
        async fromUrl(){return {destroyed:false,destroy(){this.destroyed=true;},isDestroyed(){return this.destroyed;}};}}};
    return {runtime,factory,original,calls};
}

test('only owned scene layers use local headers; versioned fragments and cleanup work with actual Cesium resources',async()=>{
    const f=fixture(),getUrl=C.Resource.prototype.getUrlComponent,fetchBuffer=C.Resource.prototype.fetchArrayBuffer;
    const loader=create(f.runtime),tile=await loader.load(base,{});
    try{
        const source=tree(),content=await f.factory.externalTileset(tile,{},new C.Resource(base),source);
        assert.ok(nodes(content.json.root)<=64);assert.ok(loader.status().prepared>0);
        const owner=loader.ownerStats(tile);assert.ok(owner.headerFragments>0);assert.ok(owner.headerBytes>0);
        assert.equal(owner.headerBytes,loader.status().liveBytes);assert.equal(loader.ownerStats({}),null);
        let proxy=content.json.root;while(!proxy.content?.uri?.startsWith('fpv-scene-fragment:'))proxy=proxy.children[0];
        const resource=new C.Resource(base).getDerivedResource({url:proxy.content.uri});
        assert.equal(resource.url,proxy.content.uri,'Provider query parameters do not corrupt local fragment URLs');
        const fragment=JSON.parse(new TextDecoder().decode(await resource.clone().fetchArrayBuffer()));
        assert.ok(fragment.root);
        assert.equal((await f.factory.externalTileset(tile,{},resource,fragment)).json,fragment);
        tile.destroy();assert.equal(loader.ownerStats(tile),null);
        await assert.rejects(resource.fetchArrayBuffer(),/released/);
        const plain={asset:{version:'1.0'},root:{boundingVolume:{sphere:[0,0,0,1]},geometricError:0}};
        const unowned=await f.factory.externalTileset({}, {},new C.Resource(base),plain);
        assert.equal(unowned.json,plain);
    }finally{if(!tile.isDestroyed())tile.destroy();loader.dispose();}
    assert.equal(loader.status().liveFragments,0);assert.equal(f.factory.externalTileset,f.original);
    assert.equal(C.Resource.prototype.getUrlComponent,getUrl);
    assert.equal(C.Resource.prototype.fetchArrayBuffer,fetchBuffer);
});

test('concurrent scene owners restore hooks only after disposal and abort unfinished header preparation',async()=>{
    const f=fixture(),a=create(f.runtime),b=create(f.runtime),tile=await b.load(base,{});
    a.dispose();assert.notEqual(f.factory.externalTileset,f.original);
    const promise=f.factory.externalTileset(tile,{},new C.Resource(base),tree(6,4));
    b.dispose();await assert.rejects(promise,{name:'AbortError'});
    assert.equal(b.status().liveFragments,0);assert.equal(f.factory.externalTileset,f.original);
    tile.destroy();
});

test('urban comparison path preserves full LOD hierarchy without allocating local fragments',async()=>{
    const f=fixture(),loader=create(f.runtime),tile=await loader.load(base,{},null,null,{preserveHierarchy:true});
    try{const source=tree(5,4),result=await f.factory.externalTileset(tile,{},new C.Resource(base),source);
        assert.equal(nodes(result.json.root),1365);assert.deepEqual(collect(result.json),collect(source));
        assert.equal(loader.ownerStats(tile).headerFragments,0);assert.equal(loader.ownerStats(tile).headerBytes,0);assert.equal(loader.ownerStats(tile).preserveHierarchy,true);
    }finally{tile.destroy();loader.dispose();}
});

test('bounded desktop header groups preserve content metadata and avoid unbounded eager trees',async()=>{
    const f=fixture(),loader=create(f.runtime),tile=await loader.load(base,{},null,null,{maxHeaderNodes:512});
    try{const result=await f.factory.externalTileset(tile,{},new C.Resource(base),tree(5,4));
        assert.ok(nodes(result.json.root)<=512);assert.ok(loader.ownerStats(tile).headerFragments>0);assert.equal(loader.ownerStats(tile).maxHeaderNodes,512);
    }finally{tile.destroy();loader.dispose();}
});

test('pinned Cesium defers corrected mesh requests before fetching; capacity recovers after completion, cancellation and failure',async()=>{
    const fetch=C.Resource.prototype.fetchArrayBuffer,request=C.Cesium3DTile.prototype.requestContent;
    const factory=C.Cesium3DTileContentFactory,original=factory.b3dm;
    const fs=require('node:fs');
    const dir='test/fixtures/vertical_reference/meshes/';
    const raw=fs.readFileSync(dir+'3-3-2.b3dm');
    const bytes=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
    const requests=new Map(),factories=[];let decline=false,prepared=0,finished=0;
    const parsed=new URL(base);parsed.search='';
    C.Resource.prototype.fetchArrayBuffer=function(){
        if(decline){decline=false;return undefined;}
        const uri=new URL(this.url).pathname;
        let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
        requests.set(uri,{resource:this,resolve,reject});return promise;
    };
    let enteredFactory,releaseFactory;
    const factoryEntered=new Promise(resolve=>{enteredFactory=resolve;});
    const factoryHold=new Promise(resolve=>{releaseFactory=resolve;});
    factory.b3dm=async(...args)=>{
        factories.push(args);
        if(new URL(args[2].url).pathname==='/test/0.b3dm'){enteredFactory();await factoryHold;}
        return {destroy(){},isDestroyed(){return false;}};
    };
    const native=new C.Cesium3DTileset({});native._modelUpAxis=C.Axis.Y;native._modelForwardAxis=C.Axis.X;const runtime={...C,Cesium3DTileset:{async fromUrl(){return native;}}};
    const loader=create(runtime);
    const load=()=>loader.load(base,{},null,null,{prepareMesh:async()=>{prepared++;return {buffer:bytes};},finishMesh:(_r,result,error)=>{if(result&&!error)finished++;}});
    const pathFor=i=>'/test/'+i+'.b3dm';
    const complete=i=>{const x=requests.get(pathFor(i));x.resource.request.state=C.RequestState.RECEIVED;x.resolve(bytes);};
    try{
        const tileset=await load();assert.equal(loader.status().meshCorrectionSupported,true);
        const root=tileset.loadTileset(new C.Resource(parsed.href),{asset:{version:'1.0'},root:{boundingVolume:{region:[.1,.8,.2,.9,0,100]},geometricError:100,children:Array.from({length:8},(_,i)=>({boundingVolume:{region:[.1,.8,.2,.9,0,100]},geometricError:0,content:{uri:`${i}.b3dm`},...(i===7?{}:{extras:{fpvStructureMeshCorrection:true}})}))}});
        tileset._root=root;const t=root.children;const state=t[0]._contentState;
        decline=true;assert.equal(t[0].requestContent(),undefined);assert.equal(loader.status().meshRequestsActive,0);assert.equal(loader.status().meshRequestsSchedulerDeferred,1);
        const active=t.slice(0,4).map(tile=>tile.requestContent());
        assert.equal(loader.status().meshRequestsActive,4);assert.equal(loader.status().meshRequestsPeak,4);assert.equal(requests.size,4);
        const before=tileset.statistics.numberOfAttemptedRequests;
        for(let i=0;i<2;i++)assert.equal(t[4].requestContent(),undefined);
        assert.equal(t[5].requestContent(),undefined);assert.equal(t[4]._contentState,state);assert.equal(t[5]._contentState,state);assert.equal(requests.size,4);
        assert.equal(loader.status().meshRequestsDeferred,2);assert.equal(tileset.statistics.numberOfAttemptedRequests,before+3);
        // Unmarked content retains native behavior even under mesh pressure.
        const plain=t[7].requestContent();assert.equal(requests.size,5);complete(7);await plain;assert.equal(prepared,0);
        complete(0);await factoryEntered;
        assert.equal(prepared,1);assert.equal(finished,0);assert.equal(loader.status().meshRequestsActive,4,'Fetching bytes alone must not release the transform slot');
        assert.equal(t[4].requestContent(),undefined);assert.equal(loader.status().meshRequestsDeferred,2);
        releaseFactory();await active[0];assert.equal(finished,1);assert.equal(loader.status().meshRequestsActive,3);
        const retry=t[4].requestContent();assert.ok(retry);assert.equal(loader.status().meshRequestsActive,4);
        // Actual native cancellation restores UNLOADED without invoking the factory.
        requests.get(pathFor(1)).resource.request.cancel();complete(1);assert.equal(await active[1],undefined);assert.equal(t[1]._contentState,state);assert.equal(loader.status().meshRequestsActive,3);
        const retry2=t[5].requestContent();assert.ok(retry2);
        requests.get(pathFor(2)).reject(Error('fixture transport failure'));await assert.rejects(active[2],/fixture transport failure/);assert.equal(loader.status().meshRequestsActive,3);
        const retry3=t[6].requestContent();assert.ok(retry3);
        for(const i of [3,4,5,6])complete(i);await Promise.all([active[3],retry,retry2,retry3]);
        assert.equal(loader.status().meshRequestsActive,0);assert.equal(loader.status().meshRequestsAdmitted,7);assert.equal(prepared,5);assert.equal(finished,5);assert.equal(factories.length,6);
    }finally{if(!native.isDestroyed())native.destroy();loader.dispose();factory.b3dm=original;C.Resource.prototype.fetchArrayBuffer=fetch;}
    assert.equal(C.Cesium3DTile.prototype.requestContent,request,'Restore the native request hook after last owner');
});

test('native processing pacing leaves unprocessed tiles in the ordinary queue and restores original method',async()=>{
    const f=fixture();let limit=.5,calls=0;
    class Tile{
        constructor(owner){this._tileset=owner;this.contentReady=false;}
        process(owner,frame){
            calls++;const start=performance.now();while(performance.now()-start<1){}
            this.contentReady=true;return frame.frameNumber;
        }
    }
    const original=Tile.prototype.process, runtime={...f.runtime,VERSION:'1.145.0',Cesium3DTile:Tile};
    const loader=create(runtime),owned=await loader.load(base,{},null,null,{processBudget:()=>limit});
    const a=new Tile(owned),b=new Tile(owned),c=new Tile(owned),outside=new Tile({});
    try{
        assert.equal(loader.status().processPacingSupported,true);
        const frame={frameNumber:1};
        assert.equal(a.process(owned,frame),1);assert.equal(a.contentReady,true);
        b.process(owned,frame);assert.equal(b.contentReady,false,'do not publish or fail deferred content');
        outside.process(outside._tileset,frame);assert.equal(outside.contentReady,true,'unowned models unaffected');
        assert.equal(b.process(owned,{frameNumber:2}),2);assert.equal(b.contentReady,true,'native queue resumes on next frame');
        limit=null;c.process(owned,{frameNumber:2});assert.equal(c.contentReady,true,'pause/unrestricted path');
        const stats=loader.ownerStats(owned).processingPacing;
        assert.equal(stats.admitted,2);assert.equal(stats.deferred,1);assert.equal(stats.frames,2);
        assert.equal(calls,4);
    }finally{owned.destroy();loader.dispose();}
    assert.equal(Tile.prototype.process,original);
});

test('Sprint SSE override is scoped to the pinned visual render pass and owned tiles',async()=>{
    const f=fixture();let scale=3;
    class Tile{
        constructor(owner){this._tileset=owner;}
        getScreenSpaceError(frame,parent,fraction=1){return (parent?90:60)*fraction;}
    }
    const original=Tile.prototype.getScreenSpaceError;
    const runtime={...f.runtime,VERSION:'1.145.0',Cesium3DTile:Tile,Cesium3DTilePass:C.Cesium3DTilePass,SceneMode:C.SceneMode};
    const loader=create(runtime),owned=await loader.load(base,{},null,null,{visualSseScale:()=>scale});
    owned._pass=C.Cesium3DTilePass.RENDER;
    const a=new Tile(owned),outside=new Tile({_pass:0});
    const frame={mode:C.SceneMode.SCENE3D,tilesetPassState:{pass:0},passes:{render:true}};
    try{
        assert.equal(loader.status().visualSseSupported,true);
        assert.equal(a.getScreenSpaceError(frame,false),20);
        assert.equal(a.getScreenSpaceError(frame,false,.5),10);
        assert.equal(a.getScreenSpaceError(frame,true),90);
        assert.equal(outside.getScreenSpaceError(frame,false),60);
        for(const pass of [1,2,3,4,5,6,7]){
            owned._pass=pass;
            assert.equal(a.getScreenSpaceError(frame,false),60,'direct non-render tileset pass is untouched');
        }
        owned._pass=0;
        for(const passes of [{render:true,pick:true},{render:true,offscreen:true},{render:true,depth:true},{render:false}]){
            assert.equal(a.getScreenSpaceError({...frame,passes},false),60);
        }
        assert.equal(a.getScreenSpaceError({...frame,mode:C.SceneMode.SCENE2D},false),60);
        scale=Infinity;assert.equal(a.getScreenSpaceError(frame,false),60);
        scale=1;assert.equal(a.getScreenSpaceError(frame,false),60);
        assert.deepEqual(loader.ownerStats(owned).visualSse,{relaxedCalls:2,maxScale:3});
    }finally{owned.destroy();loader.dispose();}
    assert.equal(Tile.prototype.getScreenSpaceError,original);
});

test('pinned Cesium SSE math is unchanged for pick and parent error; only owned visible tile is relaxed',async()=>{
    const f=fixture(),runtime={...f.runtime,VERSION:C.VERSION,Cesium3DTile:C.Cesium3DTile,
        Cesium3DTilePass:C.Cesium3DTilePass,SceneMode:C.SceneMode};
    const original=C.Cesium3DTile.prototype.getScreenSpaceError,loader=create(runtime);
    const owned=await loader.load(base,{},null,null,{visualSseScale:()=>2});
    owned._pass=C.Cesium3DTilePass.RENDER;owned._scaledGeometricError=100;
    const tile={_tileset:owned,_distanceToCamera:1000,geometricError:50};
    const frame={camera:{frustum:new C.PerspectiveFrustum({fov:1,aspectRatio:1,near:1,far:10000})},
        context:{drawingBufferWidth:1000,drawingBufferHeight:1000},mode:C.SceneMode.SCENE3D,
        pixelRatio:1,tilesetPassState:{pass:0},passes:{render:true}};
    const native=original.call(tile,frame,false);
    try{
        assert.ok(native>0);
        const get=C.Cesium3DTile.prototype.getScreenSpaceError;
        assert.equal(get.call(tile,frame,false),native/2);
        assert.equal(get.call(tile,frame,true),original.call(tile,frame,true));
        owned._pass=C.Cesium3DTilePass.MOST_DETAILED_PICK;
        assert.equal(get.call(tile,frame,false),native);
    }finally{owned.destroy();loader.dispose();}
    assert.equal(C.Cesium3DTile.prototype.getScreenSpaceError,original);
});

test('pinned Cesium distant binary admission caps pending requests and protects other content',async()=>{
    const fetch=C.Resource.prototype.fetchArrayBuffer,request=C.Cesium3DTile.prototype.requestContent;
    const factory=C.Cesium3DTileContentFactory,original=factory.b3dm;
    const raw=require('node:fs').readFileSync('test/fixtures/vertical_reference/meshes/3-3-2.b3dm');
    const bytes=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
    const requests=new Map();let decline=false,limit=2;
    C.Resource.prototype.fetchArrayBuffer=function(){
        if(decline){decline=false;return undefined;}
        let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
        requests.set(new URL(this.url).pathname,{resource:this,resolve,reject});return promise;
    };
    factory.b3dm=async()=>({destroy(){},isDestroyed(){return false;}});
    const native=new C.Cesium3DTileset({});native._modelUpAxis=C.Axis.Y;native._modelForwardAxis=C.Axis.X;
    // Independent registry: the earlier pinned fixture installs a different
    // mock native transport captured by its registry.
    const modulePath=require.resolve('../../web/features/scene/scene_tile_loading.js');
    delete require.cache[modulePath];
    const isolatedCreate=require(modulePath).create;
    const loader=isolatedCreate({...C,Cesium3DTileset:{async fromUrl(){return native;}}});
    const pathFor=i=>'/test/'+i;
    const complete=(i,ext='.b3dm')=>{const x=requests.get(pathFor(i)+ext);x.resource.request.state=C.RequestState.RECEIVED;x.resolve(bytes);};
    try{
        const tileset=await loader.load(base,{},null,null,{distantRequestLimit:tile=>tile._header.extras?.protected?null:limit});tileset._pass=C.Cesium3DTilePass.RENDER;
        assert.equal(loader.status().distantRequestPacingSupported,true);
        const region=[.1,.8,.2,.9,0,100];
        const root=tileset.loadTileset(new C.Resource(base),{asset:{version:'1.0'},root:{boundingVolume:{region},geometricError:100,children:Array.from({length:7},(_,i)=>({boundingVolume:{region},geometricError:0,content:{uri:i===6?'6.json':i+'.b3dm'},extras:{protected:i===4}}))}});
        tileset._root=root;const t=root.children,state=t[0]._contentState;
        const stats=()=>loader.ownerStats(tileset).distantRequests;
        decline=true;assert.equal(t[0].requestContent(),undefined);assert.equal(stats().schedulerDeferred,1);
        const a=t[0].requestContent(),b=t[1].requestContent();assert.equal(stats().active,2);
        const before=tileset.statistics.numberOfAttemptedRequests;
        assert.equal(t[2].requestContent(),undefined);assert.equal(t[2].requestContent(),undefined);assert.equal(t[2]._contentState,state);
        assert.equal(stats().deferred,1);assert.equal(tileset.statistics.numberOfAttemptedRequests,before+2);
        const near=t[4].requestContent();assert.ok(near);assert.equal(stats().active,2);complete(4);await near;
        tileset._pass=C.Cesium3DTilePass.MOST_DETAILED_PICK;
        const detailed=t[5].requestContent();assert.ok(detailed);assert.equal(stats().active,2);
        requests.get(pathFor(5)+'.b3dm').resource.request.cancel();complete(5);await detailed;
        tileset._pass=C.Cesium3DTilePass.RENDER;
        // A JSON hierarchy request must not be paced even when slots are full.
        const header=t[6].requestContent();assert.ok(header);assert.equal(stats().active,2);
        requests.get(pathFor(6)+'.json').reject(Error('fixture header'));await assert.rejects(header,/fixture header/);
        complete(0);await a;assert.equal(stats().active,1);
        const retry=t[2].requestContent();assert.ok(retry);assert.equal(stats().active,2);
        requests.get(pathFor(1)+'.b3dm').resource.request.cancel();complete(1);await b;assert.equal(stats().active,1);
        const failing=t[3].requestContent();requests.get(pathFor(3)+'.b3dm').reject(Error('fixture failure'));await assert.rejects(failing,/fixture failure/);assert.equal(stats().active,1);
        limit=null;const unpaced=t[5].requestContent();assert.ok(unpaced);assert.equal(stats().active,1);complete(5);await unpaced;
        complete(2);await retry;assert.deepEqual(stats(),{active:0,peak:2,admitted:4,deferred:1,settled:4,schedulerDeferred:1});
    }finally{if(!native.isDestroyed())native.destroy();loader.dispose();factory.b3dm=original;C.Resource.prototype.fetchArrayBuffer=fetch;}
    assert.equal(C.Cesium3DTile.prototype.requestContent,request);
});
