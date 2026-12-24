(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuBvh=api;})(globalThis,function(){
'use strict';
// Shared offline and runtime builder: same FPC1 layout as imported scenery. No simplification,
// welding, feature material assumptions or declaration of provider coverage.
function build(geometry,limit=200000){
    limit=[400000,600000].includes(limit)?limit:200000;
    const {positions,indices}=geometry??{},v=positions?.length/3,t=indices?.length/3;
    if(!(positions instanceof Float32Array)||!(indices instanceof Uint32Array)||!Number.isInteger(v)||v<1||v>limit||!Number.isInteger(t)||t<1||t>limit)throw Error('CPU geometry budget');
    for(const x of positions)if(!Number.isFinite(x)||Math.abs(x)>1e5)throw Error('Invalid CPU vertex');
    for(const i of indices)if(i>=v)throw Error('Invalid CPU triangle index');
    const segmented=v>200000||t>200000,segmentLimit=50000;
    const order=Uint32Array.from({length:t},(_,i)=>i),bounds=[],children=[];
    // Larger tiles share one immutable vertex pool. Partition spatially into
    // bounded subtrees before allocating detailed scratch arrays; no triangle
    // simplification or partial publication. FPC1 traversal remains unchanged.
    const scratchIndex=new Uint32Array(segmented?t:0),axisCenters=new Float64Array(segmented?t:0);
    let segments=0;
    function triangleBounds(k,j){
        const a=positions[3*indices[3*k]+j],b=positions[3*indices[3*k+1]+j],c=positions[3*indices[3*k+2]+j];
        return [Math.min(a,b,c),Math.max(a,b,c)];
    }
    function scratch(start,end){
        const count=end-start,boxes=new Float32Array(count*6),centers=new Float64Array(count*3);
        for(let i=0;i<count;i++){
            const k=order[start+i];if(segmented)scratchIndex[k]=i;
            for(let j=0;j<3;j++){const [lo,hi]=triangleBounds(k,j);boxes[6*i+j]=lo;boxes[6*i+j+3]=hi;centers[3*i+j]=(lo+hi)/2;}
        }return {boxes,centers};
    }
    // Select the exact median under the original total ordering, rather than
    // fully sorting every internal subtree. Median-of-three partitioning
    // uses deterministic triangle IDs for ties; a bounded work fallback
    // prevents adversarial input from causing quadratic selection.
    function median(start,end,mid,compare){
        let left=start,right=end-1,budget=4*(end-start);
        while(right-left>=64&&budget>0){
            budget-=right-left+1;
            const a=order[left],b=order[(left+right)>>>1],c=order[right];
            const pivot=compare(a,b)<0?(compare(b,c)<0?b:compare(a,c)<0?c:a):
                (compare(a,c)<0?a:compare(b,c)<0?c:b);
            let i=left,j=right;
            while(i<=j){
                while(compare(order[i],pivot)<0)i++;
                while(compare(order[j],pivot)>0)j--;
                if(i<=j){const x=order[i];order[i++]=order[j];order[j--]=x;}
            }
            if(mid<=j)right=j;else if(mid>=i)left=i;else return;
        }
        // Sorting only the unresolved partition preserves the exact split.
        order.subarray(left,right+1).sort(compare);
    }
    function split(start,end,local=null){
        if(!local&&(!segmented||end-start<=segmentLimit)){local=scratch(start,end);segments++;}
        const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        const slot=k=>segmented?scratchIndex[k]:k;
        for(let i=start;i<end;i++){
            const k=order[i],x=slot(k);
            for(let j=0;j<3;j++){
                const pair=local?null:triangleBounds(k,j),a=local?local.boxes[6*x+j]:pair[0],b=local?local.boxes[6*x+j+3]:pair[1];
                const c=local?local.centers[3*x+j]:(a+b)/2;
                box[j]=Math.min(box[j],a);box[j+3]=Math.max(box[j+3],b);
                lo[j]=Math.min(lo[j],c);hi[j]=Math.max(hi[j],c);
            }
        }
        const node=children.length/2;bounds.push(...box);children.push(0,0);
        if(end-start<=16){
            // Every immediate parent of a leaf is <=33 triangles and takes
            // the full-sort path, preserving legacy byte ordering in leaves.
            children[2*node]=-start-1;children[2*node+1]=end-start;
        }
        else{
            let axis=0;for(let j=1;j<3;j++)if(hi[j]-lo[j]>hi[axis]-lo[axis])axis=j;
            if(!local)for(let i=start;i<end;i++){const k=order[i],b=triangleBounds(k,axis);axisCenters[k]=(b[0]+b[1])/2;}
            // Tie-break on original triangle identity for reproducible bytes.
            const center=k=>local?local.centers[3*slot(k)+axis]:axisCenters[k];
            const compare=(a,b)=>center(a)-center(b)||a-b;
            const mid=start+Math.floor((end-start)/2);median(start,end,mid,compare);
            children[2*node]=split(start,mid,local);children[2*node+1]=split(mid,end,local);
        }
        return node;
    }
    split(0,t);
    const n=children.length/2,buffer=new ArrayBuffer(16+12*v+12*t+32*n),dv=new DataView(buffer);
    dv.setUint32(0,0x31435046,true);dv.setUint32(4,v,true);dv.setUint32(8,t,true);dv.setUint32(12,n,true);
    // Explicit little-endian writes, independent of host byte order.
    let offset=16;for(const x of positions){dv.setFloat32(offset,x,true);offset+=4;}
    for(const k of order)for(let j=0;j<3;j++){dv.setUint32(offset,indices[3*k+j],true);offset+=4;}
    for(const x of bounds){dv.setFloat32(offset,x,true);offset+=4;}
    for(const x of children){dv.setInt32(offset,x,true);offset+=4;}
    return {buffer,sourceTriangleOrder:order,vertices:v,triangles:t,nodes:n,segments};
}
return {build};
});
