const test = require('node:test');
const assert = require('node:assert/strict');
const { createTerrainManager, probeRootTiles } = require('../../web/features/terrain/terrain_service.js');
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function provider() {
    const listeners = new Set();
    return { requestTileGeometry: async () => ({}), errorEvent: {
        addEventListener: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        fail: (details={}) => { const error = { retry: true,...details }; for (const listener of [...listeners]) listener(error); return error; },
        get listenerCount() { return listeners.size; }
    } };
}
function peer(options = {}) {
    const applied = [], statuses = [];
    const manager = createTerrainManager({ createProvider: async () => provider(),
        createFallback: () => ({ flat: true }), applyProvider: value => applied.push(value),
        onStatus: value => statuses.push(value), ...options });
    return { manager, applied, statuses };
}

async function until(predicate) {
    const deadline = Date.now() + 2000;
    while (!predicate()) {
        assert.ok(Date.now() < deadline, 'terrain recovery timed out');
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

function globalProvider(read = async () => ({})) {
    return { ...provider(), requestTileGeometry: read, tilingScheme: {
        getNumberOfXTilesAtLevel: () => 2, getNumberOfYTilesAtLevel: () => 1
    } };
}

test('startup probes both hemispheres and reuses validated roots for the viewer', async () => {
    const calls = [], roots = [{ west: true }, { east: true }];
    const next = globalProvider(async (x, y, level) => {
        calls.push([x, y, level]);
        if (level === 0 && calls.filter(call => call[0] === x && call[2] === 0).length > 1)
            throw Error('second root download failed');
        return level === 0 ? roots[x] : {};
    });
    const { manager } = peer({ createProvider: async () => next, probe: probeRootTiles });
    try {
        assert.equal((await manager.initialize()).state, 'ready');
        assert.deepEqual(calls, [[0, 0, 0], [1, 0, 0]]);
        assert.equal(await next.requestTileGeometry(1, 0, 0), roots[1]);
        assert.equal(await next.requestTileGeometry(0, 0, 0), roots[0]);
        await next.requestTileGeometry(2, 0, 1);
        await next.requestTileGeometry(2, 0, 1);
        assert.equal(calls.length, 4, 'only roots are retained, not detailed terrain');
        assert.equal(manager.hasWarning, false);
    } finally { manager.dispose(); }
});

test('eastern root failure shows fallback and recovers automatically without a manual retry', async () => {
    let attempts = 0;
    const { manager, applied } = peer({ startupRetryDelaysMs: [5, 10], probe: probeRootTiles,
        createProvider: async () => {
            const fails = ++attempts === 1;
            return globalProvider(async x => { if (fails && x === 1) throw Error('HTTP 503 east root'); return {}; });
        } });
    try {
        assert.equal((await manager.initialize()).state, 'unavailable');
        assert.equal(applied.at(-1).flat, true, 'no empty 3D provider is handed to the viewer');
        await until(() => manager.status().state === 'ready');
        assert.equal(attempts, 2);
        assert.equal(manager.hasWarning, false);
    } finally { manager.dispose(); }
});

test('startup metadata recovery has a finite budget and leaves a usable flat fallback', async () => {
    let attempts = 0;
    const { manager, applied } = peer({ startupRetryDelaysMs: [5, 10],
        createProvider: async () => { attempts++; throw Error('HTTP 503 metadata'); } });
    try {
        await manager.initialize();
        await until(() => attempts === 3 && manager.status().state === 'unavailable');
        await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(attempts, 3, 'no indefinite reconnect loop');
        assert.equal(applied.at(-1).flat, true);
    } finally { manager.dispose(); }
});

test('manual retry, offline mode and disposal cancel scheduled startup recovery', async () => {
    for (const action of ['manual', 'offline', 'dispose']) {
        let attempts = 0, offline = null;
        const { manager } = peer({ startupRetryDelaysMs: [20, 20], offlineReason: () => offline,
            createProvider: async () => { if (++attempts === 1) throw Error('HTTP 503'); return provider(); } });
        try {
            await manager.initialize();
            if (action === 'manual') await manager.retry();
            if (action === 'offline') { offline = 'networkOffline'; manager.networkChanged(); }
            if (action === 'dispose') manager.dispose();
            await new Promise(resolve => setTimeout(resolve, 60));
            assert.equal(attempts, action === 'manual' ? 2 : 1, action);
        } finally { manager.dispose(); }
    }
});

test('regional package probes remain restricted to their packaged root', async () => {
    const calls = [], next = globalProvider(async (...args) => { calls.push(args); return {}; });
    await probeRootTiles(next, new AbortController().signal, [[1, 0, 0]]);
    assert.deepEqual(calls, [[1, 0, 0]]);
});

test('background height queries accept an omitted or null command signal',async()=>{
    const {manager}=peer();
    try{
        await manager.retry();
        const selected=manager.provider;
        assert.equal(await manager.sample(p=>{assert.equal(p,selected);return 1234;}),1234);
        assert.equal(await manager.sample(async()=>1250,undefined),1250);
        assert.equal(await manager.sample(async()=>1260,null),1260);
        assert.equal(manager.status().state,'ready');
    }finally{manager.dispose();}
});

test('background height failures and timeouts retain their real cause without a command signal',async()=>{
    const {manager}=peer({sampleTimeoutMs:20});
    try{
        await manager.retry();
        const failure=new Error('Height tile HTTP 404');
        await assert.rejects(manager.sample(()=>{throw failure;}),error=>error===failure);
        await assert.rejects(manager.sample(()=>new Promise(()=>{})),error=>
            error.name==='TerrainTimeoutError'&&/timed out/.test(error.message));
        assert.equal(manager.status().state,'ready');
    }finally{manager.dispose();}
});

test('provider changes and disposal still cancel background heights without a command signal',async()=>{
    const {manager}=peer();
    try{
        await manager.retry();
        const height=deferred(),query=manager.sample(()=>height.promise);
        const rejected=assert.rejects(query,/cancelled|changed/i);
        await tick();await manager.retry();await rejected;
        height.resolve(42);await tick();
        assert.equal(await manager.sample(()=>1300),1300);
        const pending=manager.sample(()=>new Promise(()=>{}));
        const stopped=assert.rejects(pending,/cancelled|changed/i);
        await tick();manager.dispose();await stopped;
    }finally{manager.dispose();}
});

test('initialization and probe failures retain a usable flat map; retry can recover', async () => {
    let attempts = 0, probeFails = true;
    const { manager, applied } = peer({ createProvider: async () => {
        if (++attempts === 1) throw new Error('Metadata unavailable');
        return provider();
    }, probe: async () => { if (probeFails) throw new Error('Root tile missing'); } });
    try {
        assert.equal((await manager.retry()).state, 'unavailable');
        assert.equal((await manager.retry()).state, 'unavailable');
        assert.equal(applied.at(-1).flat, true);
        probeFails = false;
        assert.equal((await manager.retry()).state, 'ready');
        assert.equal(manager.provider.errorEvent.listenerCount, 1);
        assert.equal(attempts, 3);
    } finally { manager.dispose(); }
});

test('a missing tile preserves rendered terrain and unrelated pending heights; recovery clears the warning', async () => {
    const { manager } = peer();
    try {
        await manager.retry();
        const old = manager.provider, height = deferred();
        const query = manager.sample(() => height.promise, new AbortController().signal);
        const error = old.errorEvent.fail({x:2,y:3,level:4});
        assert.equal(error.retry, true);
        assert.equal(manager.hasWarning, false, 'first attempt is not a missing tile');
        assert.equal(old.errorEvent.fail({x:2,y:3,level:4}).retry, true);
        assert.equal(manager.hasWarning, false, 'retry remains pending');
        assert.equal(old.errorEvent.fail({x:2,y:3,level:4}).retry, false);
        assert.deepEqual(manager.status(), { state: 'ready', reason: null });
        assert.equal(manager.provider, old);
        assert.equal(manager.hasWarning, true);
        height.resolve(1200); assert.equal(await query,1200);
        await manager.provider.requestTileGeometry(2,3,4);
        assert.equal(manager.hasWarning,false);
        await manager.retry();
        await tick();
        old.errorEvent.fail();
        assert.equal(manager.status().state, 'ready');
    } finally { manager.dispose(); }
});

test('simultaneous retries share one bounded attempt and ignore its late timeout result', async () => {
    const first = deferred(); let attempts = 0;
    const { manager } = peer({ initializationTimeoutMs: 20,
        createProvider: () => ++attempts === 1 ? first.promise : Promise.resolve(provider()) });
    try {
        const one = manager.retry(), two = manager.retry();
        assert.equal(one, two);
        assert.equal((await one).state, 'unavailable');
        await manager.retry(); const current = manager.provider;
        const obsolete = provider(); first.resolve(obsolete); await tick();
        assert.equal(manager.provider, current);
        assert.equal(obsolete.errorEvent.listenerCount, 0);
        assert.equal(attempts, 2);
    } finally { manager.dispose(); }
});

test('offline transition invalidates initialization; online is a hint and requires an explicit retry', async () => {
    let offline = null, attempts = 0;
    const pending = deferred();
    const { manager } = peer({ offlineReason: () => offline,
        createProvider: () => ++attempts === 1 ? pending.promise : Promise.resolve(provider()) });
    try {
        const connecting = manager.retry(); await tick();
        offline = 'networkOffline'; manager.networkChanged(); await connecting;
        assert.equal(manager.status().state, 'offline');
        pending.resolve(provider()); await tick();
        await manager.retry(); assert.equal(attempts, 1);
        offline = null; manager.networkChanged();
        assert.deepEqual(manager.status(), { state: 'unavailable', reason: 'networkRestored' });
        assert.equal(attempts, 1);
        await manager.retry(); assert.equal(manager.status().state, 'ready');
    } finally { manager.dispose(); }
});

test('diagnostic mode performs no provider I/O, including repeated retries', async () => {
    let attempts = 0;
    const { manager } = peer({ offlineReason: () => 'diagnosticOffline',
        createProvider: () => { attempts++; return provider(); } });
    try {
        await manager.retry(); await manager.retry();
        assert.equal(attempts, 0);
        await assert.rejects(manager.sample(() => 1, new AbortController().signal), /unavailable/);
    } finally { manager.dispose(); }
});

test('height failures and stalls are bounded and cannot silently return a flat height', async () => {
    const { manager } = peer({ sampleTimeoutMs: 20 });
    try {
        await manager.retry();
        await assert.rejects(manager.sample(() => Promise.reject(new Error('HTTP 404')),
            new AbortController().signal), /404/);
        assert.equal(manager.status().state, 'ready');
        await assert.rejects(manager.sample(() => new Promise(() => {}),
            new AbortController().signal), /timed out/);
        assert.equal(manager.status().state, 'ready');
    } finally { manager.dispose(); }
});

test('rendered tile stalls time out without height sampling; scheduling deferral remains undefined', async () => {
    const next = provider(); let deferred = true, cancelled = false;
    next.requestTileGeometry = () => deferred ? undefined : new Promise(() => {});
    const { manager } = peer({ createProvider: async () => next, tileTimeoutMs: 20 });
    try {
        await manager.retry();
        assert.equal(manager.provider.requestTileGeometry(0,0,0), undefined);
        assert.equal(manager.status().state, 'ready');
        deferred = false;
        await assert.rejects(manager.provider.requestTileGeometry(0,0,0,
            { cancelFunction: () => { cancelled = true; } }), /timed out/);
        assert.equal(manager.status().state, 'ready');
        assert.equal(manager.hasWarning,true);
        assert.equal(cancelled, true);
    } finally { manager.dispose(); }
});

test('cancelling a height query leaves healthy terrain intact', async () => {
    const { manager } = peer();
    try {
        await manager.retry();
        const abort = new AbortController(), height = deferred();
        const query = manager.sample(() => height.promise, abort.signal);
        const rejected = assert.rejects(query, /abort/i);
        abort.abort(); await rejected;
        height.resolve(42); await tick();
        assert.equal(manager.status().state, 'ready');
        assert.equal(await manager.sample(async () => 1234, new AbortController().signal), 1234);
    } finally { manager.dispose(); }
});

test('provider retry aborts obsolete tile I/O before loading replacement terrain', async () => {
    let cancelled = 0, attempts = 0;
    const old = provider(), response = deferred();
    old.requestTileGeometry = () => response.promise;
    const { manager } = peer({ createProvider: async () => ++attempts === 1 ? old : provider() });
    try {
        await manager.retry();
        const tile = manager.provider.requestTileGeometry(1, 1, 2, {
            cancelFunction: () => { cancelled++; }
        });
        const rejected = assert.rejects(tile, /cancelled/);
        await manager.retry();
        await rejected;
        assert.equal(cancelled, 1);
        assert.equal(manager.status().state, 'ready');
        assert.equal(manager.hasWarning, false);
        await manager.provider.requestTileGeometry(1, 1, 2);
        response.resolve({}); await tick();
        assert.equal(manager.hasWarning, false);
    } finally { manager.dispose(); }
});

test('a renderer-cancelled tile is not converted into a timeout outage', async () => {
    const next = provider(), response = deferred();
    next.requestTileGeometry = () => response.promise;
    const { manager } = peer({ createProvider: async () => next, tileTimeoutMs: 20 });
    try {
        await manager.retry();
        const tile = manager.provider.requestTileGeometry(0,0,0,{cancelled:true});
        await new Promise(resolve => setTimeout(resolve, 35));
        assert.equal(manager.status().state, 'ready');
        response.resolve({}); await tile;
        assert.equal(manager.status().state, 'ready');
    } finally { manager.dispose(); }
});

test('cancelled retry and disposal reject late provider changes and detach listeners', async () => {
    const first = deferred(); let calls = 0;
    const { manager, statuses } = peer({ createProvider: () => ++calls === 1 ? first.promise : Promise.resolve(provider()) });
    const abort = new AbortController();
    const pending = manager.retry(abort.signal); await tick(); abort.abort(); await pending;
    assert.equal(manager.status().state, 'unavailable');
    first.resolve(provider()); await tick();
    await manager.retry(); const current = manager.provider;
    const count = statuses.length;
    manager.dispose();
    assert.equal(current.errorEvent.listenerCount, 0);
    current.errorEvent.fail(); manager.networkChanged();
    assert.equal(statuses.length, count);
    await assert.rejects(manager.retry(), /disposed/);
});

test('provider switch cancels old in-flight initialization and probes the replacement',async()=>{
 const old=deferred(),replacement=provider();let calls=0;
 const {manager,applied}=peer({createProvider:()=>++calls===1?old.promise:Promise.resolve(replacement)});
 try{const first=manager.initialize();await tick();await manager.switchProvider();assert.equal(manager.provider,replacement);old.resolve(provider());await first;await tick();assert.equal(applied.at(-1),replacement);assert.equal(manager.status().state,'ready');}finally{manager.dispose();}
});


test('background tile failures and cancelled render requests do not raise the map warning', async () => {
    const next=provider();
    next.requestTileGeometry=async()=>{throw Error('HTTP 503');};
    const {manager}=peer({createProvider:async()=>next});
    try{
        await manager.retry();
        await assert.rejects(manager.sample(p=>p.requestTileGeometry(8,9,10)),/503/);
        assert.equal(manager.hasWarning,false);
        await assert.rejects(next.requestTileGeometry(8,9,10,{state:4}),/503/);
        assert.equal(manager.hasWarning,false);
    }finally{manager.dispose();}
});

test('abandoned tile warnings expire and re-entering the tile starts a fresh retry budget',async()=>{
    const {manager}=peer({warningRetentionMs:40});
    try{
        await manager.retry();const event=manager.provider.errorEvent;
        const key={x:1,y:2,level:3};
        assert.equal(event.fail(key).retry,true);assert.equal(event.fail(key).retry,true);
        assert.equal(event.fail(key).retry,false);assert.equal(manager.hasWarning,true);
        await until(()=>!manager.hasWarning);
        assert.equal(event.fail(key).retry,true);assert.equal(manager.hasWarning,false);
        assert.equal(manager.status().state,'ready');
    }finally{manager.dispose();}
});

test('startup and rendering warning diagnostics identify tile and failure category without leaking provider messages',async()=>{
 const notices=[];const {manager}=peer({onWarning:(active,details)=>notices.push({active,details})});
 try{
  await manager.initialize();const e=manager.provider.errorEvent;
  const tile={x:1,y:2,level:3,message:'private request URL'};
  e.fail(tile);e.fail(tile);e.fail(tile);
  assert.deepEqual(manager.warningDetails(),[{tile:'3/1/2',category:'providerError',attempts:3}]);
  assert.deepEqual(notices[0],{active:true,details:manager.warningDetails()});
  assert.ok(!JSON.stringify(notices).includes('private'));
  await manager.provider.requestTileGeometry(1,2,3);
  assert.equal(manager.hasWarning,false);assert.deepEqual(manager.warningDetails(),[]);
 }finally{manager.dispose();}
});

test('terrain request timings are opt-in, separated and discarded when disabled',async()=>{
    const next=provider();const {manager}=peer({createProvider:async()=>next});
    try{
        await manager.initialize();await next.requestTileGeometry(0,0,1);
        assert.equal(manager.requestStats(),null);
        manager.setDiagnosticsEnabled(true);
        await next.requestTileGeometry(0,0,1,{});await next.requestTileGeometry(0,0,1);
        await next.requestTileGeometry(0,0,1,{fpvLiveTerrain:true});
        let s=manager.requestStats();assert.equal(s.render.count,1);assert.equal(s.sample.count,2);
        assert.equal(s.render.active,0);assert.ok(s.render.meanMs>=0);
        manager.setDiagnosticsEnabled(true);assert.equal(manager.requestStats().sample.count,2);
        manager.setDiagnosticsEnabled(false);await next.requestTileGeometry(1,1,1);
        assert.equal(manager.requestStats(),null);
        manager.setDiagnosticsEnabled(true);assert.equal(manager.requestStats().sample.count,0);
    }finally{manager.dispose();}
});

test('terrain diagnostics distinguish validated root cache hits and scheduler deferrals',async()=>{
    const next=globalProvider((x,y,level)=>level===0?Promise.resolve({}):undefined);
    const {manager}=peer({createProvider:async()=>next,probe:probeRootTiles});
    try{
        await manager.initialize();manager.setDiagnosticsEnabled(true);
        await next.requestTileGeometry(0,0,0,{});
        assert.equal(next.requestTileGeometry(1,0,1,{}),undefined);
        const stats=manager.requestStats();assert.equal(stats.render.rootCacheHits,1);
        assert.equal(stats.render.deferred,1);assert.equal(stats.render.count,0);
    }finally{manager.dispose();}
});

test('terrain warnings distinguish definitive missing tiles from transient provider failures and sanitized offline misses',async()=>{
 const {manager}=peer();
 try{
  await manager.initialize();const e=manager.provider.errorEvent;
  assert.equal(e.fail({x:1,y:2,level:3,error:{statusCode:404}}).retry,false);
  assert.deepEqual(manager.warningDetails(),[{tile:'3/1/2',category:'notFound',attempts:1}]);
  const offline={x:2,y:2,level:3,error:{statusCode:404,responseHeaders:{'X-Fpv-Map-Error':'cacheMiss'}}};
  assert.equal(e.fail(offline).retry,false);assert.ok(manager.warningDetails().some(x=>x.category==='cacheMiss'));
  const temporary={x:3,y:2,level:3,error:{statusCode:503,responseHeaders:{'x-fpv-map-error':'networkUnavailable'}}};
  assert.equal(e.fail(temporary).retry,true);assert.equal(e.fail(temporary).retry,true);assert.equal(e.fail(temporary).retry,false);
  assert.ok(manager.warningDetails().some(x=>x.category==='networkUnavailable'&&x.attempts===3));
 }finally{manager.dispose();}
});

test('render re-admissions exclude samples and reset history when recording stops',async()=>{
    const next=provider();const {manager}=peer({createProvider:async()=>next});
    try{
        await manager.initialize();manager.setDiagnosticsEnabled(true);
        await next.requestTileGeometry(0,0,1,{fpvLiveTerrain:true});
        await next.requestTileGeometry(0,0,1,{});
        assert.equal(manager.requestStats().render.repeatedAdmissions,0);
        await next.requestTileGeometry(0,0,1,{});
        assert.equal(manager.requestStats().render.repeatedAdmissions,1);
        manager.setDiagnosticsEnabled(false);manager.setDiagnosticsEnabled(true);
        await next.requestTileGeometry(0,0,1,{});
        assert.equal(manager.requestStats().render.repeatedAdmissions,0);
    }finally{manager.dispose();}
});
