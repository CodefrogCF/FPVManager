'use strict';
// Aggregate historical CPU evidence without counting a retry as another tile.
// No rendering, datum approval or automatic runtime cache admission is implied.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const {plan,retryPlan}=require('./qualify_structure_mesh_batch.cjs');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const requireThat=(ok,message)=>{if(!ok)throw Error(message);};
function read(file,max=16*1024*1024){requireThat(fs.statSync(file).size<=max,'Evidence byte budget');const bytes=fs.readFileSync(file);requireThat(bytes.length<=max,'Evidence byte budget');return {data:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')),hash:digest(bytes)};}
function summarize(inventory,reports,replays=[]){
    const {data:doc,hash}=inventory,files=doc.files;
    requireThat(sha(hash)&&doc.provider==='ch.swisstopo.swisstlm3d.3d'&&doc.sourceVersions?.includes('20260520')&&doc.productionApproved===false&&doc.total===files?.length,'Invalid captured inventory');
    const jobs=plan(doc,0,files.length),byUri=new Map(jobs.map((j,i)=>[j.uri,i])),states=jobs.map(j=>({uri:j.uri,status:'not-tested'})),base=new Map(),parents=new Map(),seen=new Set();
    function validRow(r){
        requireThat(typeof r.accepted==='boolean','Invalid report row');
        if(r.accepted)requireThat(sha(r.sourceSha256)&&sha(r.outputSha256)&&Number.isSafeInteger(r.vertices)&&r.vertices>0&&r.vertices<=200000&&Number.isSafeInteger(r.triangles)&&r.triangles>0&&r.triangles<=200000&&Number.isFinite(r.maxChordBoundM)&&r.maxChordBoundM>=0&&r.maxChordBoundM<=.10&&Number.isFinite(r.maxPositionEncodingErrorM)&&r.maxPositionEncodingErrorM>=0&&r.maxPositionEncodingErrorM<=.02&&r.boundsMethod==='captured-header','Invalid accepted CPU evidence');
        if(r.accepted&&r.vertices>100000)requireThat(r.vertexLimit===200000&&Number.isSafeInteger(r.outputBytes)&&r.outputBytes>0&&r.outputBytes<=16*1024*1024,'Missing bounded large-tile evidence');
        if(!r.accepted)requireThat(typeof r.reason==='string'&&r.reason.length>0,'Missing rejection reason');
    }
    function apply(i,r,evidence){
        validRow(r);requireThat(r.uri===jobs[i]?.uri,'Evidence URI mismatch');
        const old=states[i];
        if(old.status==='passed'){
            if(r.accepted)requireThat(old.sourceSha256===r.sourceSha256,'Conflicting source SHA-256 for '+r.uri);
            else throw Error('Conflicting later rejection for '+r.uri);
            return;
        }
        if(r.accepted&&files[i].sha256)requireThat(r.sourceSha256===files[i].sha256,'Captured source SHA-256 mismatch');
        states[i]={...r,status:r.accepted?'passed':'failed',evidence};
    }
    for(const entry of reports){
        const {data:r,hash:h}=entry;requireThat(sha(h),'Invalid report hash');if(seen.has(h))continue;seen.add(h);
        requireThat(r.schemaVersion===1&&r.provider===doc.provider&&r.sourceVersion==='20260520'&&r.productionApproved===false&&r.qualification==='cpu-replay-only'&&r.inventorySha256===hash&&r.inventoryTotal===files.length&&Array.isArray(r.rows)&&r.rows.length>=1&&r.rows.length<=64&&r.requested===r.rows.length&&r.accepted===r.rows.filter(x=>x.accepted===true).length&&r.failed===r.rows.length-r.accepted,'Invalid batch report identity/counts');
        r.rows.forEach(validRow);
        if(r.offset!==null){requireThat(Number.isSafeInteger(r.offset)&&r.offset>=0&&r.offset+r.rows.length<=files.length,'Invalid report range');parents.set(h,r);
            for(let j=0;j<r.rows.length;j++){const i=r.offset+j;requireThat(!base.has(i),'Overlapping original batch ranges');base.set(i,h);apply(i,r.rows[j],h);}
        }
    }
    // Retry reports link to exact original bytes; verify full failed selection.
    const appliedRetries=new Set();
    for(const {data:r,hash:h} of reports){if(r.offset!==null||appliedRetries.has(h))continue;appliedRetries.add(h);
        const parent=parents.get(r.sourceReportSha256);requireThat(parent&&r.selection==='failed-from-report'&&r.sourceReportOffset===parent.offset,'Missing or mismatched retry parent');
        const expected=retryPlan(doc,parent,hash).map(x=>x.inventoryIndex);
        requireThat(JSON.stringify(expected)===JSON.stringify(r.inventoryIndices)&&r.rows.length===expected.length,'Retry selection mismatch');
        expected.forEach((i,j)=>apply(i,r.rows[j],h));
    }
    // Individual CLI evidence (or fixture manifests containing it) must match
    // exact captured region, accumulated matrix and up axis, not derived bounds.
    for(const {data:r,hash:h} of replays){
        const rows=r.files??[r];if(r.files)requireThat(r.inventorySha256===hash&&r.productionApproved===false,'Replay manifest inventory mismatch');
        for(const x of rows){const i=byUri.get(x.sourceUrl),header=files[i];
            requireThat(sha(h)&&header&&x.productionApproved===false&&x.gridSha256==='533558782c5c30159264e1628de215a2446a9524f8e49af8deb8dcc83d370ae8'&&x.cesiumVersion==='1.145.0'&&JSON.stringify(x.sourceRegion)===JSON.stringify(header.region)&&JSON.stringify(x.sourceToEcef)===JSON.stringify(header.sourceToEcef)&&x.upAxis===header.gltfUpAxis,'Individual replay does not match captured header/grid');
            apply(i,{...x,uri:x.sourceUrl,accepted:true},h);
        }
    }
    const passed=states.filter(x=>x.status==='passed'),failed=states.filter(x=>x.status==='failed');
    return {schemaVersion:1,provider:doc.provider,sourceVersion:'20260520',inventorySha256:hash,productionApproved:false,qualification:'historical-cpu-replay-evidence-only',total:files.length,passed:passed.length,failed:failed.length,notTested:files.length-passed.length-failed.length,vertices:passed.reduce((a,x)=>a+x.vertices,0),triangles:passed.reduce((a,x)=>a+x.triangles,0),maxChordBoundM:Math.max(0,...passed.map(x=>x.maxChordBoundM)),maxPositionEncodingErrorM:Math.max(0,...passed.map(x=>x.maxPositionEncodingErrorM)),remaining:states.flatMap((x,i)=>x.status==='passed'?[]:[{inventoryIndex:i,uri:x.uri,status:x.status,...(x.reason?{reason:x.reason}:{})}]),rows:states};
}
function main(args){const o={reports:[],replays:[]};for(let i=0;i<args.length;i++){const k=args[i],v=args[++i];requireThat(v&&!v.startsWith('--'),'Missing option value');if(k==='--report')o.reports.push(v);else if(k==='--replay')o.replays.push(v);else if(k==='--inventory'||k==='--output')o[k.slice(2)]=v;else throw Error('Unknown option '+k);}
    requireThat(o.inventory&&o.output&&o.reports.length&&o.reports.length<=256&&o.replays.length<=256,'Use --inventory FILE --report FILE (repeat) [--replay FILE (repeat)] --output FILE');
    requireThat(!fs.existsSync(o.output),'Refusing to overwrite evidence');
    const result=summarize(read(o.inventory),o.reports.map(p=>read(p,1024*1024)),o.replays.map(p=>read(p,1024*1024)));
    fs.mkdirSync(path.dirname(path.resolve(o.output)),{recursive:true});fs.writeFileSync(o.output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
    console.log(`Historical CPU evidence: ${result.passed}/${result.total} passed; ${result.failed} failed; ${result.notTested} untested. No production approval.`);
    return result.failed||result.notTested?2:0;
}
if(require.main===module)try{process.exitCode=main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=2;}
module.exports={summarize,read};
