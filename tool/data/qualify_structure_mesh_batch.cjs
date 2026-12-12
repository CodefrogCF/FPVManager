'use strict';
// Explicit, bounded offline qualification of captured provider headers.
// A successful CPU replay never certifies provider datum or renderer readiness.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {sourceUrl}=require('./correct_swiss_structure_mesh.cjs');
const usage='node tool/data/qualify_structure_mesh_batch.cjs --inventory qualification/structure-inventory.json (--input-dir qualification/mesh-samples | --download) --output-dir qualification/batch-0 [--offset 0] [--limit 10]';
function parse(args){const o={};for(let i=0;i<args.length;i++){
    const k=args[i];if(k==='--download'||k==='--help'){o[k.slice(2)]=true;continue;}
    if(!['--inventory','--input-dir','--output-dir','--offset','--limit'].includes(k)||i+1>=args.length||args[i+1].startsWith('--'))throw Error('Invalid option '+k+'\n'+usage);
    o[k.slice(2)]=args[++i];
}return o;}
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function integer(value,fallback,min,max){const n=Number(value??fallback);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Invalid batch offset/limit');return n;}
function plan(document,offset,limit){
    const files=document.files;
    if(!Array.isArray(files)||files.length<1||files.length>8192||offset>=files.length)throw Error('Expected non-empty bounded captured mesh inventory and valid offset');
    const keys=new Set();
    const selected=files.map(header=>{
        const uri=sourceUrl(header),match=/\/20260520\/(\d+)\/(\d+)\/(\d+)\.b3dm$/.exec(uri);
        if(!match||keys.has(uri))throw Error('Unsupported or duplicate captured mesh URI');keys.add(uri);
        return {uri,header,name:match.slice(1).join('-')};
    });
    return selected.slice(offset,offset+limit);
}
function main(args=process.argv.slice(2)){
    const o=parse(args);if(o.help){console.log(usage);return 0;}
    if(!o.inventory||!o['output-dir']||Boolean(o['input-dir'])===Boolean(o.download))throw Error(usage);
    const offset=integer(o.offset,0,0,8191),limit=integer(o.limit,10,1,64);
    const inventory=path.resolve(o.inventory),output=path.resolve(o['output-dir']);
    if(fs.statSync(inventory).size>16*1024*1024)throw Error('Inventory byte budget');
    const raw=fs.readFileSync(inventory);if(raw.length>16*1024*1024)throw Error('Inventory byte budget');
    const document=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),jobs=plan(document,offset,limit);
    const summaryPath=path.join(output,'batch-report.json');
    // Never overwrite evidence, including evidence left by an interrupted run.
    if(fs.existsSync(summaryPath)||jobs.some(j=>['.b3dm','.json'].some(ext=>fs.existsSync(path.join(output,j.name+ext)))))throw Error('Refusing to overwrite existing batch evidence; use a new output directory');
    fs.mkdirSync(output,{recursive:true});
    const rows=[];
    for(const job of jobs){
        const target=path.join(output,job.name+'.b3dm'),report=path.join(output,job.name+'.json');
        const command=[path.join(__dirname,'correct_swiss_structure_mesh.cjs'),'--header',inventory,'--uri',job.uri,'--output',target,'--report',report];
        if(o.download)command.push('--download');else command.push('--input',path.resolve(o['input-dir'],job.name+'.b3dm'));
        const run=spawnSync(process.execPath,command,{encoding:'utf8',timeout:120000,maxBuffer:1024*1024,windowsHide:true});
        let row={uri:job.uri,originalStatus:job.header.status??null,accepted:false};
        if(run.status===0&&fs.existsSync(report)&&fs.existsSync(target)){
            const evidence=JSON.parse(fs.readFileSync(report,'utf8'));
            row={...row,accepted:true,sourceSha256:evidence.sourceSha256,outputSha256:evidence.outputSha256,vertices:evidence.vertices,triangles:evidence.triangles,maxChordBoundM:evidence.maxChordBoundM,maxPositionEncodingErrorM:evidence.maxPositionEncodingErrorM,maxSourceHeightOverrunM:evidence.maxSourceHeightOverrunM,boundsMethod:evidence.boundsMethod,report:job.name+'.json'};
        }else row.reason=String(run.error?.message??(run.stderr||run.stdout||'Child process failed')).trim().slice(0,1000);
        rows.push(row);console.log(`${row.accepted?'PASS':'FAIL'} ${job.name}${row.reason?' '+row.reason:''}`);
    }
    const accepted=rows.filter(x=>x.accepted).length;
    const summary={schemaVersion:1,provider:'ch.swisstopo.swisstlm3d.3d',sourceVersion:'20260520',productionApproved:false,qualification:'cpu-replay-only',inventorySha256:digest(raw),inventoryTotal:document.files.length,offset,requested:jobs.length,accepted,failed:rows.length-accepted,rows};
    fs.writeFileSync(summaryPath,JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
    console.log(`CPU replay: ${accepted}/${rows.length}; report: ${summaryPath}`);
    return accepted===rows.length?0:2;
}
if(require.main===module)try{process.exitCode=main();}catch(error){console.error(error.message);process.exitCode=2;}
module.exports={parse,plan};
