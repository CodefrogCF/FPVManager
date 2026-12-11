/* Synthetic Zürich header/LOD stress; never claims native geometry or FPS. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{performance}=require('node:perf_hooks');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js'),L=require('../../web/features/scene/scene_tile_loading.js');
const mode=process.argv[2]??'preserve';if(!['partition','coarse','preserve'].includes(mode))throw Error('Expected partition, coarse or preserve');
const n=Number(process.argv[3]??128);if(!Number.isInteger(n)||n<16||n>256||n%16)throw Error('Expected multiple of 16 in 16–256');
const b=fs.readFileSync(path.join(__dirname,'../../assets/geo/chgeo2004_ln02.bin')),grid=V.swissHeightGrid(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
const base='https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/fixture.json';
const lon=8.52,lat=47.36,step=.04/n;
const region=(x,y,w)=>[lon+x*step,lat+y*step,lon+(x+w)*step,lat+(y+w)*step].map(C.Math.toRadians).concat(400,520);
const root={boundingVolume:{region:region(0,0,n)},geometricError:120,refine:'REPLACE',children:[]};
for(let y=0;y<n;y+=16)for(let x=0;x<n;x+=16){const child={boundingVolume:{region:region(x,y,16)},geometricError:24,children:[]};
    for(let j=y;j<y+16;j++)for(let i=x;i<x+16;i++)child.children.push({boundingVolume:{region:region(i,j,1)},geometricError:0,content:{uri:`${i}/${j}.b3dm`}});
    root.children.push(child);}
const source={asset:{version:'1.0'},geometricError:120,root};
(async()=>{
    global.gc?.();const startMemory=process.memoryUsage(),begin=performance.now(),exp=V.createBuildingExperiment(C,grid,{nationwide:true});
    const fixed=exp.rewrite(source,C.Matrix4.IDENTITY,base),rewriteMs=performance.now()-begin;
    if(exp.stats.corrected!==n*n)throw Error('Unexpected uncorrected synthetic tile');
    const fragments=[];let bytes=0;const t=performance.now(),result=await L.partition(fixed,base,{maxNodes:mode==='preserve'?300001:mode==='coarse'?512:64,makeUrl:data=>{const buffer=Buffer.from(JSON.stringify(data));bytes+=buffer.length;fragments.push(buffer);return `fpv-scene-fragment://local/${fragments.length}.json`;}}),prepareMs=performance.now()-t;
    const tileset=new C.Cesium3DTileset({});const c=performance.now();tileset._root=tileset.loadTileset(new C.Resource(base),result);const constructMs=performance.now()-c;
    global.gc?.();const memory=process.memoryUsage();
    console.log(JSON.stringify({mode,syntheticContent:n*n,headers:exp.stats.visitedHeaders,rewriteMs,prepareMs,constructMs,fragments:fragments.length,fragmentBytes:bytes,heapDeltaMiB:(memory.heapUsed-startMemory.heapUsed)/1048576,rssDeltaMiB:(memory.rss-startMemory.rss)/1048576,note:'Synthetic header preparation and initial Cesium construction only; no live mesh loads, GPU or FPS. Partitioned descendants are not yet constructed.'},null,2));tileset.destroy();
})().catch(e=>{console.error(e);process.exitCode=1;});
