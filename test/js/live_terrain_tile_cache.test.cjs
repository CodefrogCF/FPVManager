'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../../web/features/signal/live_terrain_tile_cache.js');

test('default tile timers preserve browser Window receiver semantics without unnecessary fallback',async()=>{
    const nativeSet=globalThis.setTimeout,nativeClear=globalThis.clearTimeout;
    let started=0,cleared=0,fallback=0,cache;
    globalThis.setTimeout=function(fn,ms){'use strict';
        if(this!==undefined&&this!==globalThis)throw TypeError('Illegal invocation');
        started++;return Reflect.apply(nativeSet,globalThis,arguments);
    };
    globalThis.clearTimeout=function(id){'use strict';
        if(this!==undefined&&this!==globalThis)throw TypeError('Illegal invocation');
        cleared++;return Reflect.apply(nativeClear,globalThis,arguments);
    };
    try{
        const C={sampleTerrainMostDetailed:async(_,positions)=>{fallback++;return positions.map(p=>({...p,height:999}));}};
        const provider={availability:{computeMaximumLevelAtPosition:()=>17},
            tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},
            requestTileGeometry:()=>Promise.resolve({interpolateHeight:()=>700})};
        cache=create({C});
        const result=await cache.sample(provider,[{longitude:.1,latitude:.1}],new AbortController().signal);
        assert.equal(result[0].height,700);
        assert.equal(fallback,0,'valid detailed terrain must not fall back because a timer host method was rebound');
        assert.ok(started>0);assert.ok(cleared>0);
    }finally{
        globalThis.setTimeout=nativeSet;globalThis.clearTimeout=nativeClear;
        cache?.reset();
    }
});

function fixture(){
    let calls=0,now=0,highest=7,denied=false,broken=false,interpolationCalls=0;
    const pending=[];
    const C={sampleTerrainMostDetailed:async(_,points)=>points.map(p=>({...p,height:999}))};
    const provider={
        availability:{computeMaximumLevelAtPosition:()=>highest},
        tilingScheme:{
            positionToTileXY:p=>({x:Math.floor(p.longitude),y:Math.floor(p.latitude)}),
            tileXYToRectangle:(x,y)=>({x,y})},
        requestTileGeometry(x,y,level){
            calls++;
            if(denied)return undefined;
            if(broken)return Promise.resolve({interpolateHeight:()=>undefined});
            return Promise.resolve({interpolateHeight:(rectangle,lon,lat)=>{
                interpolationCalls++;
                assert.equal(rectangle.x,x);
                return level*100+Math.floor(lon)+lat;
            }});
        }
    };
    return {C,provider,cache:create({C,clock:()=>now,capacity:2,ttlMs:2000}),
        get calls(){return calls;},get interpolations(){return interpolationCalls;},
        tick(ms){now+=ms;},set level(v){highest=v;},set denied(v){denied=v;},set broken(v){broken=v;},pending};
}
const point=(x,y)=>({longitude:x,latitude:y});
const controller=()=>new AbortController();

test('highest-available tile is reused for DIFFERENT moving-ray coordinates, without lowering the requested level',async()=>{
    const f=fixture(),abort=controller();
    const first=await f.cache.sample(f.provider,[point(8.11,46.7),point(8.14,46.8)],abort.signal);
    assert.deepEqual(first.map(p=>p.height),[754.7,754.8]);
    assert.equal(f.calls,1,'one request for two positions on the same terrain tile');
    const second=await f.cache.sample(f.provider,[point(8.18,46.2)],abort.signal);
    assert.deepEqual(second.map(p=>p.height),[754.2]);
    assert.equal(f.calls,1,'no network request for new coordinates covered by the decoded tile');
    assert.equal(f.interpolations,3,'fresh positions are interpolated from the detailed mesh, not a coarse approximation');
    f.level=8;
    const higher=await f.cache.sample(f.provider,[point(8.18,46.2)],abort.signal);
    assert.deepEqual(higher.map(p=>p.height),[854.2]);
    assert.equal(f.calls,2,'availability improvement must invalidate lower LOD for that coordinate');
});

test('bounding and expiry evict tile geometry; provider changes cannot reuse old heights',async()=>{
    const f=fixture(),signal=controller().signal;
    await f.cache.sample(f.provider,[point(0.1,1.1)],signal);
    await f.cache.sample(f.provider,[point(1.1,1.1)],signal);
    assert.equal(f.cache.cachedTiles,2);
    await f.cache.sample(f.provider,[point(2.1,1.1)],signal);
    assert.equal(f.cache.cachedTiles,2);
    await f.cache.sample(f.provider,[point(0.1,1.1)],signal);
    assert.equal(f.calls,4,'LRU evicts the oldest tile');
    f.tick(2000);
    await f.cache.sample(f.provider,[point(0.2,1.2)],signal);
    assert.equal(f.calls,5,'stale terrain tile is fetched anew');
    f.cache.reset();
    assert.equal(f.cache.cachedTiles,0);
    await f.cache.sample(f.provider,[point(0.2,1.2)],signal);
    assert.equal(f.calls,6);
});

test('fallback always uses Cesium most-detailed sampling when tile API is unavailable or level unknown',async()=>{
    const f=fixture(),signal=controller().signal;
    f.level=0;
    assert.equal((await f.cache.sample(f.provider,[point(8,46)],signal))[0].height,999);
    assert.equal(f.calls,0);
    f.level=7;
    const unavailable={availability:{},requestTileGeometry() {throw Error('should not be called');}};
    assert.equal((await f.cache.sample(unavailable,[point(8,46)],signal))[0].height,999);
    f.broken=true;
    assert.equal((await f.cache.sample(f.provider,[point(8,46)],signal))[0].height,999,
        'invalid tile interpolation cannot assert a terrain height');
    f.cache.reset();f.broken=false;f.denied=true;
    assert.equal((await f.cache.sample(f.provider,[point(8,46)],signal))[0].height,999,
        'Cesium scheduler overload falls back rather than fabricating a clear link');
});

test('aborted result is not returned; an unchanged provider can finish warming its in-memory tile',async()=>{
    const f=fixture();
    let finish;
    f.provider.requestTileGeometry=()=>new Promise(r=>{finish=r;});
    const abort=controller();
    const pending=f.cache.sample(f.provider,[point(8.2,46.2)],abort.signal);
    // Allow the tile request to start.
    await Promise.resolve();
    abort.abort();
    finish({interpolateHeight:()=>500});
    await assert.rejects(pending,/abort/i);
    const second=await f.cache.sample(f.provider,[point(8.4,46.3)],controller().signal);
    assert.equal(second[0].height,500,
        'terrain remains usable when a previous command timed out; no stale assessment was emitted');
});

test('terrain generation change rejects an unfinished old tile and does not contaminate new provider cache',async()=>{
    const f=fixture();
    let finish;
    f.provider.requestTileGeometry=()=>new Promise(r=>{finish=r;});
    const stale=f.cache.sample(f.provider,[point(8.2,46.2)],controller().signal);
    await Promise.resolve();
    f.cache.reset();
    finish({interpolateHeight:()=>500});
    await assert.rejects(stale,/changed/);
    assert.equal(f.cache.cachedTiles,0);
});

test('moving rays crossing 7 km retain highest-detail tile reuse instead of whole-ray native sampling',async()=>{
    const width=0.000015, calls=new Map();
    let native=0;
    const C={sampleTerrainMostDetailed:async()=>{native++;throw Error('unexpected native bulk request');}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:p=>({x:Math.floor(p.longitude/width),y:0}),tileXYToRectangle:x=>({x})},
        requestTileGeometry(x){calls.set(x,(calls.get(x)??0)+1);return Promise.resolve({interpolateHeight:()=>x+100});}};
    const cache=create({C,capacity:256,clock:()=>0});cache.setStation({longitude:0,latitude:0});
    const ray=n=>Array.from({length:n},(_,i)=>point((i+.2)*width,0));
    const before=await cache.sample(provider,ray(72),controller().signal);
    assert.equal(before.length,72); // about 6.8 km
    const after=await cache.sample(provider,ray(106),controller().signal); // about 10 km
    assert.equal(after.length,106);assert.deepEqual(after.slice(0,72).map(p=>p.height),before.map(p=>p.height));
    assert.equal(native,0);assert.equal(calls.size,106);assert.ok([...calls.values()].every(n=>n===1));
    const moved=await cache.sample(provider,ray(106).map(p=>point(p.longitude+width*.1,p.latitude)),controller().signal);
    assert.deepEqual(moved.map(p=>p.height),after.map(p=>p.height));
    assert.equal(calls.size,106);assert.ok([...calls.values()].every(n=>n===1));
    assert.ok(cache.diagnostics().tileCacheHits>=178);
});

test('3 km moving corridor reuses warm tiles instead of rereading entire scan when tiles exceed RAM budget',async()=>{
    const C={sampleTerrainMostDetailed:async()=>{throw Error('unexpected whole-ray fallback');}};
    let calls=0;
    const width=.0000028; // ~18 m east-west at the equator; 192 tiles cover ~3.4 km
    const provider={
        availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{
            positionToTileXY:p=>({x:Math.round(p.longitude/width),y:0}),
            tileXYToRectangle:x=>({x})
        },
        requestTileGeometry(x){
            calls++;
            return Promise.resolve({interpolateHeight:()=>x+100});
        }
    };
    const cache=create({C,capacity:96,clock:()=>0});
    const first=Array.from({length:192},(_,i)=>point(i*width,0));
    const initial=await cache.sample(provider,first,controller().signal);
    assert.equal(initial.length,192);
    assert.equal(calls,192);
    assert.equal(cache.cachedTiles,96);
    const second=first.map(p=>point(p.longitude+.0000000001,0));
    const again=await cache.sample(provider,second,controller().signal);
    assert.deepEqual(again.map(p=>p.height),initial.map(p=>p.height));
    assert.equal(calls,288,'only 96 cold tiles were downloaded on the second pass, not all 192');
});

test('one missing high-detail tile falls back only for its own positions, retaining decoded heights from neighbors',async()=>{
    const fallbackSizes=[];
    let requested=0;
    const C={sampleTerrainMostDetailed:async(_,positions)=>{
        fallbackSizes.push(positions.length);
        return positions.map(p=>({...p,height:999}));
    }};
    const provider={
        availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{
            positionToTileXY:p=>({x:Math.floor(p.longitude*1e6),y:0}),
            tileXYToRectangle:x=>({x})
        },
        requestTileGeometry(x){
            requested++;
            return Promise.resolve({interpolateHeight:()=>x===1?undefined:x+100});
        }
    };
    const cache=create({C,clock:()=>0});
    const pts=[point(.1e-6,0),point(1.1e-6,0),point(1.2e-6,0),point(2.1e-6,0)];
    const first=await cache.sample(provider,pts,controller().signal);
    assert.deepEqual(first.map(p=>p.height),[100,999,999,102]);
    assert.deepEqual(fallbackSizes,[2], 'no full-profile fallback when a single tile is unreadable');
    assert.equal(requested,3);
    const second=await cache.sample(provider,[point(.2e-6,0),point(2.2e-6,0)],controller().signal);
    assert.deepEqual(second.map(p=>p.height),[100,102]);
    assert.equal(requested,3,'the unaffected tiles remained cached');
});

test('new higher-detail availability is verified only for affected tile groups',async()=>{
    const fallbackSizes=[];
    let levelChanged=false;
    const C={sampleTerrainMostDetailed:async(_,positions)=>{
        fallbackSizes.push(positions.length);
        return positions.map(p=>({...p,height:900}));
    }};
    const provider={
        availability:{computeMaximumLevelAtPosition:p=>(levelChanged&&p.longitude>=1e-6)?18:17},
        tilingScheme:{positionToTileXY:p=>({x:Math.floor(p.longitude*1e6),y:0}),tileXYToRectangle:x=>({x})},
        requestTileGeometry(x){
            if(x===1)levelChanged=true;
            return Promise.resolve({interpolateHeight:()=>100+x});
        }
    };
    const cache=create({C,clock:()=>0});
    const result=await cache.sample(provider,[point(.1e-6,0),point(1.1e-6,0),point(2.1e-6,0)],controller().signal);
    assert.deepEqual(result.map(p=>p.height),[100,900,900]);
    assert.deepEqual(fallbackSizes,[2]);
});

test('non-finite native fallback must not be promoted to a confirmed terrain profile',async()=>{
    const C={sampleTerrainMostDetailed:async(_,positions)=>positions.map(p=>({...p,height:undefined}))};
    const provider={
        availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry:()=>Promise.resolve({interpolateHeight:()=>undefined})
    };
    const cache=create({C,clock:()=>0});
    await assert.rejects(cache.sample(provider,[point(.1,.1)],controller().signal),/Incomplete detailed terrain fallback/);
});
function deterministicTimers(){
    let now=0,id=0;const pending=new Map();
    return {clock:()=>now,setTimeout(fn,ms){const key=++id;pending.set(key,{at:now+ms,fn});return key;},
        clearTimeout(key){pending.delete(key);},advance(ms){now+=ms;
            for(;;){const next=[...pending].filter(([,v])=>v.at<=now).sort((a,b)=>a[1].at-b[1].at)[0];
                if(!next)break;pending.delete(next[0]);next[1].fn();}},get size(){return pending.size;}};
}
const flushMicrotasks=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};

test('aborting one profile promptly stops worker launches and never starts a native fallback',async()=>{
    let requests=0,fallback=0;const finish=[];
    const C={sampleTerrainMostDetailed:async(_,points)=>{fallback++;return points.map(p=>({...p,height:900}));}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:p=>({x:Math.floor(p.longitude*1e6),y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry(){requests++;return new Promise(resolve=>finish.push(resolve));}};
    const cache=create({C}),abort=controller();
    const pending=cache.sample(provider,Array.from({length:12},(_,i)=>point(i*1e-6,0)),abort.signal);
    assert.equal(requests,4,'four existing workers may warm shared terrain');
    abort.abort();await assert.rejects(pending,/abort|cancelled/i);
    assert.equal(requests,4,'eight queued groups must not start after cancellation');assert.equal(fallback,0);
    for(const resolve of finish)resolve({interpolateHeight:()=>500});
    await flushMicrotasks();assert.equal(requests,4);assert.equal(cache.cachedTiles,4);
    const fresh=await cache.sample(provider,[point(.2e-6,0)],controller().signal);
    assert.equal(fresh[0].height,500,'completed same-provider work is reusable without stale observations');cache.reset();
});

test('independently bounded tile work is evicted after timeout and a later profile recovers',async()=>{
    const timers=deterministicTimers();let calls=0,finishOld;
    const C={sampleTerrainMostDetailed:async(_,positions)=>positions.map(p=>({...p,height:999}))};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry(){calls++;return calls===1?new Promise(resolve=>finishOld=resolve):Promise.resolve({interpolateHeight:()=>700});}};
    const cache=create({C,timers,clock:timers.clock,tileTimeoutMs:100});
    const first=cache.sample(provider,[point(.1,.1)],controller().signal);
    timers.advance(100);assert.equal((await first)[0].height,999,'only Cesium detailed fallback may replace a failed tile');
    assert.equal(cache.cachedTiles,0);assert.equal(cache.diagnostics().timeouts,1);
    const recovered=await cache.sample(provider,[point(.1,.1)],controller().signal);
    assert.equal(recovered[0].height,700);assert.equal(calls,2);assert.equal(cache.cachedTiles,1);
    finishOld({interpolateHeight:()=>100});await flushMicrotasks();
    assert.equal((await cache.sample(provider,[point(.11,.11)],controller().signal))[0].height,700);
    assert.equal(calls,2,'late timed-out tile never replaces the fresh tile');assert.equal(timers.size,0);cache.reset();
});

test('provider reset rejects waiting consumers before old I/O completes and cannot launch fallback work',async()=>{
    let finish,fallback=0;
    const C={sampleTerrainMostDetailed:async(_,positions)=>{fallback++;return positions.map(p=>({...p,height:900}));}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:()=>({x:0,y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry:()=>new Promise(resolve=>finish=resolve)};
    const cache=create({C}),stale=cache.sample(provider,[point(.1,.1)],controller().signal);
    cache.reset();await assert.rejects(stale,error=>error.category==='SUPERSEDED');
    assert.equal(fallback,0);assert.equal(cache.cachedTiles,0);
    finish({interpolateHeight:()=>100});await flushMicrotasks();assert.equal(cache.cachedTiles,0);
});

test('station tiles survive moving-ray eviction within the existing cache budget',async()=>{
    const width=.00001,station=point(0,0),calls=new Map();
    const C={sampleTerrainMostDetailed:async()=>{throw Error('unexpected fallback');}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},tilingScheme:{positionToTileXY:p=>({x:Math.round(p.longitude/width),y:0}),tileXYToRectangle:x=>({x})},requestTileGeometry(x){calls.set(x,(calls.get(x)??0)+1);return Promise.resolve({interpolateHeight:()=>x+100});}};
    const cache=create({C,capacity:8,clock:()=>0});cache.setStation(station);
    const ray=[point(0,0),point(width,0),...Array.from({length:12},(_,i)=>point((i+10)*width,0))];
    await cache.sample(provider,ray,controller().signal);
    assert.equal(cache.cachedTiles,8);assert.equal(cache.diagnostics().stationCachedTiles,2);
    const next=[point(.0000001,0),point(width+.0000001,0),...Array.from({length:12},(_,i)=>point((i+30)*width,0))];
    await cache.sample(provider,next,controller().signal);assert.equal(calls.get(0),1);assert.equal(calls.get(1),1);assert.equal(cache.cachedTiles,8);
    cache.setStation({longitude:1,latitude:0});assert.equal(cache.diagnostics().stationCachedTiles,0);
    cache.reset();assert.equal(cache.cachedTiles,0);
});

test('long ray retains station and corridor tiles and rechecks availability changes',async()=>{
    let calls=0,bulk=0,level=17;
    const C={sampleTerrainMostDetailed:async(_,points)=>{bulk++;return points.map(p=>({...p,height:999}));}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>level},tilingScheme:{positionToTileXY:p=>({x:Math.floor(p.longitude*100000),y:0}),tileXYToRectangle:()=>({})},requestTileGeometry(x,y,z){calls++;return Promise.resolve({interpolateHeight:()=>z===17?700:800});}};
    const cache=create({C});cache.setStation({longitude:0,latitude:0});
    const ray=[point(0,0),point(.002,0),point(.003,0)];
    assert.deepEqual((await cache.sample(provider,ray,controller().signal)).map(p=>p.height),[700,700,700]);
    assert.deepEqual((await cache.sample(provider,[point(.0000001,0),...ray.slice(1)],controller().signal)).map(p=>p.height),[700,700,700]);
    assert.equal(calls,3);assert.equal(bulk,0);level=18;
    assert.deepEqual((await cache.sample(provider,ray,controller().signal)).map(p=>p.height),[800,800,800]);assert.equal(calls,6);assert.equal(bulk,0);
});

test('long range fallback batches only missing coordinates and checks availability after discovery',async()=>{
    const batchSizes=[];let finer=false;
    const points=Array.from({length:90},(_,i)=>point(i*.00004,0));
    const C={sampleTerrainMostDetailed:async(_,batch)=>{batchSizes.push(batch.length);finer=true;return batch.map(p=>({...p,height:900}));}};
    const provider={availability:{computeMaximumLevelAtPosition:p=>p.longitude===0?(finer?18:17):0},
        tilingScheme:{positionToTileXY:p=>({x:Math.round(p.longitude*1e6),y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry:()=>Promise.resolve({interpolateHeight:()=>700})};
    const cache=create({C});
    const result=await cache.sample(provider,points,controller().signal);
    assert.equal(result.length,90);assert.ok(result.every(p=>p.height===900));
    assert.deepEqual(batchSizes,[32,32,25,1]);
    assert.equal(cache.diagnostics().nativeFallbackBatches,4);
});

test('estimated cache byte budget evicts oversized decoded terrain working sets',async()=>{
    const C={sampleTerrainMostDetailed:async()=>{throw Error('unexpected fallback');}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:p=>({x:Math.round(p.longitude*1e6),y:0}),tileXYToRectangle:()=>({})},
        requestTileGeometry:()=>Promise.resolve({_indices:new Uint16Array(65536),interpolateHeight:()=>700})};
    const cache=create({C,capacity:256,maxEstimatedBytes:256*1024});
    const result=await cache.sample(provider,[point(0,0),point(.00001,0),point(.00002,0)],controller().signal);
    assert.equal(result.length,3);assert.ok(cache.diagnostics().estimatedBytes<=256*1024);
    assert.equal(cache.cachedTiles,1);assert.equal(cache.diagnostics().byteEvictions,2);
});

test('predictive warming is bounded and serves fresh exact interpolation without evicting foreground tiles',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:12,ttlMs:2000});
    const signal=controller().signal;
    await cache.sample(f.provider,[point(0.2,1.1)],signal);
    const count=await cache.prefetch(f.provider,[point(1.1,1.1),point(2.1,1.1),point(3.1,1.1)],signal);
    assert.equal(count,2);assert.equal(f.calls,3);
    assert.equal(cache.diagnostics().prefetchStored,2);
    assert.equal((await cache.sample(f.provider,[point(1.8,1.9)],signal))[0].height,702.9);
    assert.equal(f.calls,3);assert.equal(cache.diagnostics().prefetchHits,1);
    await cache.sample(f.provider,[point(.8,1.8)],signal);assert.equal(f.calls,3);
    f.level=8;assert.equal((await cache.sample(f.provider,[point(2.1,1.2)],signal))[0].height,803.2);
    assert.equal(f.calls,4,'prefetched lower-level geometry never satisfies a finer current request');
});

test('speculative cancellation cannot populate a changed provider cache or start native fallback',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:12});
    await cache.sample(f.provider,[point(.2,1.1)],controller().signal);
    let finish;
    f.provider.requestTileGeometry=()=>new Promise(r=>{finish=r;});
    const abort=controller(),pending=cache.prefetch(f.provider,[point(1.1,1.1)],abort.signal);
    await Promise.resolve();abort.abort();finish({interpolateHeight:()=>50});
    assert.equal(await pending,0);assert.equal(cache.cachedTiles,1);
    assert.equal(cache.diagnostics().prefetchCancelled,1);assert.equal(cache.diagnostics().nativeFallbackBatches,0);
    const other={...f.provider};assert.equal(await cache.prefetch(other,[point(2.1,1.1)],controller().signal),0);
    cache.reset();assert.equal(cache.cachedTiles,0);
});

test('foreground promotes matching in-flight predictive terrain request without duplicate I/O',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:12});
    await cache.sample(f.provider,[point(.2,1.1)],controller().signal);
    let finish,calls=0;
    f.provider.requestTileGeometry=()=>{calls++;return new Promise(r=>{finish=r;});};
    const speculative=cache.prefetch(f.provider,[point(1.1,1.1)],controller().signal);
    const foreground=cache.sample(f.provider,[point(1.8,1.9)],controller().signal);
    await Promise.resolve();finish({interpolateHeight:(_r,x,y)=>700+x+y});
    assert.ok(Math.abs((await foreground)[0].height-703.7)<1e-8);
    await speculative;assert.equal(calls,1);assert.equal(cache.diagnostics().prefetchPromotions,1);
});

test('foreground tile work survives resident LRU eviction and is shared by overlapping profiles',async()=>{
    const f=fixture(),pending=new Map();let calls=0;
    f.provider.requestTileGeometry=x=>{calls++;return new Promise(resolve=>pending.set(x,resolve));};
    const cache=create({C:f.C,capacity:1}),signal=controller().signal;
    const a=cache.sample(f.provider,[point(.1,0),point(1.1,0)],signal);
    await flushMicrotasks();assert.equal(calls,2);
    const b=cache.sample(f.provider,[point(.2,0)],signal);
    await flushMicrotasks();assert.equal(calls,2);assert.equal(cache.diagnostics().foregroundJoins,1);
    for(const [x,resolve] of pending)resolve({interpolateHeight:()=>100+x});
    assert.deepEqual((await a).map(p=>p.height),[100,101]);assert.equal((await b)[0].height,100);
    assert.equal(cache.diagnostics().foregroundActive,0);cache.reset();
});
test('overlapping moving profiles share a bounded foreground admission pool',async()=>{
    const f=fixture(),pending=new Map();
    f.provider.requestTileGeometry=x=>new Promise(resolve=>pending.set(x,resolve));
    const cache=create({C:f.C}),signal=controller().signal;
    const batches=[0,4,8].map(start=>cache.sample(f.provider,Array.from({length:4},(_,i)=>point(start+i+.1,0)),signal));
    await flushMicrotasks();assert.equal(pending.size,8);assert.ok(cache.diagnostics().foregroundWaits>0);
    for(const [x,resolve] of pending)resolve({interpolateHeight:()=>100+x});
    await Promise.all(batches.slice(0,2));await flushMicrotasks();assert.equal(pending.size,12);
    for(const [x,resolve] of pending)resolve({interpolateHeight:()=>100+x});
    assert.equal((await batches[2]).length,4);assert.equal(cache.diagnostics().foregroundPeak,8);assert.equal(cache.diagnostics().foregroundActive,0);cache.reset();
});

test('pending and failed foreground work does not evict decoded resident terrain',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:1}),signal=controller().signal;
    await cache.sample(f.provider,[point(.1,0)],signal);
    let reject;
    f.provider.requestTileGeometry=()=>new Promise((_,fail)=>{reject=fail;});
    const pending=cache.sample(f.provider,[point(1.1,0)],signal);
    await flushMicrotasks();
    assert.equal((await cache.sample(f.provider,[point(.2,0)],signal))[0].height,700);
    reject(Error('unavailable'));
    await pending;
    assert.equal((await cache.sample(f.provider,[point(.3,0)],signal))[0].height,700);
    assert.equal(cache.diagnostics().completedAdmissions,1);
    cache.reset();
});

test('real worker matches pinned Cesium quantized interpolation including shared edges',async()=>{
 const C=require('../../web/cesium/index.cjs');
 const {Worker}=require('node:worker_threads');
 const {createInterpolationWorker,interpolateQuantized}=require('../../web/features/signal/live_terrain_tile_cache.js');
 const rect=C.Rectangle.fromDegrees(8,46,8.01,46.01),vertices=new Uint16Array([0,32767,0,32767,0,0,32767,32767,1,12345,23456,32767]);
 // Repeated triangles create enough work for the off-thread admission threshold.
 const indices=new Uint16Array(6000);for(let i=0;i<indices.length;i+=6)indices.set([0,1,2,1,3,2],i);
 const box=C.OrientedBoundingBox.fromRectangle(rect,400,900,C.Ellipsoid.WGS84);
 const tile=new C.QuantizedMeshTerrainData({quantizedVertices:vertices,indices,minimumHeight:400,maximumHeight:900,
   boundingSphere:C.BoundingSphere.fromOrientedBoundingBox(box),orientedBoundingBox:box,horizonOcclusionPoint:new C.Cartesian3(1,1,1),
   westIndices:[0,2],southIndices:[0,1],eastIndices:[1,3],northIndices:[2,3],westSkirtHeight:10,southSkirtHeight:10,eastSkirtHeight:10,northSkirtHeight:10,childTileMask:15});
 const points=[];for(let i=0;i<=10;i++)for(let j=0;j<=10;j++)points.push({longitude:rect.west+rect.width*i/10,latitude:rect.south+rect.height*j/10});
 const coordinates=Float64Array.from(points.flatMap(p=>[p.longitude,p.latitude]));
 const expected=points.map(p=>tile.interpolateHeight(rect,p.longitude,p.latitude));
 const args={vertices,indices,min:400,max:900,rect,points:coordinates};
 assert.deepEqual([...interpolateQuantized(args)],expected);
 const factory=()=>{
   const w=new Worker(`const {parentPort,workerData}=require('node:worker_threads');global.FPVLiveTerrainTileCache=require(workerData.kernel);global.importScripts=()=>{};global.self={postMessage:(data,transfer)=>parentPort.postMessage(data,transfer)};require(workerData.entry);parentPort.on('message',data=>self.onmessage({data}));`,{eval:true,workerData:{kernel:require.resolve('../../web/features/signal/live_terrain_tile_cache.js'),entry:require.resolve('../../web/features/signal/live_terrain_interpolation_worker.js')}});
   const wrapper={postMessage:(...args)=>w.postMessage(...args),terminate:()=>w.terminate()};w.on('message',data=>wrapper.onmessage?.({data}));w.on('error',error=>wrapper.onerror?.(error));return wrapper;
 };
 const cheap=createInterpolationWorker({C,workerFactory:()=>{throw Error('must not dispatch cheap job');}});
 assert.equal(cheap.run(tile,rect,points),null);assert.equal(cheap.stats.workerCheapFallbacks,1);
 const worker=createInterpolationWorker({C,workerFactory:factory,minWork:1,maxMeshes:1,jobTimeoutMs:5000});
 try{
   assert.deepEqual([...await worker.run(tile,rect,points)],expected);
   assert.equal(worker.stats.workerCompleted,1);
   assert.equal(vertices.byteLength,24,'original tile buffers must not be detached');
   const record=()=>Object.freeze({fpvRfOnlyQuantized:true,_quantizedVertices:vertices.slice(),
       _indices:indices.slice(),_minimumHeight:400,_maximumHeight:900,
       interpolateHeight:C.QuantizedMeshTerrainData.prototype.interpolateHeight});
   const a=record(),b=record();
   assert.deepEqual([...await worker.run(a,rect,points)],expected);
   const copied=worker.stats.workerCopiedBytes;
   assert.deepEqual([...await worker.run(a,rect,points)],expected);
   assert.equal(worker.stats.workerCopiedBytes-copied,coordinates.byteLength);
   assert.equal(worker.stats.workerMeshHits,1);
   // Ordered eviction after a queued hit must not invalidate that hit.
   const queued=worker.run(a,rect,points),next=worker.run(b,rect,points);
   assert.deepEqual([...await queued],expected);assert.deepEqual([...await next],expected);
   assert.equal(worker.stats.workerMeshEntries,1);assert.equal(worker.stats.workerMeshEvictions,1);
   assert.deepEqual([...await worker.run(a,rect,points)],expected);
   assert.equal(worker.stats.workerMeshUploads,3);
   worker.reset();assert.equal(worker.stats.workerMeshEntries,0);assert.equal(worker.stats.workerMeshBytes,0);
   assert.deepEqual([...await worker.run(a,rect,points)],expected);
   assert.equal(worker.stats.workerMeshUploads,4);
   assert.equal(worker.stats.workerIndexedJobs,0,'full-span repetitions exceed the reference cap');
   const compact=record();
   compact._indices.fill(0,6);
   for(let i=0;i<2;i++)assert.deepEqual([...await worker.run(compact,rect,points)],expected);
   assert.equal(worker.stats.workerIndexedJobs,2);
   tile.interpolateHeight=()=>undefined;assert.equal(worker.run(tile,rect,points),null,'quarantine must not be bypassed');
 }finally{worker.reset();}
});

test('invalid worker reply clears resident mesh state and a later job reinstalls it',async()=>{
    const {createInterpolationWorker}=require('../../web/features/signal/live_terrain_tile_cache.js');
    const C={VERSION:'1.145.0',QuantizedMeshTerrainData:class{interpolateHeight(){return 10;}}};
    const tile=Object.freeze({fpvRfOnlyQuantized:true,_quantizedVertices:new Uint16Array(9),
        _indices:new Uint16Array([0,1,2]),_minimumHeight:0,_maximumHeight:10,
        interpolateHeight:C.QuantizedMeshTerrainData.prototype.interpolateHeight});
    let current,terminated=0;
    const worker=createInterpolationWorker({C,minWork:1,workerFactory:()=>current={
        postMessage(message){this.message=message;},terminate(){terminated++;}}});
    const rect={west:0,south:0,width:1,height:1},points=[{longitude:.1,latitude:.1}];
    try{
        const pending=worker.run(tile,rect,points);
        assert.equal(worker.stats.workerMeshEntries,1);
        current.onmessage({data:{id:current.message.id,error:'bad mesh'}});
        assert.equal(await pending,null);assert.equal(worker.stats.workerMeshEntries,0);assert.equal(terminated,1);
        const retry=worker.run(tile,rect,points);
        assert.ok(current.message.vertices instanceof Uint16Array);
        current.onmessage({data:{id:current.message.id,heights:new Float64Array([10]),computeMs:1}});
        assert.deepEqual([...await retry],[10]);assert.equal(worker.stats.workerMeshUploads,2);
    }finally{worker.reset();}
});

test('resident hits avoid pending request listeners and still respect abort and TTL',async()=>{
    const f=fixture(),a=controller(),points=[point(1,2)];
    await f.cache.sample(f.provider,points,a.signal);
    let subscriptions=0;
    const original=a.signal.addEventListener.bind(a.signal);
    a.signal.addEventListener=(...args)=>{subscriptions++;return original(...args);};
    await f.cache.sample(f.provider,points,a.signal);
    assert.equal(subscriptions,0);
    f.tick(2001);await f.cache.sample(f.provider,points,a.signal);
    assert.equal(f.calls,2);assert.ok(subscriptions>0);
    a.abort();await assert.rejects(f.cache.sample(f.provider,points,a.signal));
});

test('worker bands preserve exact heights, boundaries, overlaps, gaps and budget fallback',()=>{
    const {indexQuantized,interpolateQuantized}=require('../../web/features/signal/live_terrain_tile_cache.js');
    const x=[],y=[],h=[],tri=[],coords=[];
    for(let i=0;i<512;i++){
        const lo=i*64,hi=Math.min(32767,lo+64);
        for(const z of [i,30000]){
            tri.push(x.length,x.length+1,x.length+2);
            x.push(0,32767,0);y.push(lo,lo,hi);h.push(z,z+1,z+2);
        }
        coords.push(0,lo,100,lo+1,32767,hi,0,hi);
    }
    const vertices=new Uint16Array([...x,...y,...h]),indices=new Uint32Array(tri);
    const args={vertices,indices,rect:{west:0,south:0,width:32767,height:32767},min:-10,max:2000,points:new Float64Array(coords.slice(0,2048))};
    const index=indexQuantized(vertices,indices,65536);
    assert.ok(index);assert.equal(indexQuantized(vertices,indices,index.bytes-1),null);
    for(let i=0;i<coords.length;i+=2048){
        args.points=new Float64Array(coords.slice(i,i+2048));
        assert.deepEqual(interpolateQuantized({...args,index}),interpolateQuantized(args));
    }
});

test('small repeated Swiss RF queries reuse a bounded index without a worker',async()=>{
    const C=require('../../web/cesium/index.cjs');
    const rect=new C.Rectangle(0,0,1,1);
    const indices=new Uint16Array(1800);indices.set([0,1,2,1,3,2]);
    const v=new Uint16Array([0,32767,0,32767,0,0,32767,32767,0,10000,23000,32767]);
    const tile=Object.freeze({fpvRfOnlyQuantized:true,_indices:indices,_quantizedVertices:v,
        _uValues:v.subarray(0,4),_vValues:v.subarray(4,8),_heightValues:v.subarray(8),
        _minimumHeight:310,_maximumHeight:710,interpolateHeight:C.QuantizedMeshTerrainData.prototype.interpolateHeight});
    let current=tile,sampleOnly=false;
    const provider={availability:{computeMaximumLevelAtPosition:()=>12},
        tilingScheme:{positionToTileXY:()=>({x:1,y:2}),tileXYToRectangle:()=>rect},
        requestTileGeometry(x,y,level,request){sampleOnly=request.fpvLiveTerrainSampleOnly;return Promise.resolve(current);}};
    const cache=create({C,maxEstimatedBytes:131072});
    async function check(p){
        const expected=current.interpolateHeight(rect,p.longitude,p.latitude);
        assert.equal((await cache.sample(provider,[p],controller().signal))[0].height,expected);
    }
    await check(point(.3,.7));const before=cache.diagnostics().estimatedBytes;
    await check(point(.8,.7));assert.equal(cache.diagnostics().localIndexBuilds,0);
    await check(point(.1,.2));await check(point(1,1));
    const d=cache.diagnostics();
    assert.equal(sampleOnly,true);assert.equal(d.workerSupported,false);
    assert.equal(d.localIndexBuilds,1);assert.equal(d.localIndexedGroups,2);
    assert.ok(d.estimatedBytes>before&&d.estimatedBytes<=131072);
    cache.reset();assert.equal(cache.diagnostics().estimatedBytes,0);
    current=Object.freeze({...tile,interpolateHeight:()=>123});
    for(let i=0;i<5;i++)await check(point(.2,.8));
    assert.equal(cache.diagnostics().localIndexedGroups,2);
});

test('constrained motion prefetch admits only one exact tile per call',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:12,ttlMs:2000}),signal=controller().signal;
    await cache.sample(f.provider,[point(.2,1.1)],signal);
    assert.equal(await cache.prefetch(f.provider,[point(1.1,1.1),point(2.1,1.1)],signal,()=>true,1),1);
    assert.equal(f.calls,2);assert.equal(cache.diagnostics().motionPrefetchRequests,1);
    await cache.sample(f.provider,[point(1.2,1.1)],signal);
    assert.equal(cache.diagnostics().prefetchHits,1);
    assert.equal(f.calls,2);
});

test('pressure stops new speculation but retains a completed exact tile in free space',async()=>{
    const f=fixture(),cache=create({C:f.C,capacity:12}),signal=controller().signal;
    await cache.sample(f.provider,[point(.2,1.1)],signal);
    let allowed=true;
    const pending=cache.prefetch(f.provider,[point(1.1,1.1),point(2.1,1.1)],signal,()=>allowed);
    allowed=false;
    assert.equal(await pending,1);assert.equal(f.calls,2);
    assert.equal(cache.diagnostics().prefetchStoredAfterPressure,1);
    assert.equal((await cache.sample(f.provider,[point(1.8,1.9)],signal))[0].height,702.9);
    assert.equal(cache.diagnostics().prefetchHits,1);assert.equal(f.calls,2);
});

test('a stalled speculative tile cannot hold the live ray for two seconds or overwrite its result',async()=>{
    const f=fixture(),signal=controller().signal;
    let expire,finish,calls=0;
    const timers={setTimeout(fn,ms){if(ms===120)expire=fn;return ms;},clearTimeout(){}};
    const cache=create({C:f.C,capacity:12,timers,clock:()=>0});
    await cache.sample(f.provider,[point(.2,1.1)],signal);
    f.provider.requestTileGeometry=()=>++calls===1?new Promise(r=>{finish=r;}):Promise.resolve({interpolateHeight:()=>720});
    const pending=cache.prefetch(f.provider,[point(1.1,1.1)],signal);
    const live=cache.sample(f.provider,[point(1.8,1.9)],signal);
    await new Promise(resolve=>setImmediate(resolve));expire();
    assert.equal((await live)[0].height,720);
    finish({interpolateHeight:()=>999});assert.equal(await pending,0);
    assert.equal((await cache.sample(f.provider,[point(1.8,1.9)],signal))[0].height,720);
    assert.equal(calls,2);assert.equal(cache.diagnostics().prefetchPromotionTimeouts,1);
    assert.equal(cache.diagnostics().timeouts,0);
});

test('turning rays reuse demoted station tiles and respect the original TTL and byte limits',async()=>{
    let now=0,calls=0;
    const C={sampleTerrainMostDetailed:async()=>{throw Error('unexpected fallback');}};
    const provider={availability:{computeMaximumLevelAtPosition:()=>17},
        tilingScheme:{positionToTileXY:p=>({x:Math.round(p.longitude*1e6),y:Math.round(p.latitude*1e6)}),tileXYToRectangle:()=>({})},
        requestTileGeometry(x,y){calls++;return Promise.resolve({interpolateHeight:()=>500+x+y});}};
    const cache=create({C,capacity:256,clock:()=>now,ttlMs:2000});
    cache.setStation(point(0,0));
    const sweep=async()=>{
        for(let i=0;i<8;i++){
            const angle=i*Math.PI/4;
            const ray=Array.from({length:12},(_,j)=>point(5e-6*(j+1)*Math.cos(angle),5e-6*(j+1)*Math.sin(angle)));
            const heights=await cache.sample(provider,ray,controller().signal);
            assert.deepEqual(heights.map(p=>p.height),ray.map(p=>500+Math.round(p.longitude*1e6)+Math.round(p.latitude*1e6)));
        }
    };
    await sweep();assert.equal(calls,96);now=1500;await sweep();
    assert.equal(calls,96);assert.equal(cache.diagnostics().stationCachedTiles,32);
    assert.equal(cache.diagnostics().stationReuseHits,96);
    assert.equal(cache.diagnostics().estimatedBytes,96*65536);
    now=2001;await sweep();assert.equal(calls,192);
    assert.equal(cache.cachedTiles,96);assert.equal(cache.diagnostics().estimatedBytes,96*65536);
    cache.reset();assert.equal(cache.diagnostics().estimatedBytes,0);
});

test('predictive warming replaces an expired exact tile before the moving ray needs it',async()=>{
    const f=fixture();let now=0;
    const cache=create({C:f.C,capacity:12,ttlMs:2000,clock:()=>now});
    const p=point(.2,1.1),signal=controller().signal;
    await cache.sample(f.provider,[p],signal);
    now=1999;
    assert.equal(await cache.prefetch(f.provider,[p],signal),0);
    now=2000;
    assert.equal(await cache.prefetch(f.provider,[p],signal),1);
    assert.equal(cache.diagnostics().prefetchExpiredRefreshes,1);
    assert.equal(f.calls,2);
    assert.equal((await cache.sample(f.provider,[p],signal))[0].height,701.1);
    assert.equal(f.calls,2);
    assert.equal(cache.diagnostics().prefetchHits,1);
});


test('immutable sample-only decoded tiles have a distinct finite lifetime and mutable tiles retain short TTL',async()=>{
    const C=require('../../web/cesium/index.cjs'),rect=new C.Rectangle(0,0,1,1);
    const v=new Uint16Array([0,32767,0,0,0,32767,0,0,0]);
    const raw={fpvRfOnlyQuantized:true,_quantizedVertices:v,_uValues:v.subarray(0,3),_vValues:v.subarray(3,6),_heightValues:v.subarray(6),_indices:new Uint16Array([0,1,2]),_minimumHeight:10,_maximumHeight:10,interpolateHeight:C.QuantizedMeshTerrainData.prototype.interpolateHeight};
    let now=0,calls=0,tile=Object.freeze(raw);
    const provider={availability:{computeMaximumLevelAtPosition:()=>12},tilingScheme:{positionToTileXY:()=>({x:1,y:2}),tileXYToRectangle:()=>rect},requestTileGeometry(){calls++;return Promise.resolve(tile);}};
    const cache=create({C,clock:()=>now,ttlMs:1000,immutableTtlMs:5000}),signal=controller().signal,p=point(.1,.2);
    try{
        assert.equal((await cache.sample(provider,[p],signal))[0].height,10);
        now=1001;assert.equal(await cache.prefetch(provider,[p],signal),0);
        await cache.sample(provider,[p],signal);assert.equal(calls,1);
        now=5000;await cache.sample(provider,[p],signal);assert.equal(calls,2);
        await cache.sample({...provider},[p],signal);assert.equal(calls,3);
        cache.reset();tile={...raw};await cache.sample(provider,[p],signal);now+=1000;
        await cache.sample(provider,[p],signal);assert.equal(calls,5);
    }finally{cache.reset();}
});

test('pilot changes demote geometry without resetting expiry or reusing heights',async()=>{
    const f=fixture(),signal=controller().signal;let now=0;
    const cache=create({C:f.C,capacity:12,clock:()=>now,ttlMs:2000});
    cache.setStation(point(0,0));
    await cache.sample(f.provider,[point(.00001,.00001)],signal);
    assert.equal(cache.diagnostics().stationCachedTiles,1);
    const bytes=cache.diagnostics().estimatedBytes;
    now=1800;cache.setStation(null);cache.setStation(point(5,5));
    assert.equal(cache.diagnostics().stationCachedTiles,0);
    assert.equal(cache.diagnostics().estimatedBytes,bytes);
    assert.equal((await cache.sample(f.provider,[point(.00001,.00002)],signal))[0].height,700.00002);
    assert.equal(f.calls,1);assert.equal(cache.diagnostics().stationReuseHits,1);
    now=2000;await cache.sample(f.provider,[point(.00001,.00002)],signal);assert.equal(f.calls,2);
    cache.reset();assert.equal(cache.diagnostics().estimatedBytes,0);
});

test('a late promotion spends only its remaining wait budget and stale completion cannot replace foreground',async()=>{
    let now=0,finish,calls=0;
    const f=fixture(),signal=controller().signal,delays=[];
    const timers={setTimeout(fn,ms){delays.push(ms);return setTimeout(fn,ms);},clearTimeout};
    const cache=create({C:f.C,clock:()=>now,capacity:12,timers});
    await cache.sample(f.provider,[point(.2,1.1)],signal);
    f.provider.requestTileGeometry=()=>++calls===1?new Promise(r=>{finish=r;}):Promise.resolve({interpolateHeight:()=>800});
    const pending=cache.prefetch(f.provider,[point(1.1,1.1)],signal);
    now=115;
    assert.equal((await cache.sample(f.provider,[point(1.2,1.1)],signal))[0].height,800);
    assert.ok(delays.includes(5));assert.equal(cache.diagnostics().prefetchPromotionTimeouts,1);
    finish({interpolateHeight:()=>900});assert.equal(await pending,0);
    assert.equal((await cache.sample(f.provider,[point(1.2,1.1)],signal))[0].height,800);
});
