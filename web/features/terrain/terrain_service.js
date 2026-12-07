(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FPVTerrain = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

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
        function setDiagnosticsEnabled(enabled) {
            if (enabled) requestDiagnostics ??= {render: {count:0,failed:0,active:0,totalMs:0,maxMs:0,rootCacheHits:0,deferred:0},sample:{count:0,failed:0,active:0,totalMs:0,maxMs:0,rootCacheHits:0,deferred:0}};
            else requestDiagnostics = null;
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
                next.requestTileGeometry = (...args) => {
                    const key = `${args[2]}/${args[0]}/${args[1]}`;
                    const diagnosticSession = requestDiagnostics;
                    const metric = diagnosticSession?.[args[3] ? 'render' : 'sample'];
                    if (rootTiles.has(key)) {if(metric)metric.rootCacheHits++;return Promise.resolve(rootTiles.get(key));}
                    const response = requestTile(...args);
                    if (response === undefined) {if(metric)metric.deferred++;return undefined;}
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
                        if (args[3] && !cancelled(args[3]) && current() &&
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
                    error.retry = key !== 'unknown' && record.count < 2;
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
    function swissHeightGrid(buffer) {
        const data = new DataView(buffer);
        const width = 559, height = 253;
        if (data.byteLength !== 40 + width * height * 4 ||
            data.getUint32(0, true) !== 0x4e4c4843 || data.getUint32(4, true) !== 0x01003230 ||
            data.getUint32(8, true) !== width || data.getUint32(12, true) !== height)
            throw Error('Invalid Swiss LN02 grid');
        const west = data.getFloat64(16, true), north = data.getFloat64(24, true), step = data.getFloat64(32, true);
        if (west !== 5.85 || north !== 47.85 || Math.abs(step - 1/120) > 1e-12)
            throw Error('Invalid Swiss LN02 grid extent');
        const east = west + (width - 1) * step, south = north - (height - 1) * step;
        const valid = n => Number.isFinite(n) && n > 40 && n < 60;
        const at = (x, y) => data.getFloat32(40 + (y * width + x) * 4, true);
        function offset(lon, lat) {
            if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < west || lon > east || lat < south || lat > north) return null;
            const x = (lon - west) / step, y = (north - lat) / step;
            const col = Math.min(width - 2, Math.floor(x)), row = Math.min(height - 2, Math.floor(y));
            const dx = x - col, dy = y - row;
            const a = at(col, row), b = at(col + 1, row), c = at(col, row + 1), d = at(col + 1, row + 1);
            if (![a,b,c,d].every(valid)) return null;
            return (a * (1-dx) + b * dx) * (1-dy) + (c * (1-dx) + d * dx) * dy;
        }
        function covers(rect) {
            const [w,s,e,n] = rect;
            if (![w,s,e,n].every(Number.isFinite) || w < west || e > east || s < south || n > north || w >= e || s >= n) return false;
            // Do not interpolate across nodata even if the tile corners are valid.
            const x0=Math.max(0,Math.floor((w-west)/step)), x1=Math.min(width-1,Math.ceil((e-west)/step));
            const y0=Math.max(0,Math.floor((north-n)/step)), y1=Math.min(height-1,Math.ceil((north-s)/step));
            for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)if(!valid(at(x,y)))return false;
            return true;
        }
        return {offset,covers};
    }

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

    function correctSwissTile(C, tile, rect, ellipsoid, grid) {
        // Cesium 1.145: the decoded quantized mesh fields are private. Pin this
        // adapter to the reviewed layout; do not attempt a guessed conversion
        // after a Cesium upgrade or on heightmap terrain.
        if (C.VERSION !== '1.145.0' || !(tile instanceof C.QuantizedMeshTerrainData))
            throw Error('Unsupported terrain data for Swiss LN02 test');
        const vertices = tile._quantizedVertices;
        const count = vertices?.length / 3;
        if (!(vertices instanceof Uint16Array) || !Number.isInteger(count) || count < 3 || count > 250000 ||
            !Number.isFinite(tile._minimumHeight) || !Number.isFinite(tile._maximumHeight) || tile._maximumHeight < tile._minimumHeight || !tile._indices)
            throw Error('Invalid decoded Swiss terrain mesh');
        const heights = new Float64Array(count), positions = new Array(count);
        let min=Infinity,max=-Infinity;
        for(let i=0;i<count;i++){
            const u=vertices[i]/32767,v=vertices[count+i]/32767,q=vertices[count*2+i]/32767;
            if(u>1||v>1||q>1)throw Error('Invalid Swiss quantized terrain vertex');
            const lon=rect.west+rect.width*u,lat=rect.south+rect.height*v;
            const offset=grid.offset(C.Math.toDegrees(lon),C.Math.toDegrees(lat));
            if(offset===null)throw Error('Swiss LN02 grid does not cover terrain vertex');
            const h=tile._minimumHeight+(tile._maximumHeight-tile._minimumHeight)*q+offset;
            heights[i]=h;min=Math.min(min,h);max=Math.max(max,h);
        }
        const converted=vertices.slice();
        for(let i=0;i<count;i++){
            const q=converted[count*2+i]=Math.round((heights[i]-min)/(max-min||1)*32767);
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

    function wrapSwissTerrainProvider(C, provider, grid) {
        if(C.VERSION!=='1.145.0')throw Error('Swiss datum experiment requires Cesium 1.145.0');
        if(provider.fpvSwissDatumTest)return provider;
        const read=provider.requestTileGeometry.bind(provider), converted=new WeakMap();
        const stats={correctedTiles:0,unqualifiedTiles:0,failedTiles:0};
        provider.fpvSwissDatumTest={stats};
        provider.requestTileGeometry=(x,y,level,request)=>{
            const result=read(x,y,level,request);
            if(result===undefined)return undefined;
            return Promise.resolve(result).then(tile=>{
                if(!tile)return tile;
                if(converted.has(tile))return converted.get(tile);
                const rect=provider.tilingScheme.tileXYToRectangle(x,y,level);
                const bounds=[rect.west,rect.south,rect.east,rect.north].map(C.Math.toDegrees);
                if(!grid.covers(bounds)){
                    // Coarse global/border tiles still render for context, but
                    // must never supply a falsely canonical RF/sample height.
                    tile.interpolateHeight=()=>undefined;
                    converted.set(tile,tile);stats.unqualifiedTiles++;return tile;
                }
                try{
                    const corrected=correctSwissTile(C,tile,rect,provider.tilingScheme.ellipsoid,grid);
                    converted.set(tile,corrected);stats.correctedTiles++;return corrected;
                }catch(error){stats.failedTiles++;throw error;}
            });
        };
        return provider;
    }

    return { createTerrainManager, probeRootTiles, swissHeightGrid, loadSwissHeightGrid, wrapSwissTerrainProvider, correctSwissTile };
});
