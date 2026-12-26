(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVFlightRendering=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const DEG=Math.PI/180;
    // Cesium's PerspectiveFrustum.fov denotes the larger field angle.
    // Convert a horizontal camera setting for portrait canvases.
    function perspectiveFov(horizontalDegrees,aspect){
        if(!Number.isFinite(horizontalDegrees)||horizontalDegrees<50||horizontalDegrees>140)throw Error('Invalid horizontal FOV');
        if(!Number.isFinite(aspect)||aspect<=0)throw Error('Invalid canvas aspect ratio');
        const horizontal=horizontalDegrees*DEG;
        return aspect>=1?horizontal:2*Math.atan(Math.tan(horizontal/2)/aspect);
    }
    const profiles=Object.freeze({
        quality:Object.freeze({resolutionScale:1,msaaSamples:4}),
        balanced:Object.freeze({resolutionScale:.85,msaaSamples:2}),
        performance:Object.freeze({resolutionScale:.75,msaaSamples:1}),
        compatibility:Object.freeze({resolutionScale:.65,msaaSamples:1})
    });
    // Retain recently viewed terrain and its attached imagery for return turns.
    // Cesium's LRU target counts tiles, not bytes; tiles needed by the current
    // frame may exceed it. Keep preloading and terrain detail unchanged.
    const flightTileCacheSize=512;
    function createTerrainShaderWarmup(C,viewer,{now=()=>performance.now(),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
        timeoutMs=15000}={}){
        const scene=viewer.scene,set=scene.globe._surfaceShaderSet;
        const noop={prepare:async()=>{},status:()=>({supported:false})};
        if(!set||typeof set.getShaderProgram!=='function'||!C.DerivedCommand?.createLogDepthCommand||!C.DrawCommand)return noop;
        const original=set.getShaderProgram;
        let seed=null,completed=0,total=0,preparing=false,elapsed=0;
        let cachedTerrain=null,reusedTerrain=0,modelCommandsSeen=0,uniqueModelPrograms=0;
        function shaderKey(options){
            const scalar=Object.keys(options).sort().filter(k=>!['enableFog','showUndergroundColor','numberOfDayTextures'].includes(k)&&['boolean','number','string'].includes(typeof options[k]));
            const enc=options.surfaceTile.renderedMesh.encoding;
            return JSON.stringify([scalar.map(k=>[k,options[k]]),Object.keys(enc??{}).sort().filter(k=>k!=='quantization'&&typeof enc[k]==='boolean').map(k=>[k,enc[k]]),scene.logarithmicDepthBuffer,scene.highDynamicRange]);
        }
        function environmentPrograms(programs){
            const environment=scene._environmentState;
            if(!environment)return;
            for(const command of [environment.skyBoxCommand,environment.skyAtmosphereCommand,
                environment.sunDrawCommand,environment.moonCommand]){
                const shader=command?.derivedCommands?.logDepth?.command?.shaderProgram??command?.shaderProgram;
                if(shader)programs.add(shader);
            }
            // Sun bloom's stages are normally initialized only when the Sun
            // enters the view. Create their real programs at the flight
            // viewport size without moving the camera or drawing to the screen.
            const bloom=scene.sunBloom&&scene.sun?.show?scene._sunPostProcess:null;
            const passState=scene._view?.passState;
            if(!bloom?._stages||!passState||typeof bloom.update!=='function')return;
            try{
                bloom.update(passState);
                for(let index=0;index<bloom._stages.length;index++){
                    const shader=bloom._stages.get(index)?._command?.shaderProgram;
                    if(shader)programs.add(shader);
                }
                const copyShader=bloom._copyColorCommand?.shaderProgram;
                if(copyShader)programs.add(copyShader);
            }catch(_){/* The pinned runtime can still initialize bloom on demand. */}
        }
        // This instance belongs to this viewer. Keep a snapshot: Cesium reuses
        // its options object for the next tile/imagery combination.
        set.getShaderProgram=function(options){
            const result=original.call(this,options);
            if(!seed&&options.frameState.mode===C.SceneMode.SCENE3D){
                seed={...options,surfaceTile:{...options.surfaceTile,
                    renderedMesh:{encoding:options.surfaceTile.renderedMesh.encoding}}};
            }
            return result;
        };
        async function prepare(signal,onProgress=()=>{},prepareModels){
            const start=now(),deadline=start+timeoutMs;
            const cancelled=()=>signal?.aborted||scene.isDestroyed?.()||now()>=deadline;
            const check=()=>{signal?.throwIfAborted();return !cancelled();};
            const modelAbort=new AbortController();
            const abortModels=()=>modelAbort.abort();
            signal?.addEventListener('abort',abortModels,{once:true});
            try{
                preparing=true;completed=total=modelCommandsSeen=uniqueModelPrograms=0;onProgress({completed,total});
                // Let the pending flight pose reach terrain selection before
                // collecting the normal surface-shader options.
                let modelCommands=[];
                let modelsReady=!prepareModels;
                if(prepareModels)Promise.resolve().then(()=>{
                    if(check())return prepareModels(modelAbort.signal);
                }).then(commands=>{modelCommands=commands||[];},()=>{}).finally(()=>{modelsReady=true;});
                seed=null;scene.requestRender();await pause(0);
                while(!seed&&check())await pause(16);
                if(!seed||!check())return;
                const options=seed,gl=options.frameState.context?._gl;
                if(!gl||gl.isContextLost?.())return;
                const programs=new Set(),context=options.frameState.context,encoding=options.surfaceTile.renderedMesh.encoding;
                // Match Cesium's render pass, including the derived program
                // used for log depth and HDR. Compile these first so a slow
                // terrain variant cannot consume the whole preparation budget.
                while(!modelsReady&&check())await pause(16);
                if(!check())return;
                const seenPrograms=new Set();
                for(const command of modelCommands){
                    if(!command?.shaderProgram)continue;
                    modelCommandsSeen++;
                    // In pinned Cesium 1.145 both derived shader functions
                    // key exclusively on the base ShaderProgram. Do not clone
                    // hundreds of identical draw commands or yield for each.
                    if(C.VERSION==='1.145.0'&&seenPrograms.has(command.shaderProgram))continue;
                    seenPrograms.add(command.shaderProgram);uniqueModelPrograms++;
                    const logDepth=scene.logarithmicDepthBuffer
                        ?C.DerivedCommand.createLogDepthCommand(command,context).command:command;
                    const draw=scene.highDynamicRange&&C.DerivedCommand.createHdrCommand
                        ?C.DerivedCommand.createHdrCommand(logDepth,context).command:logDepth;
                    programs.add(draw.shaderProgram);
                    await pause(0);if(!check())return;
                }
                if(!check())return;
                environmentPrograms(programs);
                const key=shaderKey(options),terrainPrograms=new Set();
                if(cachedTerrain?.context===context&&cachedTerrain.material===set.material&&cachedTerrain.vertex===set.baseVertexShaderSource&&cachedTerrain.fragment===set.baseFragmentShaderSource&&cachedTerrain.key===key&&cachedTerrain.programs.every(shader=>shader?._program&&!shader.isDestroyed?.())){
                    for(const shader of cachedTerrain.programs)programs.add(shader);
                    reusedTerrain++;
                }else for(const quantization of [C.TerrainQuantization.NONE,C.TerrainQuantization.BITS12])
                    for(const enableFog of [false,true])for(const showUndergroundColor of [false,true])
                        for(let textures=0;textures<=4;textures++){
                            if(!check())return;
                            const variant=Object.assign(Object.create(encoding),{quantization});
                            const surfaceTile={...options.surfaceTile,renderedMesh:{encoding:variant},surfaceShader:undefined};
                            const base=original.call(set,{...options,surfaceTile,enableFog,showUndergroundColor,numberOfDayTextures:textures});
                            const command=new C.DrawCommand({shaderProgram:base});
                            const shader=scene.logarithmicDepthBuffer
                                ?C.DerivedCommand.createLogDepthCommand(command,context).command.shaderProgram:base;
                            programs.add(shader);terrainPrograms.add(shader);
                            if(textures===4)await pause(0);
                        }
                const extension=gl.getExtension('KHR_parallel_shader_compile');
                const queue=[...programs];total=queue.length;onProgress({completed,total});
                async function compile(shader){
                    if(shader._program){completed++;onProgress({completed,total});return;}
                    if(typeof shader._bind!=='function'||typeof shader._vertexShaderText!=='string'||
                        typeof shader._fragmentShaderText!=='string')return;
                    let program=null,vs=null,fs=null;
                    try{
                        if(extension){
                            // Start driver compilation without asking LINK_STATUS
                            // (which waits synchronously). Poll the non-blocking
                            // completion flag while flight controls are pending.
                            vs=gl.createShader(gl.VERTEX_SHADER);fs=gl.createShader(gl.FRAGMENT_SHADER);program=gl.createProgram();
                            if(!vs||!fs||!program)return;
                            gl.shaderSource(vs,shader._vertexShaderText);gl.compileShader(vs);
                            gl.shaderSource(fs,shader._fragmentShaderText);gl.compileShader(fs);
                            gl.attachShader(program,vs);gl.attachShader(program,fs);
                            for(const [name,index] of Object.entries(shader._attributeLocations||{}))gl.bindAttribLocation(program,index,name);
                            gl.linkProgram(program);gl.flush();
                            while(!gl.getProgramParameter(program,extension.COMPLETION_STATUS_KHR)){
                                if(!check())return;await pause(10);
                            }
                            if(!check()||!gl.getProgramParameter(program,gl.LINK_STATUS))return;
                        }
                        if(!check())return;
                        // Initialize Cesium's own cached program and uniform
                        // bookkeeping using the warmed driver cache. Restore
                        // GL binding so an idle render never uses this program.
                        const bound=gl.getParameter(gl.CURRENT_PROGRAM);
                        try{shader._bind();completed++;onProgress({completed,total});}finally{gl.useProgram(bound);}
                    }finally{
                        if(program)gl.deleteProgram(program);if(vs)gl.deleteShader(vs);if(fs)gl.deleteShader(fs);
                    }
                }
                async function worker(){
                    while(queue.length&&check()){
                        const shader=queue.shift();await compile(shader);await pause(0);
                    }
                }
                await Promise.allSettled([worker(),worker()]);
                signal?.throwIfAborted();
                if(check()&&terrainPrograms.size&&[...terrainPrograms].every(shader=>shader?._program&&!shader.isDestroyed?.()))
                    cachedTerrain={key,context,material:set.material,vertex:set.baseVertexShaderSource,fragment:set.baseFragmentShaderSource,programs:[...terrainPrograms]};
                if(check()){
                    const sunTexture=scene._environmentState?.sunComputeCommand;
                    if(sunTexture&&sunTexture.owner?._commands?.computeCommand===sunTexture&&scene._computeEngine?.execute){
                        // Cesium's compute pass targets the Sun's own texture.
                        // Prepare it before flight instead of on the first loop.
                        scene._computeEngine.execute(sunTexture);
                    }
                }
            }catch(error){
                if(signal?.aborted)throw error;
                // Unsupported private runtime details must not prevent flight.
                // Ordinary Cesium compilation remains available as fallback.
            }finally{
                signal?.removeEventListener('abort',abortModels);abortModels();
                preparing=false;elapsed=now()-start;
            }
        }
        return {prepare,status:()=>({supported:true,preparing,completed,total,elapsed,reusedTerrain,modelCommandsSeen,uniqueModelPrograms})};
    }
    const terrainPickerOwners=new WeakMap();
    let sweepLimit=Infinity;
    function createTerrainMeshPicker(C,{maxBytes=16*1024*1024,maxMeshes=64}={}){
        const prototype=C.TerrainMesh?.prototype;
        if(!prototype||typeof prototype.pick!=='function'||!C.IntersectionTests?.rayTriangleParametric||
            !C.IntersectionTests?.rayAxisAlignedBoundingBox)return {start(){},stop(){},status:()=>({supported:false})};
        let owner=terrainPickerOwners.get(prototype);
        if(!owner){
            const original=prototype.pick,caches=new Map(),a=new C.Cartesian3(),b=new C.Cartesian3(),c=new C.Cartesian3();
            const box={minimum:new C.Cartesian3(),maximum:new C.Cartesian3()},interval=new C.Interval(),stack=new Uint32Array(32);
            let users=0,bytes=0,clock=0,builds=0,evictions=0,triangleTests=0;
            function forget(mesh){const cached=caches.get(mesh);if(cached){bytes-=cached.bytes;caches.delete(mesh);}}
            function cacheFor(mesh){
                const vertices=mesh.vertices,indices=mesh.indices,encoding=mesh.encoding,stride=mesh.stride;
                if(!ArrayBuffer.isView(vertices)||!ArrayBuffer.isView(indices)||!Number.isInteger(stride)||stride<3||
                    vertices.length%stride||indices.length%3||typeof encoding?.getExaggeratedPosition!=='function')return null;
                const count=vertices.length/stride,groups=Math.ceil(indices.length/192);
                let leafBase=1;while(leafBase<groups)leafBase*=2;
                const required=count*24+leafBase*96;
                if(count>65536||!count||required>maxBytes)return null;
                let cached=caches.get(mesh);
                if(cached&&(cached.vertices!==vertices||cached.indices!==indices||cached.encoding!==encoding||
                    cached.exaggeration!==encoding.exaggeration||cached.relativeHeight!==encoding.exaggerationRelativeHeight)){
                    forget(mesh);cached=null;
                }
                if(cached){cached.used=++clock;return cached;}
                while(caches.size&&(bytes+required>maxBytes||caches.size>=maxMeshes)){
                    let oldest=null,age=Infinity;
                    for(const [key,value] of caches)if(value.used<age){oldest=key;age=value.used;}
                    forget(oldest);evictions++;
                }
                const positions=new Float64Array(count*3),bounds=new Float64Array(leafBase*12);
                for(let i=0;i<count;i++){
                    encoding.getExaggeratedPosition(vertices,i,a);
                    if(!Number.isFinite(a.x)||!Number.isFinite(a.y)||!Number.isFinite(a.z))return null;
                    positions[i*3]=a.x;positions[i*3+1]=a.y;positions[i*3+2]=a.z;
                }
                // Neighboring triangles in Cesium's terrain index buffer form
                // small spatial batches. Decode each shared vertex once and
                // bound 64 triangles per batch, including all skirt triangles.
                // This avoids the default picker's first-use full-mesh decode
                // and large temporary per-triangle arrays on the render thread.
                for(let group=0;group<groups;group++){
                    let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
                    const end=Math.min(indices.length,(group+1)*192);
                    for(let j=group*192;j<end;j++){
                        const k=indices[j]*3;if(k<0||k>=positions.length)return null;
                        const x=positions[k],y=positions[k+1],z=positions[k+2];
                        minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
                        maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
                    }
                    const k=(leafBase+group)*6;
                    bounds[k]=minX-.001;bounds[k+1]=minY-.001;bounds[k+2]=minZ-.001;
                    bounds[k+3]=maxX+.001;bounds[k+4]=maxY+.001;bounds[k+5]=maxZ+.001;
                }
                // A small binary hierarchy also bounds empty space between
                // batches; warm height queries need not scan every batch box.
                for(let group=groups;group<leafBase;group++){
                    const k=(leafBase+group)*6;
                    bounds[k]=bounds[k+1]=bounds[k+2]=Infinity;
                    bounds[k+3]=bounds[k+4]=bounds[k+5]=-Infinity;
                }
                for(let node=leafBase-1;node>0;node--){
                    const k=node*6,a=node*12,b=a+6;
                    for(let axis=0;axis<3;axis++){
                        bounds[k+axis]=Math.min(bounds[a+axis],bounds[b+axis]);
                        bounds[k+axis+3]=Math.max(bounds[a+axis+3],bounds[b+axis+3]);
                    }
                }
                cached={vertices,indices,encoding,positions,bounds,leafBase,bytes:required,used:++clock,
                    exaggeration:encoding.exaggeration,relativeHeight:encoding.exaggerationRelativeHeight};
                caches.set(mesh,cached);bytes+=required;builds++;return cached;
            }
            function pick(ray,cullBackFaces,mode,projection){
                if(mode!==C.SceneMode?.SCENE3D)return original.call(this,ray,cullBackFaces,mode,projection);
                const cache=cacheFor(this);
                if(!cache)return original.call(this,ray,cullBackFaces,mode,projection);
                const {positions,indices,bounds,leafBase}=cache;
                let best=sweepLimit,found=false,depth=1;stack[0]=1;
                while(depth){
                    const node=stack[--depth],k=node*6;
                    if(bounds[k]>bounds[k+3])continue;
                    box.minimum.x=bounds[k];box.minimum.y=bounds[k+1];box.minimum.z=bounds[k+2];
                    box.maximum.x=bounds[k+3];box.maximum.y=bounds[k+4];box.maximum.z=bounds[k+5];
                    const range=C.IntersectionTests.rayAxisAlignedBoundingBox(ray,box,interval);
                    if(!range||range.stop<0||range.start>best)continue;
                    if(node<leafBase){stack[depth++]=node*2;stack[depth++]=node*2+1;continue;}
                    const group=node-leafBase;
                    const end=Math.min(indices.length,(group+1)*192);
                    for(let j=group*192;j<end;j+=3){
                        const x=indices[j]*3,y=indices[j+1]*3,z=indices[j+2]*3;
                        a.x=positions[x];a.y=positions[x+1];a.z=positions[x+2];
                        b.x=positions[y];b.y=positions[y+1];b.z=positions[y+2];
                        c.x=positions[z];c.y=positions[z+1];c.z=positions[z+2];
                        const hit=C.IntersectionTests.rayTriangleParametric(ray,a,b,c,cullBackFaces);
                        triangleTests++;
                        if(hit!==undefined&&hit>=0&&hit<=best){best=hit;found=true;}
                    }
                }
                return found?C.Ray.getPoint(ray,best):undefined;
            }
            const updateExaggeration=prototype.updateExaggeration,updateSceneMode=prototype.updateSceneMode;
            function exaggeration(...args){forget(this);return updateExaggeration.apply(this,args);}
            function sceneMode(...args){forget(this);return updateSceneMode.apply(this,args);}
            owner={
                start(){
                    if(users++===0){
                        prototype.pick=pick;
                        if(updateExaggeration)prototype.updateExaggeration=exaggeration;
                        if(updateSceneMode)prototype.updateSceneMode=sceneMode;
                    }
                },
                stop(){
                    if(users&&--users===0){
                        if(prototype.pick===pick)prototype.pick=original;
                        if(prototype.updateExaggeration===exaggeration)prototype.updateExaggeration=updateExaggeration;
                        if(prototype.updateSceneMode===sceneMode)prototype.updateSceneMode=updateSceneMode;
                        caches.clear();bytes=0;
                    }
                },
                status:()=>({supported:true,active:users>0,bytes,meshes:caches.size,builds,evictions,triangleTests})
            };
            terrainPickerOwners.set(prototype,owner);
        }
        let active=false;
        return {start(){if(!active){active=true;owner.start();}},stop(){if(active){active=false;owner.stop();}},status:owner.status};
    }
    function publicTerrainSegmentIntersects(C,viewer,ray,limit,result){
        const intersection=viewer.scene.globe.pick(ray,viewer.scene,result);
        return !!intersection&&C.Cartesian3.distance(ray.origin,intersection)<=limit;
    }
    function terrainSegmentIntersects(C,viewer,ray,from,length,result){
        const scene=viewer.scene,globe=scene.globe,limit=length+.001;
        // Globe.pick traces to the horizon and can initialize expensive mesh
        // pickers in many distant tiles. A collision sweep only needs the few
        // rendered tiles its SHORT segment can actually reach. Keep the normal
        // Cesium triangle test, including skirts and back-face culling.
        // The private tile list is guarded for our pinned runtime; unsupported
        // scene modes/runtimes retain the original public pick path.
        const tiles=globe._surface?._tilesToRender;
        if(!C.SceneMode||scene.mode!==C.SceneMode.SCENE3D||!Array.isArray(tiles)||
            !Number.isFinite(from.latitude)||!Number.isFinite(from.longitude)||
            Math.abs(from.latitude)>85||from.height< -1e6||length>1000)
            return publicTerrainSegmentIntersects(C,viewer,ray,limit,result);
        const latitude=from.latitude*DEG,longitude=from.longitude*DEG;
        // A spherical cap around the origin bounds the geodetic footprint of
        // the entire ECEF segment. The conservative 5000-km radius is smaller
        // than Earth's radius even below the supported terrain elevations;
        // padding also covers coordinate quantization at tile boundaries.
        const latitudePad=(limit+.25)/5000000+1e-10;
        const longitudePad=Math.min(Math.PI,latitudePad/Math.cos(Math.abs(latitude)+latitudePad));
        for(const tile of tiles){
            const r=tile.rectangle;
            if(!r||!Number.isFinite(r.west)||!Number.isFinite(r.east)||
                !Number.isFinite(r.south)||!Number.isFinite(r.north))
                return publicTerrainSegmentIntersects(C,viewer,ray,limit,result);
            if(latitude<r.south-latitudePad||latitude>r.north+latitudePad)continue;
            const insideLongitude=r.west<=r.east
                ?longitude>=r.west&&longitude<=r.east
                :longitude>=r.west||longitude<=r.east;
            if(!insideLongitude&&longitudePad<Math.PI){
                let west=Math.abs(longitude-r.west),east=Math.abs(longitude-r.east);
                if(west>Math.PI)west=2*Math.PI-west;
                if(east>Math.PI)east=2*Math.PI-east;
                if(Math.min(west,east)>longitudePad)continue;
            }
            if(!tile.data)continue;
            if(typeof tile.data.pick!=='function')
                return publicTerrainSegmentIntersects(C,viewer,ray,limit,result);
            const previousLimit=sweepLimit;let intersection;
            try{sweepLimit=limit;intersection=tile.data.pick(ray,scene.mode,scene.mapProjection,true,result);}
            finally{sweepLimit=previousLimit;}
            if(intersection&&C.Cartesian3.distance(ray.origin,intersection)<=limit)return true;
        }
        return false;
    }
    function createStreamingBudget(globe,{now=()=>performance.now(),regionalTerrain=()=>false,fog,onSprint=()=>{},mobileSprint=false,desktopHeadroom=false}={}){
        let flightStreaming='standard',terrainHorizon='standard',savedFog=null,siblings,descendants;
        let fast=false,fastUntil=0,sprintActive=false,horizontalSpeed=0,turnRate=0,lastFastAt=-Infinity,turnHoldUntil=0,turnCarryFrames=0;
        let fastFrames=0,pacedFrames=0,sprintFrames=0,minSlice=null;
        let reserveEligible=false,reserveBase=null,reserveMs=0,reserveGrowths=0;
        function retainReturnTerrain(point,elapsed){
            if(!reserveEligible||reserveGrowths>=2||regionalTerrain())return;
            // Count actual high-speed backlog time, never an idle gap. Two
            // bounded steps retain return terrain without forcing requests.
            if(point.paused||!Number.isFinite(point.agl)||point.agl<100||
                !Number.isFinite(point.verticalSpeed)||point.verticalSpeed< -5){
                reserveMs=0;return;
            }
            if(horizontalSpeed<30||globe.tilesLoaded!==false||elapsed<=0||elapsed>250)return;
            reserveMs+=elapsed;
            if(reserveMs<2000||!Number.isFinite(globe.tileCacheSize)||globe.tileCacheSize>=768)return;
            reserveBase??=globe.tileCacheSize;
            globe.tileCacheSize=Math.min(768,globe.tileCacheSize+128);
            reserveMs=0;reserveGrowths++;
        }
        function sprint(value){
            if(value===sprintActive)return;
            sprintActive=value;
            if(typeof siblings==='boolean')globe.preloadSiblings=value?false:siblings;
            if(Number.isFinite(descendants))globe.loadingDescendantLimit=value?Math.min(mobileSprint?8:4,descendants):descendants;
            onSprint(value);
        }
        function horizon(mode){
            if(savedFog){Object.assign(fog,savedFog);savedFog=null;}
            terrainHorizon=mode;
            if(mode==='standard'||!fog)return;
            // Pinned Cesium multiplies density by heightScalar, altitude falloff
            // and a view-direction term. Use a constant horizontal density for
            // lowlands and mountains. Vertical views keep their normal reach.
            const values={enabled:true,renderable:true,heightScalar:1,heightFalloff:0,
                density:mode==='near' ? .00075 : .00028,screenSpaceErrorFactor:mode==='near'?12:6,
                visualDensityScalar:.45};
            if(!Object.keys(values).every(key=>key in fog))return;
            savedFog=Object.fromEntries(Object.keys(values).map(key=>[key,fog[key]]));
            Object.assign(fog,values);
        }
        let active=false,lastTime=null,heading=0,pitch=0,roll=0,slowFrames=0;
        let holdUntil=0,nextRefinement=0,target=2,changes=0;
        let surface,normalLoadSlice,loadHoldUntil=0,backlogHoldUntil=0,regionalSlices=0,backlogSlices=0;
        const angle=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
        function reset(){lastTime=null;slowFrames=0;holdUntil=nextRefinement=loadHoldUntil=backlogHoldUntil=0;target=2;}
        function apply(value){
            target=value;
            if(globe.maximumScreenSpaceError!==value){globe.maximumScreenSpaceError=value;changes++;}
        }
        return {
            start(mode='standard',view='standard',profile='balanced'){
                if(!['standard','paced','sprint'].includes(mode)||!['standard','reduced','near'].includes(view))
                    throw Error('Invalid terrain streaming parameters');
                if(active)this.stop();
                flightStreaming=mode;horizon(view);
                reserveEligible=desktopHeadroom&&!mobileSprint&&['balanced','quality'].includes(profile)&&!regionalTerrain();
                reserveBase=null;reserveMs=reserveGrowths=0;
                fastFrames=pacedFrames=sprintFrames=turnCarryFrames=0;minSlice=null;lastFastAt=-Infinity;turnHoldUntil=0;
                siblings=globe.preloadSiblings;descendants=globe.loadingDescendantLimit;
                surface=globe._surface;
                normalLoadSlice=surface?._loadQueueTimeSlice;
                active=true;regionalSlices=backlogSlices=0;reset();
            },
            stop(){
                if(active&&Number.isFinite(normalLoadSlice))surface._loadQueueTimeSlice=normalLoadSlice;
                if(reserveBase!==null)globe.tileCacheSize=reserveBase;
                reserveBase=null;reserveEligible=false;reserveMs=reserveGrowths=0;
                sprint(false);horizon('standard');flightStreaming='standard';
                fast=false;fastUntil=horizontalSpeed=turnRate=turnHoldUntil=0;lastFastAt=-Infinity;
                active=false;reset();
            },
            update(point){
                if(!active)return;
                const time=now();
                if(!Number.isFinite(time))return;
                const elapsed=lastTime===null?0:Math.max(0,time-lastTime);
                const h=Number.isFinite(point.heading)?point.heading:0,
                    p=Number.isFinite(point.pitch)?point.pitch:0,
                    r=Number.isFinite(point.roll)?point.roll:0;
                turnRate=elapsed>0&&elapsed<250?
                    Math.max(angle(h,heading),angle(p,pitch),angle(r,roll))*1000/elapsed:0;
                horizontalSpeed=Number.isFinite(point.horizontalSpeed)?Math.max(0,point.horizontalSpeed):0;
                // Trigger before the first tile backlog. Keep the policy stable
                // through a bank, then release on a sustained slowdown.
                const safeCarry=!point.paused&&flightStreaming==='sprint'&&
                    Number.isFinite(point.agl)&&point.agl>=100&&Number.isFinite(point.verticalSpeed)&&point.verticalSpeed>=-5;
                if(horizontalSpeed>=30&&!point.paused){fastUntil=time+1200;lastFastAt=time;}
                // A reversal crosses low horizontal speed while the camera
                // still exposes a new tile population. Avoid toggling native
                // request/LOD and terrain budgets twice during that turn.
                // Bounded from the last real high-speed pose; a slow hover,
                // descending flight or pause cannot keep this policy alive.
                if(point.paused){lastFastAt=-Infinity;fastUntil=0;}
                if(!safeCarry)turnHoldUntil=0;
                else if(turnRate>=.20&&time-lastFastAt<=3500)
                    turnHoldUntil=Math.max(turnHoldUntil,Math.min(lastFastAt+3500,time+1800));
                const carry=safeCarry&&time<turnHoldUntil;
                if(carry&&horizontalSpeed<22)turnCarryFrames++;
                fast=!point.paused&&(horizontalSpeed>=30||(fast&&(horizontalSpeed>=22||time<fastUntil))||carry);
                if(fast)fastFrames++;
                sprint(flightStreaming==='sprint'&&fast);
                if(sprintActive)sprintFrames++;
                retainReturnTerrain(point,elapsed);
                const paced=!point.paused&&flightStreaming!=='standard';
                if(paced)pacedFrames++;
                const turning=turnRate>1.2;
                // Even a smooth 90° turn over six seconds exposes new tiles.
                // Pace that work without lowering the selected terrain detail.
                const panning=turnRate>=.20&&globe.tilesLoaded===false;
                heading=h;pitch=p;roll=r;lastTime=time;
                slowFrames=elapsed>28?Math.min(3,slowFrames+(elapsed>50?2:1)):Math.max(0,slowFrames-1);
                const nearGround=Number.isFinite(point.agl)&&point.agl>=0&&point.agl<100;
                // The previous frame may still report all tiles loaded when
                // a pull-up exposes a completely new part of the terrain.
                // Limit Cesium's next loading slice before the new traversal.
                if(!point.paused&&(turning||panning||(nearGround&&Math.abs(point.verticalSpeed)>=10))){
                    loadHoldUntil=time+400;
                }
                if(Number.isFinite(normalLoadSlice)){
                    // Regional DGM5 can keep a deep queue even in straight
                    // flight. Limit work per traversal while it drains, also
                    // during the initial burst before a slow frame is observed.
                    const regionalLoad=!point.paused&&regionalTerrain()&&globe.tilesLoaded===false;
                    // Straight high-speed flight can stall with pending tiles even
                    // without turn pressure. Limit the next slices only while the
                    // backlog is real; never change SSE, resolution or collision.
                    // At sprint speed and known high clearance, start pacing
                    // at the first observed backlog instead of waiting for a
                    // freeze. Low/unknown clearance and descents keep the
                    // reactive policy so nearby terrain can arrive promptly.
                    const earlyPace=!point.paused&&horizontalSpeed>=45&&Number.isFinite(point.agl)&&point.agl>=100&&
                        Number.isFinite(point.verticalSpeed)&&point.verticalSpeed>=-5&&globe.tilesLoaded===false;
                    if(point.paused||!fast||globe.tilesLoaded!==false)backlogHoldUntil=0;
                    else if(flightStreaming==='standard'&&slowFrames>=2)backlogHoldUntil=time+350;
                    const backlogLoad=flightStreaming==='standard'&&(earlyPace||time<backlogHoldUntil);
                    const loadSlice=paced?Math.min(normalLoadSlice,
                        sprintActive ? (mobileSprint?1.25:.75) : fast||time<loadHoldUntil ? 1 : 1.5):regionalLoad?Math.min(1.5,normalLoadSlice):
                        !point.paused&&(backlogLoad||time<loadHoldUntil)?Math.min(2,normalLoadSlice):normalLoadSlice;
                    if(backlogLoad)backlogSlices++;
                    if(regionalLoad)regionalSlices++;
                    if(minSlice===null||loadSlice<minSlice)minSlice=loadSlice;
                    if(surface._loadQueueTimeSlice!==loadSlice)surface._loadQueueTimeSlice=loadSlice;
                }
                // Refinement/textures arrive in bursts near the surface and
                // after fast view changes. Ease their demand briefly instead
                // of repeatedly loading fine tiles that leave the view at once.
                // Resident meshes, collision sweeps and pixel resolution stay
                // intact. Normal, settled flight keeps the selected detail.
                const pressure=!point.paused&&globe.tilesLoaded===false&&
                    (turning||(nearGround&&slowFrames>=2));
                // Sprint also avoids refining tiles that will leave the view
                // within a few frames. Protect low or unknown clearance.
                if(!mobileSprint&&sprintActive&&Number.isFinite(point.agl)&&point.agl>=100&&point.verticalSpeed>=-5){
                    holdUntil=time+450;nextRefinement=holdUntil;
                    if(target!==5)apply(5);
                }else if(target>4&&(!Number.isFinite(point.agl)||point.agl<100||point.verticalSpeed< -5)){
                    apply(pressure?4:2);
                }else if(pressure){
                    holdUntil=time+800;nextRefinement=holdUntil;
                    if(target!==4)apply(4);
                }else if(target>2&&time>=holdUntil&&time>=nextRefinement){
                    apply(Math.max(2,target-.5));
                    nextRefinement=time+300;
                }
            },
            status:()=>({active,flightStreaming,terrainHorizon,horizonApplied:!!savedFog,
                fast,sprintActive,sprintStrategy:flightStreaming==='sprint'?(mobileSprint?'stable-mobile':'distant-desktop'):'standard',horizontalSpeed,turnRate,fastFrames,pacedFrames,sprintFrames,turnCarryFrames,minLoadSliceMs:minSlice,
                terrainScreenSpaceError:target,adjustments:changes,
                terrainLoadSliceMs:surface?._loadQueueTimeSlice,regionalSlices,backlogSlices,terrainReserveGrowths:reserveGrowths,terrainReserveEligible:reserveEligible,tileCacheSize:globe.tileCacheSize})
        };
    }
    // Cesium 1.145's scene JobScheduler otherwise allows 50 ms of
    // buffer/texture/program creation per update. Keep its native starvation
    // and job ownership semantics, but use a smaller flight-scoped budget.
    // Individual synchronous WebGL operations may still exceed this budget.
    function createFlightGpuBudget(C,scene,{now=()=>performance.now()}={}){
        const limits={standard:[7,3,2],paced:[5,2,1],sprint:[3,2,1]};
        const types=C.JobType,valid=C.VERSION==='1.145.0'&&typeof C.JobScheduler==='function'&&
            [types?.BUFFER,types?.TEXTURE,types?.PROGRAM].every(Number.isInteger)&&
            new Set([types.BUFFER,types.TEXTURE,types.PROGRAM]).size===3;
        let original=null,owned=null,mode=null,configured=null,baseBudget=null,appliedBudget=null;
        let admitted=0,deferred=0,totalMs=0,maxMs=0;
        function restore(){
            if(!owned)return;
            if(scene._jobScheduler===owned)scene._jobScheduler=original;
            if(scene.frameState?.jobScheduler===owned)scene.frameState.jobScheduler=original;
            original=owned=null;mode=null;
        }
        function install(next){
            if(owned&&mode===next&&scene._jobScheduler===owned&&scene.frameState?.jobScheduler===owned)return;
            restore();
            const scheduler=scene._jobScheduler,state=scene.frameState;
            if(!valid||!(scheduler instanceof C.JobScheduler)||state?.jobScheduler!==scheduler||!limits[next])return;
            const [b,t,p]=limits[next],budgets=[];
            budgets[types.BUFFER]=b;budgets[types.TEXTURE]=t;budgets[types.PROGRAM]=p;
            const replacement=new C.JobScheduler(budgets),execute=replacement.execute;
            replacement.execute=function(...args){
                const start=now();
                try{const accepted=execute.apply(this,args);if(accepted)admitted++;else deferred++;return accepted;}
                finally{const ms=Math.max(0,now()-start);totalMs+=ms;maxMs=Math.max(maxMs,ms);}
            };
            original=scheduler;baseBudget=scheduler.totalBudget;owned=replacement;mode=next;appliedBudget=replacement.totalBudget;
            scene._jobScheduler=state.jobScheduler=replacement;
        }
        return {
            start(next){configured=next;admitted=deferred=totalMs=maxMs=0;appliedBudget=mode===next?owned?.totalBudget??null:null;install(next);},
            update(point){if(!configured)return;if(point.paused||point.pending)restore();else install(configured);},
            stop(){configured=null;restore();},
            status:()=>({supported:!!valid,active:!!owned&&scene._jobScheduler===owned&&scene.frameState?.jobScheduler===owned,
                mode,configuredMode:configured,baseBudgetMs:baseBudget,budgetMs:owned?.totalBudget??null,appliedBudgetMs:appliedBudget,admitted,deferred,totalMs,maxMs})
        };
    }
    function create(C,viewer,{onProfile=()=>{},terrainPassage=()=>false,terrainIntervals=()=>[[0,1]],now,desktopQualityMsaa=false,regionalTerrain=()=>false,regionalDesktop=false,onSprint,mobileSprint=false}={}){
        // Each result stays private to this adapter. Cesium copies camera
        // poses; no retained scene geometry refers to these scratch objects.
        const destination=new C.Cartesian3(),transform=new C.Matrix4(),direction=new C.Cartesian3(),up=new C.Cartesian3();
        const local=new C.Cartesian3(),a=new C.Cartesian3(),b=new C.Cartesian3(),rayDirection=new C.Cartesian3(),hit=new C.Cartesian3();
        const ray=new C.Ray(),location=new C.Cartographic();
        const euler={heading:0,pitch:0,roll:0},body={direction,up},view={destination,orientation:euler};
        const ellipsoid=viewer.scene.globe.ellipsoid;
        const streaming=createStreamingBudget(viewer.scene.globe,{now,regionalTerrain,onSprint,mobileSprint,desktopHeadroom:regionalDesktop,fog:viewer.scene.fog});
        const gpuBudget=createFlightGpuBudget(C,viewer.scene,{now});
        const meshPicker=createTerrainMeshPicker(C);
        const shaderWarmup=createTerrainShaderWarmup(C,viewer);
        // Exact coordinates only, scoped to a synchronous physics update.
        // No reuse across a render, provider change or asynchronous mesh publication.
        let heightFrame=false,lastLat,lastLon,lastHeight,hasHeight=false;
        let heightHits=0,heightQueries=0;
        let flightMsaa=null;
        const overrides=Object.freeze({x1:1,x2:2,x4:4});
        function requestedMsaa(profile,mode){
            if(!Object.hasOwn(profiles,profile))throw Error('Unknown flight graphics profile');
            if(mode==='profile')return desktopQualityMsaa&&profile==='quality'?2:profiles[profile].msaaSamples;
            if(typeof mode!=='string'||!Object.hasOwn(overrides,mode))throw Error('Invalid flight MSAA mode');
            return overrides[mode];
        }
        function setMsaa(mode,samples){
            // Cesium disables multisampling with a single sample. It clamps
            // supported requests to the context limit in the scene setter.
            viewer.scene.msaaSamples=viewer.scene.msaaSupported===false?1:samples;
            flightMsaa={msaaMode:mode,requestedMsaaSamples:samples};
        }
        function cartesian(point,result){return C.Cartesian3.fromDegrees(point.longitude,point.latitude,point.height,ellipsoid,result);}
        function world(vector,result){
            local.x=vector.east;local.y=vector.north;local.z=vector.up;
            return C.Matrix4.multiplyByPointAsVector(transform,local,result);
        }
        return {
            msaaStatus:()=>flightMsaa?{...flightMsaa}:null,
            applyMsaa(profile,mode){
                setMsaa(mode,requestedMsaa(profile,mode));viewer.scene.requestRender();
            },
            captureGraphics:()=>({resolutionScale:viewer.resolutionScale,msaaSamples:viewer.scene.msaaSamples,
                tileCacheSize:viewer.scene.globe.tileCacheSize,maximumScreenSpaceError:viewer.scene.globe.maximumScreenSpaceError}),
            restoreGraphics(saved){
                flightMsaa=null;
                streaming.stop();gpuBudget.stop();
                meshPicker.stop();
                viewer.resolutionScale=saved.resolutionScale;viewer.scene.msaaSamples=saved.msaaSamples;
                viewer.scene.globe.tileCacheSize=saved.tileCacheSize;
                viewer.scene.globe.maximumScreenSpaceError=saved.maximumScreenSpaceError;
                onProfile('balanced');
            },
            applyGraphics(profile,renderScale=null,hdFlightResolution=false,msaaMode='profile',terrainHorizon='standard',flightStreaming='standard'){
                const samples=requestedMsaa(profile,msaaMode);
                if(renderScale!==null&&(!Number.isFinite(renderScale)||renderScale<.4||renderScale>1))throw Error('Invalid render scale');
                const settings=profiles[profile];
                streaming.start(flightStreaming,terrainHorizon,profile);gpuBudget.start(flightStreaming);
                viewer.scene.globe.maximumScreenSpaceError=2;
                meshPicker.start();
                // Choose one baseline before the physics/depth locks engage.
                // Respect the current Cesium pixel ratio, including high DPI.
                let scale=renderScale??settings.resolutionScale;
                if(hdFlightResolution===true&&renderScale===null){
                    const canvas=viewer.scene.canvas;
                    const ratio=viewer.useBrowserRecommendedResolution===false?globalThis.devicePixelRatio||1:1;
                    const pixels=canvas?.clientWidth*canvas?.clientHeight*ratio*ratio;
                    if(Number.isFinite(pixels)&&pixels>0)
                        scale=Math.min(scale,Math.max(.4,Math.sqrt(1280*720/pixels)));
                }
                viewer.resolutionScale=scale;
                setMsaa(msaaMode,samples);
                // Retain more recently rendered DGM5 tiles across return turns
                // only on desktops with memory headroom. Cesium owns this RAM.
                const budget=regionalDesktop&&regionalTerrain()?768:flightTileCacheSize;
                viewer.scene.globe.tileCacheSize=Math.max(viewer.scene.globe.tileCacheSize,budget);
                onProfile(profile);
                viewer.scene.requestRender();
            },
            beginPhysicsFrame(){heightFrame=true;hasHeight=false;},
            endPhysicsFrame(){heightFrame=false;hasHeight=false;},
            async preparePhysicsTerrain(point,signal){
                if(!point||!Number.isFinite(point.latitude)||!Number.isFinite(point.longitude))return 0;
                const deadline=performance.now()+150;let count=0;
                for(const [lat,lon] of [[0,0],[.00015,0],[-.00015,0],[0,.0002],[0,-.0002]]){
                    signal?.throwIfAborted();
                    if(count&&performance.now()>=deadline)break;
                    C.Cartographic.fromDegrees(point.longitude+lon,point.latitude+lat,0,location);
                    try{viewer.scene.globe.getHeight(location);}catch(_){/* Optional preparation; normal flight validation remains authoritative. */}count++;
                    await new Promise(resolve=>setTimeout(resolve,0));
                }
                return count;
            },
            heightDiagnostics:()=>({hits:heightHits,queries:heightQueries}),
            resetHeightDiagnostics(){heightHits=heightQueries=0;},
            renderedHeight(point){
                if(heightFrame&&hasHeight&&point.latitude===lastLat&&point.longitude===lastLon){heightHits++;return lastHeight;}
                C.Cartographic.fromDegrees(point.longitude,point.latitude,0,location);
                const value=viewer.scene.globe.getHeight(location);heightQueries++;
                if(heightFrame){lastLat=point.latitude;lastLon=point.longitude;lastHeight=value;hasHeight=true;}
                return value;
            },
            applyPose(point){
                if(Number.isFinite(point.cameraFovDegrees)&&viewer.camera.frustum){
                    const frustum=viewer.camera.frustum;
                    const canvas=viewer.scene.canvas;
                    const aspect=canvas&&canvas.clientHeight>0?canvas.clientWidth/canvas.clientHeight:frustum.aspectRatio;
                    frustum.fov=perspectiveFov(point.cameraFovDegrees,aspect||1);
                }
                cartesian(point,destination);
                let orientation=euler;
                if(point.direction&&point.up){
                    C.Transforms.eastNorthUpToFixedFrame(destination,ellipsoid,transform);
                    world(point.direction,direction);world(point.up,up);orientation=body;
                }else{euler.heading=point.heading;euler.pitch=point.pitch;euler.roll=point.roll??0;}
                view.orientation=orientation;viewer.camera.setView(view);
                // Shader preparation is a pending transition, not a slow
                // flight frame. Start the streaming clock with active motion.
                if(!point.pending)streaming.update(point);gpuBudget.update(point);
            },
            setFlightPaused(value){gpuBudget.update({paused:!!value});},
            streamingStatus:()=>({...streaming.status(),gpuJobBudget:gpuBudget.status()}),
            terrainPickerStatus:meshPicker.status,
            prepareGraphics:shaderWarmup.prepare,
            shaderWarmupStatus:shaderWarmup.status,
            terrainCollision(from,to){
                // Globe.pick tests the original terrain triangles, including
                // fragments discarded by a portal material. Only a bounded
                // modeled passage may exempt those invisible fragments.
                if(terrainPassage(from,to)===true)return false;
                const interpolate=t=>({longitude:from.longitude+(((to.longitude-from.longitude+540)%360)-180)*t,latitude:from.latitude+(to.latitude-from.latitude)*t,height:from.height+(to.height-from.height)*t});
                for(const [start,end] of terrainIntervals(from,to)){
                    const first=start===0?from:interpolate(start),last=end===1?to:interpolate(end);cartesian(first,a);cartesian(last,b);
                    const length=C.Cartesian3.distance(a,b);if(length<.001)continue;
                    C.Cartesian3.subtract(b,a,rayDirection);C.Cartesian3.normalize(rayDirection,rayDirection);
                    C.Cartesian3.clone(a,ray.origin);C.Cartesian3.clone(rayDirection,ray.direction);
                    if(terrainSegmentIntersects(C,viewer,ray,first,length,hit))return true;
                }return false;
            }
        };
    }
    return {profiles,create,perspectiveFov,createStreamingBudget,createFlightGpuBudget,terrainSegmentIntersects,createTerrainMeshPicker,createTerrainShaderWarmup};
});
