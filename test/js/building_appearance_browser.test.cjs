'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {browser,runPage}=require('./support/scenery_browser.cjs');
const repo=path.resolve(__dirname,'../..');
test('real Cesium building materials preserve textured pixels and restore original appearance',
 {skip:browser?false:'Install Chromium or set FPV_CHROME',timeout:120000},async()=>{
 const host=http.createServer((req,res)=>{
  const file=path.resolve(repo,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(!file.startsWith(repo+path.sep)){res.writeHead(403).end();return;}
  fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);});
 });
 try{await new Promise(r=>host.listen(0,'127.0.0.1',r));
  const result=await runPage('http://127.0.0.1:'+host.address().port+'/test/web/building_appearance_smoke.html');
  assert.equal(result.status,'pass',JSON.stringify(result));assert.equal(result.checks.length,9);
  console.log('Building appearance browser:',JSON.stringify(result));
 }finally{host.closeAllConnections();await new Promise(r=>host.close(r));}
});
