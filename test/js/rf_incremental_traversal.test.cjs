'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const Collision=require('../../web/features/scenery/scenery_collision.js');
const roomBytes=fs.readFileSync('test/fixtures/scenery/collision_room.fpc');
const room=Collision.parse(roomBytes.buffer.slice(roomBytes.byteOffset,roomBytes.byteOffset+roomBytes.byteLength));
const budget=(nodes=8192,triangles=4096)=>({nodes,triangles,clock:()=>0});
function finish(t,nodes=1,triangles=1){
    let result,steps=0,visited=0,tested=0;
    do{const b=budget(nodes,triangles);result=t.advance(b);visited+=nodes-b.nodes;tested+=triangles-b.triangles;assert.ok(b.nodes>=0&&b.triangles>=0);assert.ok(++steps<10000,'bounded continuation makes progress');}while(t.pending);
    return {result,steps,visited,tested};
}
const panel={bounds:[0,1,-5,0,5,5],children:[-1,2],vertices:[0,1,-5,0,5,-5,0,5,5,0,1,5],indices:[0,1,2,0,2,3]};
test('paused node and leaf cursors reproduce complete room crossings without replaying work',()=>{
    const args=[room,[2,0,-2],[2,0,9],1,868,.6],fullBudget=budget();
    const expected=Collision.rfTrace(...args,fullBudget);assert.equal(expected.complete,true);assert.ok(expected.hits.length>=2);
    const t=Collision.createRfTraversal(...args),result=finish(t);
    assert.deepEqual(result.result,expected);assert.ok(result.steps>1);
    assert.equal(result.visited,8192-fullBudget.nodes);assert.equal(result.tested,4096-fullBudget.triangles);
    const empty=budget(0,0);assert.deepEqual(t.advance(empty),expected);assert.equal(empty.triangles,0);
});
test('Fresnel-only continuation visits both passes and preserves a real near miss',()=>{
    for(const f of [868,5800]){
        const args=[panel,[-50,0,0],[50,0,0],1,f,.6],expected=Collision.rfTrace(...args,budget());
        const actual=finish(Collision.createRfTraversal(...args));assert.deepEqual(actual.result,expected);assert.equal(expected.hits.length,0);assert.equal(expected.fresnel,f===868);
    }
});
test('expired slices preserve uncertainty and cannot overwrite previously found intersections',()=>{
    const t=Collision.createRfTraversal(room,[2,0,-2],[2,0,9],1,868,.6);
    let found;for(let i=0;i<100&&t.pending;i++){const r=t.advance(budget(1,1));if(r.hits.length&&t.pending){found=r;break;}}
    assert.ok(found);assert.equal(found.complete,false);
    assert.deepEqual(t.advance({nodes:8192,triangles:4096,clock:()=>10,deadline:6}),found);
    assert.ok(t.pending);assert.equal(finish(t).result.complete,true);
});
test('exact-ray cache never reuses a nearby ray, other band, scale or different geometry; bounded LRU',()=>{
    const c=Collision.createRfTraversalCache(2),p=[2,0,-2],q=[2,0,9];
    const call=(m=room,a=p,b=q,s=1,f=868,z=.6)=>c.trace(m,a,b,s,f,z,budget(1,1));
    assert.equal(call().reused,false);assert.equal(call().reused,true);
    assert.equal(call(room,p,[2,0,9.000001]).reused,false);
    assert.equal(call(room,p,q,1,5800).reused,false);assert.equal(call().reused,false,'least recent exact ray evicted');
    assert.equal(call(room,p,q,2).reused,false);assert.equal(call({...room}).reused,false);
    c.clear();assert.equal(call().reused,false);
});
test('raw crossing cap is terminal incomplete rather than an endlessly resumable ray',()=>{
    // Deliberately overlapping triangles exercise the raw hit cap, not a
    // claim that coincident faces are independent walls.
    const n=144,mesh={bounds:[],children:[],vertices:[0,-2,-2,0,2,-2,0,0,2],indices:Array.from({length:n*3},(_,i)=>i%3)};
    function visit(start,count){const i=mesh.children.length/2;mesh.children.push(0,0);mesh.bounds.push(0,-2,-2,0,2,2);
        if(count<=16){mesh.children[2*i]=-start-1;mesh.children[2*i+1]=count;}
        else{const a=Math.floor(count/2);mesh.children[2*i]=visit(start,a);mesh.children[2*i+1]=visit(start+a,count-a);}return i;}
    visit(0,n);const t=Collision.createRfTraversal(mesh,[-1,0,0],[1,0,0],1,868,0),r=finish(t,2,4).result;
    assert.equal(r.complete,false);assert.equal(t.pending,false);assert.equal(r.hits.length,1);
    assert.deepEqual(t.advance(budget()),r);
});
