'use strict';
// CPU-only replay of fixed rays through the bundled FPC. Deliberately small
// deterministic work quotas model repeated interruption without wall-time noise.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const C=require('../../web/features/scenery/scenery_collision.js');
const root=path.join(__dirname,'../../web/assets/scenery');
const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog.json'),'utf8')).sceneries[0];
const bytes=fs.readFileSync(path.join(root,catalog.collisionAsset));
const mesh=C.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
const scenarios={aboveRoof:[[-12,0,5],[12,0,5]],acrossSite:[[-12,4.5,-2],[12,4.5,-2]],vertical:[[0,0,-5],[0,0,5]],longApproach:[[-100,3,1],[8,3,1]]};
const rows=[];for(const [scenario,[p,q]] of Object.entries(scenarios))for(const f of [868,5800]){
    const args=[mesh,p,q,catalog.alignment.scale,f,.6],limits={nodes:32,triangles:16,clock:()=>0};
    const full={nodes:mesh.nodeCount*2+1,triangles:mesh.triangleCount*2+1,clock:()=>0};
    const expected=C.rfTrace(...args,full),first=C.rfTrace(...args,{...limits});
    const t=C.createRfTraversal(...args);let result,slices=0,nodes=0,triangles=0;
    do{const b={...limits};result=t.advance(b);nodes+=limits.nodes-b.nodes;triangles+=limits.triangles-b.triangles;if(++slices>100000)throw Error('Traversal failed to converge');}while(t.pending);
    assert.deepEqual(result,expected);assert.equal(nodes,mesh.nodeCount*2+1-full.nodes);assert.equal(triangles,mesh.triangleCount*2+1-full.triangles);
    rows.push({scenario,frequencyMhz:f,oneSliceComplete:first.complete,finalComplete:result.complete,slices,nodes,triangles,crossings:result.hits.length,fresnel:result.fresnel});
}
console.log(JSON.stringify({scope:'Fixed rays; deterministic 32-node/16-triangle slices on real bundled FPC; not a device latency or live terrain test',mesh:catalog.collisionAsset,meshTriangles:mesh.triangleCount,meshNodes:mesh.nodeCount,rows},null,2));
