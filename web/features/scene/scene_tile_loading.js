(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVSceneTileLoading=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const registries=new WeakMap();
    const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
    const now=()=>performance.now();
    function validRegion(region){
        return Array.isArray(region)&&region.length===6&&region.every(Number.isFinite)&&
            region[0]>=-Math.PI&&region[2]<=Math.PI&&region[0]<=region[2]&&
            region[1]>=-Math.PI/2&&region[3]<=Math.PI/2&&region[1]<=region[3]&&region[4]<=region[5];
    }
    function encloseRegion(region,other){
        // Geographic regions are global, regardless of the tile's transform.
        // Keep unsupported/dateline-wrapping volumes on their original path.
        if(!validRegion(region)||!validRegion(other))return region;
        if(region[0]<=other[0]&&region[1]<=other[1]&&region[2]>=other[2]&&region[3]>=other[3]&&
            region[4]<=other[4]&&region[5]>=other[5])return region;
        const next=[Math.min(region[0],other[0]),Math.min(region[1],other[1]),
            Math.max(region[2],other[2]),Math.max(region[3],other[3]),
            Math.min(region[4],other[4]),Math.max(region[5],other[5])];
        return next.every((value,i)=>value===region[i])?region:next;
    }
    function encloseTileAncestors(tile,region){
        let expanded=0;
        for(let node=tile;node;node=node.parent){
            const volume=node._header?.boundingVolume,current=volume?.region;
            if(!validRegion(current)||!validRegion(region))break;
            const next=encloseRegion(current,region);
            if(next!==current){
                if(typeof node.createBoundingVolume!=='function')break;
                const replacement={...volume,region:next};
                // Refresh Cesium's cached volume as well as the header;
                // unchanged transforms would otherwise retain the old bounds.
                node._boundingVolume=node.createBoundingVolume(replacement,node.computedTransform,node._boundingVolume);
                node._header={...node._header,boundingVolume:replacement};
                node._updatedVisibilityFrame=-1;
                node._debugBoundingVolume=node._debugBoundingVolume&&node._debugBoundingVolume.destroy();
                expanded++;
            }
            region=next;
        }
        return expanded;
    }
    // Keep the geometry, transforms, metadata and LOD thresholds intact. Only
    // turn large explicit header subtrees into ordinary external tilesets.
    // Fragment contents stay local to this viewer.
    async function partition(json,baseUrl,{maxNodes=64,makeUrl,pause:yieldTask=pause,now:clock=now,
        budgetMs=2,signal,onBoundsExpanded=()=>{}}={}){
        if(!json?.root||!json.asset||!['0.0','1.0','1.1'].includes(json.asset.version)||
            !makeUrl||!Number.isInteger(maxNodes)||maxNodes<4)return json;
        let deadline=clock()+budgetMs,checks=0;
        function yieldIfNeeded(force=false){
            signal?.throwIfAborted();
            if((++checks%64===0||force)&&clock()>=deadline)return yieldTask().then(()=>{
                deadline=clock()+budgetMs;signal?.throwIfAborted();
            });
        }
        const nodes=[],stack=[json.root],seen=new Set();
        while(stack.length){
            const node=stack.pop();
            if(!node||typeof node!=='object'||seen.has(node)||node.implicitTiling||
                node.extensions?.['3DTILES_implicit_tiling']||!node.boundingVolume||
                node.children!==undefined&&!Array.isArray(node.children))return json;
            seen.add(node);nodes.push(node);
            if(nodes.length>300000)return json;
            for(const child of node.children||[])stack.push(child);
            const pending=yieldIfNeeded();if(pending)await pending;
        }
        const split=nodes.length>maxNodes;let expanded=0;
        const base=new URL(baseUrl);
        if(json.asset.tilesetVersion!=null)base.searchParams.set('v',String(json.asset.tilesetVersion));
        const query=new Map();
        for(const [key,value] of base.searchParams){if(!query.has(key))query.set(key,[]);query.get(key).push(value);}
        function absolute(uri){
            if(typeof uri!=='string')return uri;
            if(/^data:/i.test(uri))return uri;
            const url=new URL(uri,base);
            for(const [key,values] of query)if(url.origin===base.origin&&!url.searchParams.has(key))
                for(const value of values)url.searchParams.append(key,value);
            return url.href;
        }
        function content(value){
            const result={...value};
            if(value.uri!==undefined)result.uri=absolute(value.uri);
            if(value.url!==undefined)result.url=absolute(value.url);
            return result;
        }
        const asset={...json.asset};delete asset.tilesetVersion;
        const template={...json,asset};delete template.root;
        const copies=new Map(),sizes=new Map();
        function external(node){
            const root={...node};delete root.transform;
            const uri=makeUrl({...template,root});
            const proxy={...node,content:{uri}};delete proxy.contents;delete proxy.children;
            // The synthetic JSON proxy is not the b3dm content. Only the
            // deferred root retains the vertex-correction marker.
            if(proxy.extras?.fpvStructureMeshCorrection===true||proxy.extras?.fpvBuildingCpu){proxy.extras={...proxy.extras};delete proxy.extras.fpvStructureMeshCorrection;delete proxy.extras.fpvBuildingCpu;if(!Object.keys(proxy.extras).length)delete proxy.extras;}
            sizes.set(proxy,1);return proxy;
        }
        for(let i=nodes.length-1;i>=0;i--){
            const source=nodes[i],copy={...source};
            if(source.content)copy.content=content(source.content);
            if(source.contents)copy.contents=source.contents.map(content);
            let children=(source.children||[]).map(child=>copies.get(child));
            // Some building tiles describe their grid cell, while their own
            // content bounds include a hall extending beyond that cell. Cesium
            // rejects the tile before testing its larger content volume. Carry
            // the complete content/child regions up the hierarchy so a visible
            // roof or facade cannot disappear when its cell leaves the view.
            let region=source.boundingVolume.region;
            for(const item of [copy.content,...(copy.contents||[])])region=encloseRegion(region,item?.boundingVolume?.region);
            for(const child of children)region=encloseRegion(region,child.boundingVolume.region);
            if(region!==source.boundingVolume.region){
                copy.boundingVolume={...source.boundingVolume,region};expanded++;
            }
            let count=1+children.reduce((sum,child)=>sum+sizes.get(child),0);
            if(count>maxNodes){
                const deferred=[];
                for(const child of children){
                    deferred.push(sizes.get(child)>1?external(child):child);
                    const pending=yieldIfNeeded(true);if(pending)await pending;
                }
                children=deferred;
                while(children.length+1>maxNodes){
                    const groups=[];
                    for(let k=0;k<children.length;k+=maxNodes-1){
                        const group={boundingVolume:copy.boundingVolume,geometricError:copy.geometricError,
                            ...(copy.refine?{refine:copy.refine}:{}),children:children.slice(k,k+maxNodes-1)};
                        groups.push(external(group));
                        const pending=yieldIfNeeded(true);if(pending)await pending;
                    }
                    children=groups;const pending=yieldIfNeeded();if(pending)await pending;
                }
                count=1+children.length;
            }
            if(source.children!==undefined)copy.children=children;
            copies.set(source,copy);sizes.set(copy,count);
            const pending=yieldIfNeeded();if(pending)await pending;
        }
        if(!split&&!expanded)return json;
        onBoundsExpanded(expanded);
        return {...json,root:copies.get(json.root)};
    }
    function create(C,{headerBudgetBytes=64*1024*1024}={}){
        const factory=C.Cesium3DTileContentFactory,resourcePrototype=C.Resource?.prototype;
        const tilePrototype=C.Cesium3DTile?.prototype;
        const legacy={load:(url,options)=>C.Cesium3DTileset.fromUrl(url,options),dispose(){},status:()=>({supported:false})};
        if(!factory||typeof factory.externalTileset!=='function'||!resourcePrototype?.getUrlComponent||
            !resourcePrototype?.fetchArrayBuffer||!C.RequestState||!globalThis.TextEncoder)return legacy;
        let registry=registries.get(factory);
        if(!registry){
            const external=factory.externalTileset,getUrl=resourcePrototype.getUrlComponent;
            const binaryFactories=new Map(Object.entries(factory).filter(([name,fn])=>name!=='externalTileset'&&typeof fn==='function'));
            const meshWrappers=new Map();
            const fetchBuffer=resourcePrototype.fetchArrayBuffer;
            // Pinned Cesium 1.145: requestContent() may return undefined before
            // changing the tile state (normal RequestScheduler backpressure).
            // Reserve before any source fetch, and release after the native
            // content factory settles. Four max-size sources fit the existing
            // 64 MiB input queue budget; the converter remains serial.
            const requestContent=C.VERSION==='1.145.0'&&typeof tilePrototype?.requestContent==='function'?tilePrototype.requestContent:null;
            // Pinned processTiles() removes only non-PROCESSING tiles and
            // checks contentReady after each call. Deferring a call leaves
            // the tile in Cesium's own sorted processing queue; no readiness,
            // request-state, cache or failure counters are fabricated.
            const processContent=C.VERSION==='1.145.0'&&typeof tilePrototype?.process==='function'?tilePrototype.process:null;
            function processPaced(tileset,frameState,...rest){
                const owner=owners.get(tileset);
                if(!owner?.processBudget||this._tileset!==tileset||!Number.isInteger(frameState?.frameNumber))
                    return processContent.call(this,tileset,frameState,...rest);
                let limit;try{limit=owner.processBudget();}catch(_){limit=null;}
                if(!Number.isFinite(limit)||limit<=0)return processContent.call(this,tileset,frameState,...rest);
                const d=owner.processing;
                if(d.frame!==frameState.frameNumber){d.frame=frameState.frameNumber;d.ms=0;d.calls=0;d.frames++;}
                d.limitMs=limit;
                // Always give the owner's first priority item a chance.
                // Keep the remaining items pending for subsequent frames.
                if(d.calls>0&&d.ms>=limit){d.deferred++;return;}
                const start=now();d.calls++;d.admitted++;
                try{return processContent.call(this,tileset,frameState,...rest);}
                finally{const elapsed=Math.max(0,now()-start);d.ms+=elapsed;d.totalMs+=elapsed;d.maxMs=Math.max(d.maxMs,elapsed);d.maxFrameMs=Math.max(d.maxFrameMs,d.ms);}
            }
            // The pinned traversal uses tile-local SSE for visual selection.
            // Never change most-detailed/pick/shadow/preload passes or foreign owners.
            const nativeSse=C.VERSION==='1.145.0'&&typeof tilePrototype?.getScreenSpaceError==='function'&&
                C.Cesium3DTilePass?.RENDER===0&&C.SceneMode?.SCENE3D===3?tilePrototype.getScreenSpaceError:null;
            function visualSse(frameState,useParentGeometricError,...rest){
                const result=nativeSse.call(this,frameState,useParentGeometricError,...rest);
                if(!(result>0)||useParentGeometricError||frameState?.mode!==C.SceneMode.SCENE3D||
                    this._tileset?._pass!==C.Cesium3DTilePass.RENDER||
                    frameState?.tilesetPassState?.pass!==C.Cesium3DTilePass.RENDER||
                    frameState?.passes?.render!==true||frameState.passes.pick||frameState.passes.depth||
                    frameState.passes.offscreen||frameState.passes.pickVoxel)return result;
                const owner=owners.get(this._tileset);
                if(!owner?.visualSseScale||owner.abort.signal.aborted)return result;
                let scale;try{scale=owner.visualSseScale(this);}catch(_){return result;}
                if(!Number.isFinite(scale)||scale<=1||scale>3)return result;
                owner.visualSse.relaxedCalls++;
                owner.visualSse.maxScale=Math.max(owner.visualSse.maxScale,scale);
                return result/scale;
            }
            const meshRequestLimit=4,activeMeshTiles=new WeakSet(),deferredMeshTiles=new WeakSet();
            let meshRequestsActive=0,meshRequestsPeak=0,meshRequestsAdmitted=0,meshRequestsDeferred=0,meshRequestsSchedulerDeferred=0;
            function requestMeshContent(...args){
                const owner=owners.get(this._tileset);
                if(!owner?.prepareMesh||this._header?.extras?.fpvStructureMeshCorrection!==true)return requestContent.apply(this,args);
                if(owner.abort.signal.aborted||activeMeshTiles.has(this))return undefined;
                if(meshRequestsActive>=meshRequestLimit){
                    // Count each wait episode, not every frame of the same tile.
                    if(!deferredMeshTiles.has(this)){deferredMeshTiles.add(this);meshRequestsDeferred++;}
                    // Match Cesium's scheduler-declined accounting.
                    this._tileset.statistics.numberOfAttemptedRequests++;
                    return undefined;
                }
                deferredMeshTiles.delete(this);activeMeshTiles.add(this);meshRequestsActive++;
                const tile=this;
                const releaseSlot=()=>{if(activeMeshTiles.delete(tile))meshRequestsActive--;};
                try{
                    const pending=requestContent.apply(tile,args);
                    if(!pending){releaseSlot();meshRequestsSchedulerDeferred++;return pending;}
                    meshRequestsAdmitted++;meshRequestsPeak=Math.max(meshRequestsPeak,meshRequestsActive);
                    return Promise.resolve(pending).finally(releaseSlot);
                }catch(error){releaseSlot();throw error;}
            }
            // Optional distant-mesh admission, separate from the corrected-mesh
            // safety queue. Leave hierarchy, unknown content, near/RF geometry
            // and unowned tiles alone. Never cancel an already admitted request.
            function requestNativeContent(...args){
                const owner=owners.get(this._tileset);
                const content=this._header?.content;
                const uri=content?.uri??content?.url;
                if(!owner?.distantRequestLimit||C.Cesium3DTilePass?.RENDER!==0||this._tileset?._pass!==C.Cesium3DTilePass.RENDER||this._header?.contents||
                    typeof uri!=='string'||!/\.(?:b3dm|i3dm|cmpt|pnts|glb|gltf)(?:[?#]|$)/i.test(uri))
                    return requestMeshContent.apply(this,args);
                let limit;try{limit=owner.distantRequestLimit(this);}catch(_){limit=null;}
                if(!Number.isSafeInteger(limit)||limit<1)return requestMeshContent.apply(this,args);
                const d=owner.distantRequests;
                if(owner.abort.signal.aborted||d.activeTiles.has(this))return undefined;
                if(d.active>=limit){
                    if(!d.deferredTiles.has(this)){d.deferredTiles.add(this);d.deferred++;}
                    this._tileset.statistics.numberOfAttemptedRequests++;
                    return undefined;
                }
                d.deferredTiles.delete(this);d.activeTiles.add(this);d.active++;
                const tile=this;
                const releaseSlot=()=>{if(d.activeTiles.delete(tile))d.active--;};
                try{
                    const pending=requestMeshContent.apply(tile,args);
                    if(!pending){releaseSlot();d.schedulerDeferred++;return pending;}
                    d.admitted++;d.peak=Math.max(d.peak,d.active);
                    return Promise.resolve(pending).finally(()=>{releaseSlot();d.settled++;});
                }catch(error){releaseSlot();throw error;}
            }
            const owners=new WeakMap(),localFragments=new Map(),queue=[];
            const encoder=new TextEncoder(),prefix='fpv-scene-fragment://local/';
            let references=0,timer=null,prepared=0,fragments=0,liveBytes=0,expandedBounds=0,maxConstructionMs=0,preparation=Promise.resolve();
            function drain(){
                timer=null;const deadline=now()+2;
                do{
                    const job=queue.shift();if(!job)break;
                    try{job.signal.throwIfAborted();const start=now(),result=job.run();
                        maxConstructionMs=Math.max(maxConstructionMs,now()-start);job.resolve(result);
                    }catch(error){job.reject(error);}
                }while(queue.length&&now()<deadline);
                if(queue.length)timer=setTimeout(drain,8);
            }
            const enqueue=(run,signal)=>new Promise((resolve,reject)=>{
                queue.push({run,signal,resolve,reject});if(timer===null)timer=setTimeout(drain,0);
            });
            function release(owner){
                owner.abort.abort();
                owner.cpuPilot?.dispose();for(const remove of owner.cpuRemovers??[])remove();owner.cpuRemovers=[];
                for(const url of owner.urls.keys())localFragments.delete(url);
                liveBytes-=owner.bytes;owner.urls.clear();owner.bytes=0;
            }
            function urlComponent(...args){
                // Local fragment identities must omit the inherited provider query.
                return this._url.startsWith(prefix)?this._url:getUrl.apply(this,args);
            }
            function fetchArrayBuffer(...args){
                if(!this._url.startsWith(prefix))return fetchBuffer.apply(this,args);
                if(this.request.cancelled){
                    this.request.state=C.RequestState.CANCELLED;
                    return Promise.reject(new DOMException('Local tileset request cancelled','AbortError'));
                }
                const buffer=localFragments.get(this._url);
                if(!buffer)return Promise.reject(Error('Local tileset fragment has been released'));
                // Cesium processes this local JSON through its regular external-
                // tileset path. Skip the browser's blob registration and fetch.
                this.request.state=C.RequestState.RECEIVED;
                return Promise.resolve(buffer);
            }
            async function prepare(owner,resource,json,parent){
                const signal=owner.abort.signal;signal.throwIfAborted();
                let result=json;
                if(!resource._url.startsWith(prefix)){
                    if(owner.rewrite)json=owner.rewrite(json,parent,resource.url);
                    result=json;
                    const created=[];
                    try{
                        const task=preparation.then(()=>partition(json,resource.url,{signal,maxNodes:owner.maxHeaderNodes,onBoundsExpanded:count=>{expandedBounds+=count;},makeUrl:data=>{
                            const buffer=encoder.encode(JSON.stringify(data)).buffer;
                            if(owner.bytes+buffer.byteLength>owner.headerBudgetBytes){
                                const error=Error('Local tileset header budget reached');error.code='FPV_HEADER_BUDGET';throw error;
                            }
                            const url=`${prefix}${++fragments}.json`;
                            owner.urls.set(url,buffer.byteLength);owner.bytes+=buffer.byteLength;liveBytes+=buffer.byteLength;
                            localFragments.set(url,buffer);created.push(url);return url;
                        }}));
                        preparation=task.catch(()=>{});result=await task;
                        if(result!==json)prepared++;
                    }catch(error){
                        for(const url of created){
                            const size=owner.urls.get(url)||0;
                            owner.bytes-=size;liveBytes-=size;owner.urls.delete(url);localFragments.delete(url);
                        }
                        if(signal.aborted)throw error;
                        result=json;
                        if(error.code==='FPV_HEADER_BUDGET'){
                            // Bounds correctness must also survive the memory
                            // fallback. Repair without making more fragments.
                            const task=preparation.then(()=>partition(json,resource.url,{signal,maxNodes:300001,
                                makeUrl(){},onBoundsExpanded:count=>{expandedBounds+=count;}}));
                            preparation=task.catch(()=>{});result=await task;
                        }
                    }
                }
                return result;
            }
            async function slicedExternal(tileset,tile,resource,json){
                const owner=owners.get(tileset);
                if(!owner)return external(tileset,tile,resource,json);
                if(tile?._header?.extras?.fpvStructureMeshCorrection===true)throw Error('Expected qualified b3dm, received external tileset');
                const signal=owner.abort.signal,result=await prepare(owner,resource,json,tile.computedTransform);
                return enqueue(()=>{
                    expandedBounds+=encloseTileAncestors(tile,result.root?.boundingVolume?.region);
                    return external(tileset,tile,resource,result);
                },signal);
            }
            for(const [kind,original] of binaryFactories){
                meshWrappers.set(kind,function(tileset,tile,resource,buffer,offset=0,...rest){
                    const owner=owners.get(tileset);
                    if(tile?._header?.extras?.fpvStructureMeshCorrection!==true){
                        // Header CPU capture is opportunistic. Never await decoding,
                        // reject native content, or modify its render bytes.
                        let cpu=null;
                        if((kind==='b3dm'||kind==='glb')&&owner?.cpuPilot&&owner.prepareHeaderCpu&&!owner.abort.signal.aborted){
                            try{
                                const upAxis=tileset._modelUpAxis===C.Axis?.Y?'Y':tileset._modelUpAxis===C.Axis?.Z?'Z':null;
                                if(upAxis&&tileset._modelForwardAxis===C.Axis?.X){
                                    const result=owner.prepareHeaderCpu(tile,resource,buffer,offset,{upAxis});
                                    if(result)cpu=owner.cpuPilot.stage(tile,resource.url,result);
                                }
                            }catch(_){/* Optional capture cannot affect rendering. */}
                        }
                        if(!cpu)return original.apply(this,arguments);
                        const accept=content=>{owner.cpuPilot.commit(cpu);return content;};
                        const reject=error=>{owner.cpuPilot.cancel(cpu);throw error;};
                        try{const content=original.apply(this,arguments);return content?.then?content.then(accept,reject):accept(content);}
                        catch(error){return reject(error);}
                    }
                    if(!owner)throw Error('Missing owner for corrected structures content');
                    if(!owner.prepareMesh||kind!=='b3dm'){const error=Error('Unqualified structure mesh content format');owner.finishMesh?.(resource,null,error);throw error;}
                    const signal=owner.abort.signal,upAxis=tileset._modelUpAxis===C.Axis?.Y?'Y':tileset._modelUpAxis===C.Axis?.Z?'Z':null;
                    if(!upAxis||tileset._modelForwardAxis!==C.Axis?.X){const error=Error('Unsupported Cesium mesh axis');owner.finishMesh?.(resource,null,error);throw error;}
                    const context=this;
                    return Promise.resolve().then(()=>owner.prepareMesh(tile,resource,buffer,offset,{signal,kind,upAxis,captureCpuSource:!!owner.cpuPilot})).then(async result=>{
                        if(!result?.buffer)throw Error('Missing qualified mesh correction');signal.throwIfAborted();
                        const cpu=owner.cpuPilot?.stage(tile,resource.url,result);
                        try{
                            const content=await original.call(context,tileset,tile,resource,result.buffer,0,...rest);
                            signal.throwIfAborted();owner.finishMesh?.(resource,result,null);owner.cpuPilot?.commit(cpu);return content;
                        }catch(error){owner.cpuPilot?.cancel(cpu);if(!signal.aborted)owner.finishMesh?.(resource,null,error);throw error;}
                    });
                });
            }
            registry={
                acquire(){if(references++===0){factory.externalTileset=slicedExternal;resourcePrototype.getUrlComponent=urlComponent;
                    resourcePrototype.fetchArrayBuffer=fetchArrayBuffer;
                    if(requestContent)tilePrototype.requestContent=requestNativeContent;
                    if(processContent)tilePrototype.process=processPaced;
                    if(nativeSse)tilePrototype.getScreenSpaceError=visualSse;
                    for(const [kind,fn] of meshWrappers)factory[kind]=fn;}},
                release(){if(--references===0){
                    if(factory.externalTileset===slicedExternal)factory.externalTileset=external;
                    if(resourcePrototype.getUrlComponent===urlComponent)resourcePrototype.getUrlComponent=getUrl;
                    if(resourcePrototype.fetchArrayBuffer===fetchArrayBuffer)resourcePrototype.fetchArrayBuffer=fetchBuffer;
                    if(requestContent&&tilePrototype.requestContent===requestNativeContent)tilePrototype.requestContent=requestContent;
                    if(processContent&&tilePrototype.process===processPaced)tilePrototype.process=processContent;
                    if(nativeSse&&tilePrototype.getScreenSpaceError===visualSse)tilePrototype.getScreenSpaceError=nativeSse;
                    for(const [kind,fn] of meshWrappers)if(factory[kind]===fn)factory[kind]=binaryFactories.get(kind);
                }},
                owners,releaseOwner:release,prepare,
                status:()=>({supported:true,processPacingSupported:!!processContent,distantRequestPacingSupported:!!requestContent,visualSseSupported:!!nativeSse,meshCorrectionSupported:meshWrappers.has('b3dm')&&!!C.Axis&&!!requestContent,meshRequestLimit,meshRequestsActive,meshRequestsPeak,meshRequestsAdmitted,meshRequestsDeferred,meshRequestsSchedulerDeferred,prepared,fragments,liveFragments:localFragments.size,liveBytes,queued:queue.length,expandedBounds,maxConstructionMs})
            };
            registries.set(factory,registry);
        }
        registry.acquire();const active=new Set();let disposed=false;
        return {
            async load(url,options,configureRoot,rewrite,{preserveHierarchy=false,maxHeaderNodes=preserveHierarchy?16384:64,prepareMesh=null,prepareHeaderCpu=null,finishMesh=null,cpuPilot=null,processBudget=null,visualSseScale=null,distantRequestLimit=null}={}){
                if(![64,512,16384].includes(maxHeaderNodes))throw Error('Invalid scene header budget');
                const owner={abort:new AbortController(),urls:new Map(),bytes:0,headerBudgetBytes,rewrite,preserveHierarchy,maxHeaderNodes,prepareMesh,prepareHeaderCpu,finishMesh,cpuPilot,cpuRemovers:[],processBudget,visualSseScale,distantRequestLimit,distantRequests:{activeTiles:new WeakSet(),deferredTiles:new WeakSet(),active:0,peak:0,admitted:0,deferred:0,settled:0,schedulerDeferred:0},visualSse:{relaxedCalls:0,maxScale:1},processing:{frame:null,ms:0,calls:0,frames:0,limitMs:null,admitted:0,deferred:0,totalMs:0,maxMs:0,maxFrameMs:0}};active.add(owner);
                try{
                    configureRoot?.((json,resource)=>registry.prepare(owner,resource,json));
                    const tileset=await C.Cesium3DTileset.fromUrl(url,options);
                    if(disposed){tileset.destroy();throw Error('Scene loader disposed');}
                    registry.owners.set(tileset,owner);
                    if(cpuPilot){
                        for(const [event,callback] of [['tileLoad',tile=>cpuPilot.residency(tile,true)],['tileUnload',tile=>cpuPilot.residency(tile,false)],['tileFailed',event=>cpuPilot.failed(event.url)]])
                            if(tileset[event]?.addEventListener)owner.cpuRemovers.push(tileset[event].addEventListener(callback));
                    }
                    const destroy=tileset.destroy;
                    tileset.destroy=function(...args){registry.releaseOwner(owner);registry.owners.delete(tileset);active.delete(owner);return destroy.apply(this,args);};
                    return tileset;
                }catch(error){registry.releaseOwner(owner);active.delete(owner);throw error;}
            },
            status:registry.status,
            pumpNativeCpu(tileset){if(!disposed&&tileset?.show===true)registry.owners.get(tileset)?.cpuPilot?.pump?.();},
            configureNativeCpu(tileset,budget){if(!disposed)registry.owners.get(tileset)?.cpuPilot?.configureBudget?.(budget);},
            nativeCpuForTile(tileset,tile){
                const owner=tileset&&registry.owners.get(tileset);
                return !disposed&&tileset?.show===true?owner?.cpuPilot?.get(tile)??null:null;
            },
            nativeCpuResidentTiles(tileset){
                const owner=tileset&&registry.owners.get(tileset);
                return !disposed&&tileset?.show===true?owner?.cpuPilot?.residentTiles?.()??[]:[];
            },
            nativeCpuNearTiles(tileset,point,radius){
                const owner=tileset&&registry.owners.get(tileset);
                return !disposed&&tileset?.show===true?owner?.cpuPilot?.nearResidentTiles?.(point,radius)??[]:[];
            },
            ownerStats(tileset){
                const owner=tileset&&registry.owners.get(tileset);
                return owner?{processingPacing:owner.processBudget?{...owner.processing}:null,visualSse:owner.visualSseScale?{...owner.visualSse}:null,distantRequests:owner.distantRequestLimit&&registry.status().distantRequestPacingSupported?Object.fromEntries(['active','peak','admitted','deferred','settled','schedulerDeferred'].map(key=>[key,owner.distantRequests[key]])):null,headerFragments:owner.urls.size,headerBytes:owner.bytes,nativeCpu:owner.cpuPilot?.status()??null,preserveHierarchy:owner.preserveHierarchy,maxHeaderNodes:owner.maxHeaderNodes}:null;
            },
            dispose(){if(disposed)return;disposed=true;for(const owner of active)registry.releaseOwner(owner);active.clear();registry.release();}
        };
    }
    return {partition,create,encloseRegion,encloseTileAncestors};
});
