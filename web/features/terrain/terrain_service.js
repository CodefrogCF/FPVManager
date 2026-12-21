(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FPVTerrain = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";
    const Vertical = typeof module === "object" && module.exports ? require("../../core/vertical_reference.js") : globalThis.FPVVerticalReference;

    // Timed-out third-party I/O may finish later, but cannot change the viewer.
    async function bounded(work, timeoutMs, signals) {
        let timer;
        const cleanups = [];
        try {
            return await Promise.race([
                Promise.resolve().then(() => {
                    for (const signal of signals) signal.throwIfAborted();
                    return work();
                }),
                new Promise((_, reject) => {
                    timer = setTimeout(() => {
                        const error = new Error("Terrain request timed out");
                        error.name = "TerrainTimeoutError";
                        reject(error);
                    }, timeoutMs);
                    for (const signal of signals) {
                        const abort = () => reject(new Error("Terrain operation cancelled"));
                        if (signal.aborted) abort();
                        else {
                            signal.addEventListener("abort", abort, { once: true });
                            cleanups.push(() => signal.removeEventListener("abort", abort));
                        }
                    }
                })
            ]);
        } finally {
            clearTimeout(timer);
            for (const cleanup of cleanups) cleanup();
        }
    }

    async function probeRootTiles(provider, signal, tiles) {
        const scheme = provider.tilingScheme;
        tiles ??= Array.from({ length: scheme.getNumberOfYTilesAtLevel(0) }, (_, y) =>
            Array.from({ length: scheme.getNumberOfXTilesAtLevel(0) }, (_, x) => [x, y, 0])).flat();
        await Promise.all(tiles.map(async coordinates => {
            let request;
            while (request === undefined) {
                signal.throwIfAborted();
                request = provider.requestTileGeometry(...coordinates);
                if (request === undefined) await new Promise(resolve => setTimeout(resolve, 50));
            }
            const tile = await request;
            signal.throwIfAborted();
            if (!tile) throw new Error("Terrain probe returned no tile");
        }));
    }

    function createTerrainManager({ createProvider, createFallback, applyProvider,
        onStatus, onWarning = () => {}, offlineReason = () => null, probe = async () => {},
        initializationTimeoutMs = 8000, sampleTimeoutMs = 12000, tileTimeoutMs = 12000,
        startupRetryDelaysMs = [750, 2000], warningRetentionMs = 30000 }) {
        let requestDiagnostics = null;
        // A bounded opt-in history of tile identities, never geometry. It
        // belongs to one provider and recording, and only counts admissions.
        const recentRenderKeys = new Set();
        function setDiagnosticsEnabled(enabled) {
            if (enabled) requestDiagnostics ??= {render: {count:0,failed:0,active:0,totalMs:0,maxMs:0,rootCacheHits:0,deferred:0,repeatedAdmissions:0},sample:{count:0,failed:0,active:0,totalMs:0,maxMs:0,rootCacheHits:0,deferred:0}};
            else { requestDiagnostics = null; recentRenderKeys.clear(); }
        }
        function requestStats() {
            if (!requestDiagnostics) return null;
            return Object.fromEntries(Object.entries(requestDiagnostics).map(([key,d])=>[key,{...d,meanMs:d.count?d.totalMs/d.count:null}]));
        }
        let provider = createFallback();
        let state = "loading", reason = null, disposed = false;
        let generation = new AbortController(), removeErrorListener = null, pending = null;
        let startupEpoch = 0, startupTimer = null;
        // Renderer errors are local to the tiles requested at that moment.
        // A camera move may abandon a failed tile forever; do not retain an
        // eternal global outage or an exhausted retry counter for that tile.
        const failures = new Map();
        let warning = false, warningTimer = null;
        // Only expose bounded, non-sensitive diagnostic fields. No request URLs
        // or provider-supplied messages (which could contain credentials).
        function warningDetails() {
            return Array.from(failures, ([tile, value]) => ({tile, category: value.category ?? 'providerError', attempts: value.count + 1, warned: value.warned}))
                .filter(value => value.warned).slice(-16).map(({warned, ...value}) => value);
        }
        function updateWarning() {
            clearTimeout(warningTimer);
            warningTimer = null;
            const now = Date.now();
            for (const [key, value] of failures) if (value.until <= now) failures.delete(key);
            const next = Array.from(failures.values()).some(value => value.warned);
            if (warning !== next) { warning = next; if (!disposed) onWarning(next, warningDetails()); }
            if (failures.size && !disposed) {
                const until = Math.min(...Array.from(failures.values(), value => value.until));
                warningTimer = setTimeout(updateWarning, Math.max(1, until - now));
            }
        }
        function failure(key) {
            const previous = failures.get(key);
            // Refresh in insertion order and keep the bounded recent history.
            failures.delete(key);
            if (failures.size >= 128) failures.delete(failures.keys().next().value);
            const value = previous && previous.until > Date.now() ? previous : { count: 0, warned: false };
            value.until = Date.now() + warningRetentionMs;
            failures.set(key, value);
            return value;
        }
        function recovered(key) {
            if (failures.delete(key)) updateWarning();
        }
        // Cesium 1.145 RequestState.CANCELLED is 4; cancellation may be
        // represented by state even after the scheduler clears its flag.
        const cancelled = request => request?.cancelled === true || request?.state === 4;

        const status = () => ({ state, reason });
        function publish(nextState, nextReason = null) {
            if (state === nextState && reason === nextReason) return;
            state = nextState;
            reason = nextReason;
            onStatus(status());
        }
        function invalidate() {
            generation.abort();
            generation = new AbortController();
            removeErrorListener?.();
            removeErrorListener = null;
            pending = null;
            failures.clear(); clearTimeout(warningTimer); warningTimer = null;
            if (warning) { warning = false; if (!disposed) onWarning(false); }
        }
        function fallback(nextState, nextReason) {
            invalidate();
            provider = createFallback();
            applyProvider(provider);
            publish(nextState, nextReason);
        }
        function networkChanged() {
            if (disposed) return;
            const offline = offlineReason();
            if (offline) {
                stopStartupRecovery();
                if (state !== "offline" || reason !== offline) fallback("offline", offline);
            } else if (state === "offline") {
                publish("unavailable", "networkRestored");
            }
        }
        function connect(commandSignal) {
            if (disposed) return Promise.reject(new Error("Terrain manager disposed"));
            if (pending) return pending;
            const offline = offlineReason();
            if (offline) {
                networkChanged();
                return Promise.resolve(status());
            }
            fallback("loading", null);
            const attemptGeneration = generation;
            const current = () => !disposed && generation === attemptGeneration;
            const attempt = bounded(async () => {
                const next = await createProvider();
                attemptGeneration.signal.throwIfAborted();
                // Cesium's request scheduling may defer with undefined. Preserve
                // that contract, but bound real requests even without a height query.
                const requestTile = next.requestTileGeometry.bind(next);
                // Keep the few essential root tiles validated by the startup
                // probe. Requesting them again can fail after a successful probe;
                // Cesium cannot upsample a failed root, leaving only the sky.
                const rootTiles = new Map();
                recentRenderKeys.clear();
                next.requestTileGeometry = (...args) => {
                    const key = `${args[2]}/${args[0]}/${args[1]}`;
                    const diagnosticSession = requestDiagnostics;
                    const sampleRequest = !args[3] || args[3].fpvLiveTerrain === true;
                    const metric = diagnosticSession?.[sampleRequest ? 'sample' : 'render'];
                    if (rootTiles.has(key)) {if(metric)metric.rootCacheHits++;return Promise.resolve(rootTiles.get(key));}
                    const response = requestTile(...args);
                    if (response === undefined) {if(metric)metric.deferred++;return undefined;}
                    if (metric && !sampleRequest && current()) {
                        if (recentRenderKeys.delete(key)) metric.repeatedAdmissions++;
                        recentRenderKeys.add(key);
                        if (recentRenderKeys.size > 2048) recentRenderKeys.delete(recentRenderKeys.values().next().value);
                    }
                    const started = metric ? performance.now() : 0;
                    let failed = false;
                    if (metric) metric.active++;
                    const cancel = () => {
                        try { args[3]?.cancelFunction?.(); } catch (_) { /* Already settled. */ }
                    };
                    attemptGeneration.signal.addEventListener("abort", cancel, { once: true });
                    if (attemptGeneration.signal.aborted) cancel();
                    return bounded(() => response, tileTimeoutMs, [attemptGeneration.signal]).then(tile => {
                        if (current() && tile) {
                            if (args[2] === 0) rootTiles.set(key, tile);
                            recovered(key);
                        }
                        return tile;
                    }).catch(error => {
                        failed = true;
                        // sampleTerrain / RF queries call without a Request.
                        // They propagate their own errors, not a global visual
                        // warning. Rendered tile failures go through Cesium's
                        // errorEvent; only a real transport stall warns here.
                        if (!sampleRequest && !cancelled(args[3]) && current() &&
                            error.name === "TerrainTimeoutError") {
                            const record = failure(key); record.warned = true; record.category = "timeout"; updateWarning();
                        }
                        if (error.name === "TerrainTimeoutError") {
                            // Cesium 1.145 marks requests cancelled before its
                            // scheduler aborts their I/O. Preserve that cancellation
                            // path rather than turning a camera-move cancellation
                            // into a provider outage.
                            if (cancelled(args[3])) return response;
                            cancel();
                        }
                        throw error;
                    }).finally(() => {
                        attemptGeneration.signal.removeEventListener("abort", cancel);
                        if(metric && diagnosticSession===requestDiagnostics){
                            const elapsed=performance.now()-started;metric.active--;metric.count++;metric.failed+=Number(failed);metric.totalMs+=elapsed;metric.maxMs=Math.max(metric.maxMs,elapsed);
                        }
                    });
                };
                await probe(next, attemptGeneration.signal);
                return next;
            }, initializationTimeoutMs, [attemptGeneration.signal, ...(commandSignal ? [commandSignal] : [])]).then(next => {
                if (!current()) return status();
                provider = next;
                removeErrorListener = next.errorEvent.addEventListener(error => {
                    if (!current()) { error.retry = false; return; }
                    const key = [error.x,error.y,error.level].every(Number.isInteger)
                        ? `${error.level}/${error.x}/${error.y}` : 'unknown';
                    const record = failure(key);
                    // Cesium wraps RequestErrorEvent in TileProviderError.error.
                    // Use the sanitized local transport classification where
                    // present; never expose upstream response bodies or URLs.
                    const cause=error.error??error;
                    const headers=cause.responseHeaders;
                    const mapCategory=headers&&typeof headers==='object'?Object.entries(headers).find(([name])=>name.toLowerCase()==='x-fpv-map-error')?.[1]:null;
                    const categories=new Set(['cacheMiss','preparedMiss','unsupportedSource','notFound','gone','rateLimited','upstreamUnavailable','upstreamTimeout','upstreamError','invalidResponse','networkUnavailable','timeout','queueFull','transportError']);
                    const status=Number(cause.statusCode);
                    const category=categories.has(mapCategory)?mapCategory:({404:'notFound',410:'gone',429:'rateLimited',502:'upstreamError',503:'upstreamUnavailable',504:'upstreamTimeout'})[status];
                    if(category)record.category=category;
                    const permanent=['cacheMiss','preparedMiss','unsupportedSource','notFound','gone'].includes(category);
                    error.retry = key !== 'unknown' && !permanent && record.count < 2;
                    if (error.retry) record.count++;
                    else { record.warned = true; record.category ??= "providerError"; }
                    updateWarning();
                });
                applyProvider(next);
                if (current()) publish("ready");
                return status();
            }).catch(() => {
                if (current()) fallback("unavailable", "connectionFailed");
                return status();
            }).finally(() => {
                if (pending === attempt) pending = null;
            });
            pending = attempt;
            return attempt;
        }
        function stopStartupRecovery() {
            startupEpoch++;
            clearTimeout(startupTimer);
            startupTimer = null;
        }
        function retry(commandSignal) {
            stopStartupRecovery();
            return connect(commandSignal);
        }
        function switchProvider() {
            if(disposed)return Promise.resolve(status());
            stopStartupRecovery();
            invalidate();
            return connect();
        }
        function initialize() {
            stopStartupRecovery();
            const epoch = startupEpoch;
            let retries = 0;
            const attempt = () => connect().then(result => {
                if (!disposed && epoch === startupEpoch && !offlineReason() &&
                    result.state === "unavailable" && retries < startupRetryDelaysMs.length) {
                    startupTimer = setTimeout(() => {
                        startupTimer = null;
                        if (!disposed && epoch === startupEpoch && !offlineReason()) void attempt();
                    }, startupRetryDelaysMs[retries++]);
                }
                return result;
            });
            // Do not delay the usable fallback while retrying a transient startup
            // failure. Manual retry, offline mode and disposal cancel this budget.
            return attempt();
        }
        async function sample(work, commandSignal) {
            if (disposed || state !== "ready") throw new Error("Detailed terrain data unavailable");
            const sampledProvider = provider, sampledGeneration = generation;
            try {
                // Background scans have no command signal; provider changes
                // still cancel them through the mandatory generation signal.
                const result = await bounded(() => work(sampledProvider), sampleTimeoutMs,
                    [sampledGeneration.signal, ...(commandSignal ? [commandSignal] : [])]);
                commandSignal?.throwIfAborted();
                if (disposed || generation !== sampledGeneration || state !== "ready") {
                    throw new Error("Terrain changed during the request");
                }
                return result;
            } catch (error) {
                commandSignal?.throwIfAborted();
                // A missing profile tile or a timed-out height query does not
                // invalidate already rendered terrain in the rest of the view.
                throw error;
            }
        }
        function dispose() {
            requestDiagnostics = null;
            if (disposed) return;
            disposed = true;
            stopStartupRecovery();
            invalidate();
        }
        return { initialize, retry, switchProvider, networkChanged, sample, dispose, status, warningDetails, setDiagnosticsEnabled, requestStats,
            get hasWarning() { return warning; },
            get provider() { return provider; } };
    }
    // Experimental source-specific correction. The bundled grid has already
    // been used for offline DEM preparation and official obstacle heights.
    // Keep the raw cache unchanged; correct decoded live data before Cesium
    // creates a render mesh or exposes interpolation to route/RF callers.
    const swissHeightGrid = Vertical.swissHeightGrid;

    async function loadSwissHeightGrid(fetcher = globalThis.fetch) {
        // Native loopback exposes the existing Flutter asset through its alias.
        // Flutter Web serves the same asset in its ordinary asset directory.
        for (const path of ['offline_height_grid.bin','assets/assets/geo/chgeo2004_ln02.bin']) {
            const abort = new AbortController();
            const timer = setTimeout(() => abort.abort(), 2500);
            try {
                const response = await fetcher(path,{signal:abort.signal,credentials:'same-origin'});
                if (!response.ok) continue;
                return swissHeightGrid(await response.arrayBuffer());
            } catch (_) { /* try only the other local asset path */ }
            finally { clearTimeout(timer); }
        }
        throw Error('Swiss LN02 correction grid unavailable');
    }

    // Pure, worker-safe conversion of the exact source quantized vertices.
    // Same grid, arithmetic and rounding as the original synchronous path.
    function requantizeSwissVertices(vertices,rect,minimumHeight,maximumHeight,grid){
        const count=vertices?.length/3;
        if(!(vertices instanceof Uint16Array)||!Number.isInteger(count)||count<3||count>250000||
            ![rect.west,rect.south,rect.width,rect.height,minimumHeight,maximumHeight].every(Number.isFinite)||maximumHeight<minimumHeight)
            throw Error('Invalid decoded Swiss terrain mesh');
        const heights=new Float64Array(count);let min=Infinity,max=-Infinity;
        const degrees=180/Math.PI;
        for(let i=0;i<count;i++){
            const u=vertices[i]/32767,v=vertices[count+i]/32767,q=vertices[count*2+i]/32767;
            if(u>1||v>1||q>1)throw Error('Invalid Swiss quantized terrain vertex');
            const lon=rect.west+rect.width*u,lat=rect.south+rect.height*v;
            const raw=minimumHeight+(maximumHeight-minimumHeight)*q;
            const h=Vertical.transform(raw,'ln02','wgs84Ellipsoid',lon*degrees,lat*degrees,grid);
            heights[i]=h;min=Math.min(min,h);max=Math.max(max,h);
        }
        const converted=vertices.slice();
        for(let i=0;i<count;i++)converted[count*2+i]=Math.round((heights[i]-min)/(max-min||1)*32767);
        return {converted,min,max};
    }
    const regridWorkerUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('./terrain_regrid_worker.js',document.currentScript.src).href:null;
    function createSwissRegridWorker(grid,{factory=regridWorkerUrl&&typeof Worker!=='undefined'&&!/Android|iPhone|iPad|iPod/i.test(globalThis.navigator?.userAgent??'')&&!(Number.isFinite(globalThis.navigator?.deviceMemory)&&globalThis.navigator.deviceMemory<=4)?()=>new Worker(regridWorkerUrl):null,timeoutMs=500,idleMs=10000,minVertices=32768}={}){
        let worker=null,pending=null,timer=null,idle=null,nextId=0,disabled=false;
        const stats={workerJobs:0,workerCompleted:0,workerFallbacks:0,workerBusyFallbacks:0,workerWallMs:0,workerComputeMs:0,workerCheapFallbacks:0};
        function close(){clearTimeout(idle);idle=null;worker?.terminate();worker=null;}
        function fail(){disabled=true;const job=pending;pending=null;clearTimeout(timer);close();if(job){stats.workerFallbacks++;job.resolve(null);}}
        function run(vertices,rect,min,max){
            if(!factory||disabled||typeof grid.copyBuffer!=='function'||!(vertices instanceof Uint16Array)||vertices.length/3>250000)return null;
            if(vertices.length/3<minVertices){stats.workerCheapFallbacks++;return null;}
            if(pending){stats.workerBusyFallbacks++;return null;}
            clearTimeout(idle);
            try{
                if(!worker){worker=factory();const copy=grid.copyBuffer();worker.postMessage({type:'init',grid:copy},[copy]);
                    worker.onmessage=({data})=>{
                        if(!pending||data?.id!==pending.id)return;
                        const job=pending;const value=data.result;
                        if(!value||!(value.converted instanceof Uint16Array)||value.converted.length!==job.length||!Number.isFinite(value.min)||!Number.isFinite(value.max)||value.max<value.min){fail();return;}
                        clearTimeout(timer);pending=null;stats.workerCompleted++;stats.workerWallMs+=performance.now()-job.start;
                        if(Number.isFinite(data.computeMs)&&data.computeMs>=0)stats.workerComputeMs+=data.computeMs;
                        job.resolve(value);idle=setTimeout(close,idleMs);
                    };
                    worker.onerror=worker.onmessageerror=fail;
                }
                const id=++nextId,copy=vertices.slice(),start=performance.now();stats.workerJobs++;
                return new Promise(resolve=>{
                    pending={id,resolve,length:vertices.length,start};timer=setTimeout(fail,timeoutMs);
                    try{worker.postMessage({type:'convert',id,vertices:copy,rect:{west:rect.west,south:rect.south,width:rect.width,height:rect.height},min,max},[copy.buffer]);}catch(_){fail();}
                });
            }catch(_){fail();return null;}
        }
        return {run,stats};
    }
    function swissTileInput(C,tile){
        if(C.VERSION!=='1.145.0'||!(tile instanceof C.QuantizedMeshTerrainData))throw Error('Unsupported terrain data for Swiss LN02 test');
        const vertices=tile._quantizedVertices,count=vertices?.length/3;
        if(!(vertices instanceof Uint16Array)||!Number.isInteger(count)||count<3||count>250000||
            !Number.isFinite(tile._minimumHeight)||!Number.isFinite(tile._maximumHeight)||tile._maximumHeight<tile._minimumHeight||!tile._indices)
            throw Error('Invalid decoded Swiss terrain mesh');
        return {vertices,count};
    }
    function correctSwissSampleTile(C,tile,rect,grid,regridded=null){
        const {vertices,count}=swissTileInput(C,tile);
        const {converted,min,max}=regridded??requantizeSwissVertices(vertices,rect,tile._minimumHeight,tile._maximumHeight,grid);
        // Sample-only representation. Never returned to Cesium's renderer or
        // native fallback sampler. The pinned interpolation method only reads
        // these arrays before createMesh. Do not invent bounding volumes.
        return Object.freeze({fpvRfOnlyQuantized:true,_quantizedVertices:converted,
            _uValues:converted.subarray(0,count),_vValues:converted.subarray(count,count*2),
            _heightValues:converted.subarray(count*2),_indices:tile._indices.slice(),_minimumHeight:min,_maximumHeight:max,
            interpolateHeight:C.QuantizedMeshTerrainData.prototype.interpolateHeight});
    }
    function correctSwissTile(C, tile, rect, ellipsoid, grid, regridded=null) {
        // Cesium 1.145: the decoded quantized mesh fields are private. Pin this
        // adapter to the reviewed layout; do not attempt a guessed conversion
        // after a Cesium upgrade or on heightmap terrain.
        const {vertices,count}=swissTileInput(C,tile);
        const {converted,min,max}=regridded??requantizeSwissVertices(vertices,rect,tile._minimumHeight,tile._maximumHeight,grid);
        const positions=new Array(count);
        for(let i=0;i<count;i++){
            const q=converted[count*2+i];
            // Reconstruct the exact re-quantized positions used by the mesh worker.
            const lon=rect.west+rect.width*converted[i]/32767;
            const lat=rect.south+rect.height*converted[count+i]/32767;
            positions[i]=ellipsoid.cartographicToCartesian(new C.Cartographic(lon,lat,min+(max-min)*q/32767));
        }
        const skirts=['west','south','east','north'].map(k=>tile[`_${k}SkirtHeight`]);
        if(!skirts.every(n=>Number.isFinite(n)&&n>=0))throw Error('Invalid terrain skirts');
        const box=C.OrientedBoundingBox.fromRectangle(rect,min-Math.max(...skirts)-1,max+1,ellipsoid);
        const sphere=C.BoundingSphere.fromOrientedBoundingBox(box);
        const horizon=new C.EllipsoidalOccluder(ellipsoid).computeHorizonCullingPointPossiblyUnderEllipsoid(sphere.center,positions,min);
        if(!horizon||![horizon.x,horizon.y,horizon.z].every(Number.isFinite))throw Error('Swiss terrain horizon could not be reconstructed');
        return new C.QuantizedMeshTerrainData({quantizedVertices:converted,indices:tile._indices,
            minimumHeight:min,maximumHeight:max,boundingSphere:sphere,orientedBoundingBox:box,horizonOcclusionPoint:horizon,
            westIndices:tile._westIndices,southIndices:tile._southIndices,eastIndices:tile._eastIndices,northIndices:tile._northIndices,
            westSkirtHeight:skirts[0],southSkirtHeight:skirts[1],eastSkirtHeight:skirts[2],northSkirtHeight:skirts[3],
            childTileMask:tile._childTileMask,createdByUpsampling:tile._createdByUpsampling,
            credits:tile._credits,waterMask:tile._waterMask,encodedNormals:tile._encodedNormals});
    }

    function wrapSwissTerrainProvider(C, provider, grid, workerOptions) {
        if(C.VERSION!=='1.145.0')throw Error('Swiss datum experiment requires Cesium 1.145.0');
        if(provider.fpvSwissDatumTest)return provider;
        const read=provider.requestTileGeometry.bind(provider), converted=new WeakMap(),rfConverted=new WeakMap();
        const stats={correctedTiles:0,unqualifiedTiles:0,failedTiles:0};
        const regrid=createSwissRegridWorker(grid,workerOptions);
        const rfStats={sampleOnlyTiles:0,unqualifiedTiles:0,failedTiles:0,sharedRequests:0};
        provider.fpvSwissDatumTest={stats,rfStats,workerStats:regrid.stats};
        provider.requestTileGeometry=(x,y,level,request)=>{
            const result=read(x,y,level,request);
            if(result===undefined)return undefined;
            return Promise.resolve(result).then(tile=>{
                if(!tile)return tile;
                const sampleOnly=level>0&&request?.fpvLiveTerrain===true&&request.fpvLiveTerrainSampleOnly===true;
                const cache=sampleOnly?rfConverted:converted;
                if(cache.has(tile)){if(sampleOnly)rfStats.sharedRequests++;return cache.get(tile);}
                const rect=provider.tilingScheme.tileXYToRectangle(x,y,level);
                const bounds=[rect.west,rect.south,rect.east,rect.north].map(C.Math.toDegrees);
                if(!grid.covers(bounds)){
                    // Coarse global/border tiles still render for context, but
                    // must never supply a falsely canonical RF/sample height.
                    if(sampleOnly){const unavailable=Object.freeze({interpolateHeight:()=>undefined});cache.set(tile,unavailable);rfStats.unqualifiedTiles++;return unavailable;}
                    tile.interpolateHeight=()=>undefined;
                    converted.set(tile,tile);stats.unqualifiedTiles++;return tile;
                }
                try{
                    const pending=C.VERSION==='1.145.0'&&tile instanceof C.QuantizedMeshTerrainData?
                        regrid.run(tile._quantizedVertices,rect,tile._minimumHeight,tile._maximumHeight):null;
                    const finish=value=>{
                        const corrected=sampleOnly?correctSwissSampleTile(C,tile,rect,grid,value):correctSwissTile(C,tile,rect,provider.tilingScheme.ellipsoid,grid,value);
                        cache.set(tile,corrected);cache.set(corrected,corrected);
                        if(sampleOnly)rfStats.sampleOnlyTiles++;else stats.correctedTiles++;return corrected;
                    };
                    if(!pending)return finish(null);
                    // Share pending conversion of the same original object. A
                    // failed worker falls back to the same synchronous math.
                    const work=pending.then(finish).catch(error=>{cache.delete(tile);(sampleOnly?rfStats:stats).failedTiles++;throw error;});
                    cache.set(tile,work);return work;
                }catch(error){(sampleOnly?rfStats:stats).failedTiles++;throw error;}
            });
        };
        return provider;
    }

    return { createTerrainManager, probeRootTiles, swissHeightGrid, loadSwissHeightGrid, wrapSwissTerrainProvider, correctSwissTile, requantizeSwissVertices, createSwissRegridWorker };
});
