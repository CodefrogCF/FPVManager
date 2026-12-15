(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuBvh=api;})(globalThis,function(){
'use strict';
// Shared offline and runtime builder: same FPC1 layout as imported scenery. No simplification,
// welding, feature material assumptions or declaration of provider coverage.
function build(geometry){
    const {positions,indices}=geometry??{},v=positions?.length/3,t=indices?.length/3;
    if(!(positions instanceof Float32Array)||!(indices instanceof Uint32Array)||!Number.isInteger(v)||v<1||v>200000||!Number.isInteger(t)||t<1||t>200000)throw Error('CPU geometry budget');
    for(const x of positions)if(!Number.isFinite(x)||Math.abs(x)>1e5)throw Error('Invalid CPU vertex');
    for(const i of indices)if(i>=v)throw Error('Invalid CPU triangle index');
    const boxes=new Float32Array(t*6),centers=new Float64Array(t*3),order=Uint32Array.from({length:t},(_,i)=>i),bounds=[],children=[];
    for(let i=0;i<t;i++)for(let j=0;j<3;j++){
        const a=positions[3*indices[3*i]+j],b=positions[3*indices[3*i+1]+j],c=positions[3*indices[3*i+2]+j];
        const lo=Math.min(a,b,c),hi=Math.max(a,b,c);boxes[6*i+j]=lo;boxes[6*i+j+3]=hi;centers[3*i+j]=(lo+hi)/2;
    }
    function split(start,end){
        const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let i=start;i<end;i++){
            const k=order[i];for(let j=0;j<3;j++){
                box[j]=Math.min(box[j],boxes[6*k+j]);box[j+3]=Math.max(box[j+3],boxes[6*k+j+3]);
                lo[j]=Math.min(lo[j],centers[3*k+j]);hi[j]=Math.max(hi[j],centers[3*k+j]);
            }
        }
        const node=children.length/2;bounds.push(...box);children.push(0,0);
        if(end-start<=16){children[2*node]=-start-1;children[2*node+1]=end-start;}
        else{
            let axis=0;for(let j=1;j<3;j++)if(hi[j]-lo[j]>hi[axis]-lo[axis])axis=j;
            // Tie-break on original triangle identity for reproducible bytes.
            order.subarray(start,end).sort((a,b)=>centers[3*a+axis]-centers[3*b+axis]||a-b);
            const mid=start+Math.floor((end-start)/2);children[2*node]=split(start,mid);children[2*node+1]=split(mid,end);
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
    return {buffer,sourceTriangleOrder:order,vertices:v,triangles:t,nodes:n};
}
return {build};
});
