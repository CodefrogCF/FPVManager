'use strict';
// CPU replay of the actual provider fixtures; no GPU or network. A worker is
// reused, exactly as in the experimental viewer. Run with --expose-gc for the
// optional after-GC heap/RSS measurements (not peak WASM or GPU memory).
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'test/fixtures/vertical_reference/meshes');
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
const gridBytes=fs.readFileSync(path.join(root,'assets/geo/chgeo2004_ln02.bin'));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
if(digest(gridBytes)!==manifest.gridSha256)throw Error('Unexpected reference grid');
const grid=V.swissHeightGrid(gridBytes.buffer.slice(gridBytes.byteOffset,gridBytes.byteOffset+gridBytes.byteLength));
(async()=>{
    const rounds=Number(process.argv[2]??3);if(!Number.isSafeInteger(rounds)||rounds<1||rounds>10)throw Error('Specify 1–10 rounds');
    const rows=[];for(let round=0;round<rounds;round++)for(const header of manifest.files){
        const source=fs.readFileSync(path.join(dir,header.file));if(digest(source)!==header.sha256)throw Error('Source evidence changed');
        global.gc?.();const before=process.memoryUsage(),start=performance.now();let decodedAt,decoded;
        const result=await V.correctStructureB3dm(C,grid,source.buffer,source.byteOffset,header,{upAxis:header.gltfUpAxis,yieldTask:()=>Promise.resolve(),onDecoded:info=>{decodedAt=performance.now();decoded=info;}});
        const end=performance.now();global.gc?.();const after=process.memoryUsage();
        rows.push({round:round+1,file:header.file,sourceBytes:source.length,outputBytes:result.buffer.byteLength,sourceVertices:decoded.vertices,vertices:result.vertices,sourceTriangles:decoded.triangles,triangles:result.triangles,maxBoundM:result.maxBoundM,maxEncodingM:result.maxEncodingM,decodeWallMs:decodedAt-start,transformWallMs:end-decodedAt,totalWallMs:end-start,heapDeltaMiB:(after.heapUsed-before.heapUsed)/1048576,rssDeltaMiB:(after.rss-before.rss)/1048576,outputSha256:digest(Buffer.from(result.buffer))});
    }
    console.log(JSON.stringify({cesium:C.VERSION,gridSha256:manifest.gridSha256,rounds,node:process.version,gcExposed:!!global.gc,method:'offline CPU replay; derived fixture bounds, no live headers or GPU; round 1 includes worker initialization',rows},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
