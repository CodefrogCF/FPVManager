'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {browser,runPage}=require('./support/scenery_browser.cjs'),repo=path.resolve(__dirname,'../..');
const {fixture,pose,metrics}=require('../../web/features/scene/fixed_renderer_benchmark.js');
test('reference plan and metrics depend on frame index, not clock or device',()=>{
    assert.equal(fixture.measuredFrames,180);assert.deepEqual(pose(33),pose(33));assert.notDeepEqual(pose(0),pose(179));
    assert.deepEqual(metrics([1,2,3,4]),{frames:4,totalRenderMs:10,throughputFps:400,medianRenderMs:2.5,p95RenderMs:4,maxRenderMs:4});
});
test('pinned Cesium renders complete fixed 720p workload and releases its canvas',{skip:!browser,timeout:180000},async()=>{
    const server=http.createServer((req,res)=>{
        const name=new URL(req.url,'http://localhost').pathname,base=name.startsWith('/test/')?repo:path.join(repo,'web'),file=path.resolve(base,'.'+decodeURIComponent(name));
        if(!file.startsWith(base+path.sep)){res.writeHead(403).end();return;}
        fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);});
    });
    try{
        await new Promise(r=>server.listen(0,'127.0.0.1',r));
        const report=await runPage('http://127.0.0.1:'+server.address().port+'/test/web/fixed_renderer_benchmark_smoke.html',{timeoutMs:120000});
        assert.equal(report.status,'pass',JSON.stringify(report));const q=report.result;
        assert.deepEqual(q.raster,{width:1280,height:720,msaa:1,webgl2:true});
        assert.equal(q.fixture.id,fixture.id);assert.equal(q.frames,180);assert.equal(q.frameRenderMs.length,180);assert.equal(q.blocks.length,9);
        assert.ok(q.commands.min>0);assert.ok(q.throughputFps>0);assert.ok(q.fixture.geometryCounts.boxes>2000);
    }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('fixed scene builds the same geometric workload with actual pinned Cesium constructors',()=>{
    const vm=require('node:vm');
    const scope={console,setTimeout,clearTimeout,URL,TextDecoder,TextEncoder,atob,btoa,TransformStream,ReadableStream,WritableStream,AbortController,Blob};scope.global=scope;
    const C=vm.runInNewContext(fs.readFileSync(path.join(repo,'web/cesium/Cesium.js'),'utf8')+';Cesium',scope);
    const {createFixture}=require('../../web/features/scene/fixed_renderer_benchmark.js');
    const enu=C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(7.5,46.95,600));
    const a=[],b=[];
    const one=createFixture(C,{primitives:{add:x=>a.push(x)}},enu);
    const two=createFixture(C,{primitives:{add:x=>b.push(x)}},enu);
    assert.deepEqual(one,two);assert.equal(one.boxes,2413);assert.equal(one.groups,18);
    assert.equal(a.length,b.length);assert.equal(a[0].geometryInstances[0].geometry.indices.length,48*48*6);
});
