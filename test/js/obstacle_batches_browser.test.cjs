'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {browser,runPage}=require('./support/scenery_browser.cjs'),repo=path.resolve(__dirname,'../..');
test('real Cesium obstacle batches render, preserve individual picking and release resources',
    {skip:browser?false:'Install Chromium or set FPV_CHROME',timeout:120000},async()=>{
    const server=http.createServer((req,res)=>{
        const name=new URL(req.url,'http://localhost').pathname;
        const root=name.startsWith('/test/web/')?repo:path.join(repo,'web');
        const file=path.resolve(root,'.'+decodeURIComponent(name));
        if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
        fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}
            res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.json')?'application/json':name.endsWith('.wasm')?'application/wasm':name.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);});
    });
    try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
        const result=await runPage('http://127.0.0.1:'+server.address().port+'/test/web/obstacle_batches_smoke.html',{timeoutMs:45000});
        assert.equal(result.status,'pass',JSON.stringify(result));assert.equal(result.checks.length,10);
    }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));}
});
