'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {browser,runPage}=require('./support/scenery_browser.cjs'),repo=path.resolve(__dirname,'../..');
const {manifest,root,fixtureDocument}=require('./support/structure_draco_fixture.cjs');
const fixturePaths=new Map();
for(const entry of manifest.files){
    fixturePaths.set(root+'fixture-'+entry.file+'.json',{type:'application/json',bytes:Buffer.from(JSON.stringify(fixtureDocument(entry)))});
    fixturePaths.set(root+entry.uri,{type:'application/octet-stream',bytes:fs.readFileSync(path.join(repo,'test/fixtures/vertical_reference/meshes',entry.file))});
}

test('real Cesium browser worker decodes, imports and ray-picks all three native corrected Draco meshes',{skip:browser?false:'Install Chromium or set FPV_CHROME',timeout:180000},async()=>{
    const server=http.createServer((req,res)=>{
        const name=new URL(req.url,'http://localhost').pathname;
        if(name.startsWith('/native-draco/')){
            const fixture=fixturePaths.get(name.slice('/native-draco'.length));
            if(!fixture){res.writeHead(404).end();return;}
            res.setHeader('Content-Type',fixture.type);res.setHeader('Cache-Control','no-store');res.end(fixture.bytes);return;
        }
        const root=name.startsWith('/test/')||name.startsWith('/assets/')?repo:path.join(repo,'web');
        const file=path.resolve(root,'.'+decodeURIComponent(name));
        if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
        fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.json')?'application/json':name.endsWith('.wasm')?'application/wasm':name.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);});
    });
    try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
        const result=await runPage('http://127.0.0.1:'+server.address().port+'/test/web/structure_draco_smoke.html',{timeoutMs:120000});
        assert.equal(result.status,'pass',JSON.stringify(result));assert.equal(result.metrics.length,3);assert.ok(result.checks.length>=99);assert.equal(result.checks.filter(x=>x.endsWith("validated resident CPU geometry")).length,3);assert.equal(result.checks.filter(x=>x.endsWith("native CPU resources released")).length,3);assert.equal(result.checks.filter(x=>x.endsWith("native CPU shadow contact")).length,3);assert.equal(result.checks.filter(x=>x.endsWith('deferred native collision contact')).length,3);assert.equal(result.checks.filter(x=>x.endsWith('sustained native collision contact')).length,3);assert.equal(result.checks.filter(x=>x.endsWith('native contact reverse escape')).length,3);assert.equal(result.checks.filter(x=>x.endsWith('native contact reset')).length,3);assert.equal(result.headerMetrics.length,1);assert.ok(result.checks.includes('header CPU shadow contact'));console.log(JSON.stringify({vertex:result.metrics,header:result.headerMetrics}));
    }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));}
});
