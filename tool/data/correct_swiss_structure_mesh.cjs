'use strict';
// Offline qualification of an individual captured source header with the same
// correction implementation and Cesium version used by the experimental viewer.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('../../web/cesium/index.cjs'),V=require('../../web/core/vertical_reference.js');
const root=path.resolve(__dirname,'../..'),limit=16*1024*1024;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const expectedGrid='533558782c5c30159264e1628de215a2446a9524f8e49af8deb8dcc83d370ae8';
const usage='node tool/data/correct_swiss_structure_mesh.cjs --header qualification/structures.json [--sample 0 | --failed-sample 0 | --uri 5/15/5.b3dm] (--input source.b3dm | --download) --up-axis Y --output qualification/corrected.b3dm --report qualification/mesh-report.json [--collision-output qualification/mesh.fpc]';
function parse(args){const options={};for(let i=0;i<args.length;i++){
    const key=args[i];if(key==='--download'){options.download=true;continue;}if(key==='--help'){options.help=true;continue;}
    if(!['--header','--sample','--failed-sample','--uri','--input','--up-axis','--output','--report','--collision-output'].includes(key)||i+1>=args.length||args[i+1].startsWith('--'))throw Error('Invalid option '+key+'\n'+usage);
    options[key.slice(2)]=args[++i];
}return options;}
function sourceUrl(header){
    const u=new URL(header.uri,header.manifest),base='https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/20260520/';
    if(!u.href.startsWith(base)||!u.pathname.endsWith('.b3dm')||u.username||u.password||u.hash||u.search)throw Error('Expected exact 20260520 swissTLM3D b3dm URI');
    return u.href;
}
async function download(url){
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(45000)});
    if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit)throw Error('Source unavailable or exceeds byte limit: '+response.status);
    const chunks=[];let bytes=0;for await(const chunk of response.body){bytes+=chunk.byteLength;if(bytes>limit)throw Error('Source byte limit');chunks.push(Buffer.from(chunk));}
    return Buffer.concat(chunks);
}
async function main(){
    const o=parse(process.argv.slice(2));if(o.help){console.log(usage);return;}
    if(!o.header||!o.output||!o.report||(!o.input===!o.download)||[o.sample,o['failed-sample'],o.uri].filter(x=>x!==undefined).length>1||(o['up-axis']!==undefined&&!['Y','Z'].includes(o['up-axis'])))throw Error(usage);
    const paths=[o.header,o.input,o.output,o.report,o['collision-output']].filter(Boolean).map(p=>path.resolve(p));if(new Set(paths).size!==paths.length)throw Error('Source and output files must be distinct');
    if([o.output,o.report,o['collision-output']].filter(Boolean).some(p=>fs.existsSync(p)))throw Error('Refusing to overwrite existing evidence');
    const document=JSON.parse(fs.readFileSync(o.header,'utf8').replace(/^\uFEFF/,''));
    const evidence=document.experiment??document,skipped=evidence.skippedSamples??[],failed=evidence.meshErrors??[];
    function index(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid sample index');return n;}
    let header;
    if(o.uri!==undefined){const base='https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/20260520/';const url=new URL(o.uri,base).href;
        header=[...failed,...skipped,...(document.files??[])].find(x=>x.region&&sourceUrl(x)===url);
        if(!header)throw Error('Requested URI has no captured source header; use build 142 meshErrors or original manifest evidence');
    }else if(o['failed-sample']!==undefined){header=failed[index(o['failed-sample'])];if(!header)throw Error('Failed sample index not present');}
    else if(skipped.length||o.sample!==undefined){header=skipped[index(o.sample??0)];if(!header)throw Error('Skipped sample index not present');}
    else header=document;
    const upAxis=o['up-axis']??header.gltfUpAxis;
    if(!['Y','Z'].includes(upAxis)||(header.gltfUpAxis&&header.gltfUpAxis!==upAxis))throw Error('Missing or conflicting captured glTF up axis');
    if(!Array.isArray(header.sourceToEcef)||header.sourceToEcef.length!==16||!header.sourceToEcef.every(Number.isFinite)||!Array.isArray(header.region))throw Error('Use build 141 diagnostics containing original accumulated sourceToEcef matrix');
    const url=sourceUrl(header),gridBuffer=fs.readFileSync(path.join(root,'assets/geo/chgeo2004_ln02.bin'));
    if(digest(gridBuffer)!==expectedGrid)throw Error('Unqualified height-grid bytes');
    const grid=V.swissHeightGrid(gridBuffer.buffer.slice(gridBuffer.byteOffset,gridBuffer.byteOffset+gridBuffer.byteLength));
    if(o.input&&fs.statSync(o.input).size>limit)throw Error('Source byte limit');
    const bytes=o.download?await download(url):fs.readFileSync(o.input),start=performance.now();
    if(header.sha256&&digest(bytes)!==header.sha256)throw Error('Source sample SHA-256 mismatch');
    let decodedStage=null;const result=await V.correctStructureB3dm(C,grid,bytes.buffer,bytes.byteOffset,header,{upAxis,yieldTask:()=>Promise.resolve(),onDecoded:info=>{decodedStage=info;},captureGeometry:!!o['collision-output']});
    const corrected=Buffer.from(result.buffer),report={method:'experimental-vertex-surface-grid-v4-bounded-large-draco',sourceUrl:url,sourceSha256:digest(bytes),outputSha256:digest(corrected),gridSha256:expectedGrid,cesiumVersion:C.VERSION,sourceRegion:header.region,sourceToEcef:header.sourceToEcef,upAxis,boundsMethod:header.boundsMethod??'captured-header',sourceTransformAssumption:header.sourceTransformAssumption??null,draco:decodedStage,subdivisionVertices:result.subdivisionVertices,subdivisionTriangles:result.subdivisionTriangles,maxSubdivisionErrorM:result.maxSubdivisionErrorM,maxSourceHeightOverrunM:result.maxSourceHeightOverrunM,vertices:result.vertices,triangles:result.triangles,vertexLimit:result.vertexLimit,outputBytes:corrected.byteLength,maxPositionEncodingErrorM:result.maxEncodingM,maxChordBoundM:result.maxBoundM,wallMs:performance.now()-start,productionApproved:false};
    let collision;
    if(o['collision-output']){
        const {build}=require('./structure_cpu_bvh.cjs'),{parse}=require('../../web/features/scenery/scenery_collision.js');
        const geometry=result.geometry,bvh=build(geometry),mesh=parse(bvh.buffer);
        collision=Buffer.from(bvh.buffer);
        report.collision={qualification:'offline-geometry-pilot-only',productionApproved:false,format:'FPC1',frame:'tile-local-ENU',anchor:geometry.anchor,enuToEcef:geometry.enuToEcef,vertices:bvh.vertices,triangles:bvh.triangles,nodes:bvh.nodes,bytes:mesh.byteLength,sha256:digest(collision),maxRenderToCollisionEncodingM:geometry.maxCollisionEncodingM,maxCombinedPositionEncodingM:result.maxEncodingM+geometry.maxCollisionEncodingM,maxCombinedChordBoundM:result.maxBoundM+geometry.maxCollisionEncodingM,featureIdentityMapping:false};
    }
    for(const p of [o.output,o.report,o['collision-output']].filter(Boolean))fs.mkdirSync(path.dirname(path.resolve(p)),{recursive:true});
    fs.writeFileSync(o.output,corrected,{flag:'wx'});if(collision)fs.writeFileSync(o['collision-output'],collision,{flag:'wx'});fs.writeFileSync(o.report,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report,null,2));
}
if(require.main===module)main().catch(error=>{console.error('Mesh correction rejected: '+error.message);process.exitCode=2;});
module.exports={parse,sourceUrl};
