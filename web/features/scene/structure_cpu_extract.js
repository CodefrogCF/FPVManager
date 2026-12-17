// Read the exact native render bytes and matrix. Vertex-corrected data is
// already decoded; header-corrected data may require geometry-only Draco decode.
// No second datum conversion. Matrices use glTF column-major order.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVStructureCpuExtract=api;})(globalThis,function(){
    'use strict';
    const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],Y=[1,0,0,0,0,0,1,0,0,-1,0,0,0,0,0,1];
    const check=(v,m)=>{if(!v)throw Error(m);};
    const finite=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
    const affine=a=>finite(a,16)&&a[3]===0&&a[7]===0&&a[11]===0&&a[15]===1;
    function mul(a,b){const o=[];for(let c=0;c<4;c++)for(let r=0;r<4;r++)o.push(a[r]*b[4*c]+a[r+4]*b[4*c+1]+a[r+8]*b[4*c+2]+a[r+12]*b[4*c+3]);return o;}
    function trs(n){
        if(n.matrix){check(affine(n.matrix)&&!n.translation&&!n.rotation&&!n.scale,'CPU node matrix');return n.matrix;}
        const t=n.translation??[0,0,0],q=n.rotation??[0,0,0,1],s=n.scale??[1,1,1];
        check(finite(t,3)&&finite(q,4)&&finite(s,3)&&s.every(x=>Math.abs(x)>1e-8)&&Math.abs(q.reduce((a,x)=>a+x*x,0)-1)<1e-5,'CPU node TRS');
        const [x,y,z,w]=q,xx=x*x,yy=y*y,zz=z*z,ww=w*w;
        return [(xx-yy-zz+ww)*s[0],2*(x*y+z*w)*s[0],2*(x*z-y*w)*s[0],0,
            2*(x*y-z*w)*s[1],(-xx+yy-zz+ww)*s[1],2*(y*z+x*w)*s[1],0,
            2*(x*z+y*w)*s[2],2*(y*z-x*w)*s[2],(-xx-yy+zz+ww)*s[2],0,...t,1];
    }
    function parseB3dm(buffer){
        check(buffer instanceof ArrayBuffer&&buffer.byteLength>=28&&buffer.byteLength<=16*1024*1024,'CPU b3dm size');
        const v=new DataView(buffer),u=o=>v.getUint32(o,true),json=(o,n)=>JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,o,n)).replace(/\0+$/g,''));
        let start=0,rtc=[0,0,0];
        if(u(0)!==0x46546c67){
            check(u(0)===0x6d643362&&u(4)===1&&u(8)===buffer.byteLength,'CPU b3dm header');
            const fj=u(12),fb=u(16);start=28+fj+fb+u(20)+u(24);
            check(fj>0&&start+28<=buffer.byteLength,'CPU feature table bounds');
            const ft=json(28,fj);rtc=ft.RTC_CENTER??[0,0,0];
            if(!Array.isArray(rtc)){const o=rtc?.byteOffset;check(Number.isInteger(o)&&o>=0&&o+12<=fb,'CPU RTC bounds');rtc=[0,1,2].map(j=>v.getFloat32(28+fj+o+j*4,true));}
        }
        check(finite(rtc,3),'CPU RTC');
        check(u(start)===0x46546c67&&u(start+4)===2&&u(start+8)===buffer.byteLength-start,'CPU GLB header');
        const j=u(start+12),bh=start+20+j;check(j>0&&j%4===0&&bh+8<=buffer.byteLength&&u(start+16)===0x4e4f534a,'CPU GLB JSON');
        const bin=bh+8,bl=u(bh);check(u(bh+4)===0x004e4942&&bin+bl===buffer.byteLength,'CPU GLB BIN');
        const d=json(start+20,j);
        return {v,d,rtc,bin,bl};
    }
    function extract(buffer,source,decoded=null,parsed=null){
        const {sourceToEcef,ecefToEnu,upAxis,vertices,triangles,maxEncodingM,maxBoundM}=source??{};
        check(affine(sourceToEcef)&&affine(ecefToEnu)&&['Y','Z'].includes(upAxis),'CPU frame');
        const limit=source?.headerCorrected===true&&[400000,600000].includes(source.headerGeometryLimit)?source.headerGeometryLimit:200000;
        check(Number.isInteger(vertices)&&vertices>0&&vertices<=limit&&Number.isInteger(triangles)&&triangles>0&&triangles<=limit&&Number.isFinite(maxEncodingM)&&maxEncodingM>=0&&maxEncodingM<=.02&&Number.isFinite(maxBoundM)&&maxBoundM>=0&&maxBoundM<=.1,'CPU declared budget');
        const {v,d,rtc,bin,bl}=parsed??parseB3dm(buffer),extensions=new Set(['KHR_materials_unlit','KHR_texture_transform']);
        if(decoded)extensions.add('KHR_draco_mesh_compression');
        check(d.asset?.version==='2.0'&&!d.extensions&&!d.animations?.length&&!d.skins?.length&&d.buffers?.length===1&&!d.buffers[0].uri&&d.buffers[0].byteLength<=bl&&d.scenes?.length===1&&(d.scene??0)===0&&[...(d.extensionsUsed??[]),...(d.extensionsRequired??[])].every(x=>extensions.has(x)),'CPU static glTF');
        const p=new Float32Array(vertices*3),indices=new Uint32Array(triangles*3),nodes=new Set(),meshes=new Set();let pv=0,it=0,maxCollisionEncodingM=0;
        function accessor(index,type,k,position){const a=d.accessors?.[index],b=d.bufferViews?.[a?.bufferView],size=({5121:1,5123:2,5125:4,5126:4})[a?.componentType];
            check(a&&b&&size&&a.type===type&&!a.sparse&&!a.normalized&&b.buffer===0&&!b.extensions&&(position?a.componentType===5126:a.componentType!==5126),'CPU accessor');
            const base=(b.byteOffset??0),o=base+(a.byteOffset??0),stride=b.byteStride??size*k,end=o+(a.count-1)*stride+size*k;
            check([base,o,stride,b.byteLength,a.count].every(Number.isSafeInteger)&&base>=0&&o>=base&&o%size===0&&stride>=size*k&&stride%size===0&&a.count>0&&a.count<=limit*3&&end<=base+b.byteLength&&end<=bl,'CPU accessor bounds');
            return {count:a.count,read:(i,c=0)=>{const x=bin+o+i*stride+c*size;return position?v.getFloat32(x,true):size===1?v.getUint8(x):size===2?v.getUint16(x,true):v.getUint32(x,true);}};
        }
        function visit(i,parent,depth){check(Number.isInteger(i)&&i>=0&&i<d.nodes.length&&!nodes.has(i)&&depth<=64,'CPU node hierarchy');nodes.add(i);
            const n=d.nodes[i];check(!n.extensions&&!n.weights&&n.skin===undefined,'CPU node layout');const world=mul(parent,trs(n));
            if(n.mesh!==undefined){const m=d.meshes[n.mesh];check(m&&!meshes.has(n.mesh)&&!m.weights,'CPU mesh instance');meshes.add(n.mesh);
                for(const prim of m.primitives){const raw=decoded?.get(prim);check((prim.mode??4)===4&&!prim.targets&&(!prim.extensions||raw&&Object.keys(prim.extensions).length===1&&prim.extensions.KHR_draco_mesh_compression),'CPU primitive');
                    const pos=raw?{count:raw.positions.length/3,read:(i,c)=>raw.positions[3*i+c]}:accessor(prim.attributes.POSITION,'VEC3',3,true),count=pos.count;
                    check(pv+count<=vertices,'CPU vertex count');
                    for(let k=0;k<count;k++){
                        const x=pos.read(k,0),y=pos.read(k,1),z=pos.read(k,2);
                        // Match the offline capture: first ECEF, then ENU. Do
                        // not multiply out the large translation in Float32.
                        const a=world[0]*x+world[4]*y+world[8]*z+world[12],b=world[1]*x+world[5]*y+world[9]*z+world[13],c=world[2]*x+world[6]*y+world[10]*z+world[14];
                        const enu=[0,1,2].map(r=>ecefToEnu[r]*a+ecefToEnu[r+4]*b+ecefToEnu[r+8]*c+ecefToEnu[r+12]);
                        check(enu.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e5),'CPU vertex encoding');const o=3*(pv+k);p.set(enu,o);
                        maxCollisionEncodingM=Math.max(maxCollisionEncodingM,Math.hypot(enu[0]-p[o],enu[1]-p[o+1],enu[2]-p[o+2]));
                    }
                    const ix=raw?{count:raw.indices.length,read:i=>raw.indices[i]}:prim.indices===undefined?null:accessor(prim.indices,'SCALAR',1,false),len=ix?.count??count;
                    check(len%3===0&&it+len<=indices.length,'CPU triangle count');for(let k=0;k<len;k++){const id=ix?ix.read(k):k;check(Number.isInteger(id)&&id>=0&&id<count,'CPU triangle index');indices[it++]=pv+id;}pv+=count;
                }
            }for(const child of n.children??[])visit(child,world,depth+1);
        }
        const r=I.slice();r.splice(12,3,...rtc);const base=mul(mul(sourceToEcef,r),upAxis==='Y'?Y:I);
        for(const n of d.scenes[0].nodes??[])visit(n,base,0);
        check(pv===vertices&&it===indices.length&&meshes.size===d.meshes.length,'CPU incomplete geometry');
        // Small numerical reserve for double-precision matrix arithmetic.
        maxCollisionEncodingM+=1e-7;
        check(maxEncodingM+maxCollisionEncodingM<=.02&&maxBoundM+maxCollisionEncodingM<=.1,'CPU combined precision budget');
        return {positions:p,indices,maxCollisionEncodingM};
    }
    // Header correction changes only the native tile matrix. Decode only
    // positions and triangle indices, not materials or feature attributes.
    // Reject unsupported layouts rather than producing a partial mesh.
    async function extractHeader(buffer,source,decode){
        check(source?.headerCorrected===true,'CPU header source');
        const parsed=parseB3dm(buffer),{d,bin,bl}=parsed;
        const extensions=new Set(['KHR_materials_unlit','KHR_texture_transform','KHR_draco_mesh_compression']);
        check(d.asset?.version==='2.0'&&!d.extensions&&!d.animations?.length&&!d.skins?.length&&d.buffers?.length===1&&!d.buffers[0].uri&&d.buffers[0].byteLength<=bl&&d.scenes?.length===1&&(d.scene??0)===0&&[...(d.extensionsUsed??[]),...(d.extensionsRequired??[])].every(x=>extensions.has(x)),'CPU header static glTF');
        check(Array.isArray(d.meshes)&&d.meshes.length>0&&d.meshes.length<=4096,'CPU header mesh count');
        const compressed=[],decoded=new Map();let vertices=0,triangles=0,primitiveCount=0;
        for(const mesh of d.meshes){
            check(Array.isArray(mesh.primitives)&&mesh.primitives.length>0&&!mesh.weights,'CPU header primitives');
            for(const p of mesh.primitives){
                check(++primitiveCount<=4096&&(p.mode??4)===4&&!p.targets,'CPU header triangle primitive');
                const pos=d.accessors?.[p.attributes?.POSITION],ix=p.indices===undefined?null:d.accessors?.[p.indices],count=ix?.count??pos?.count;
                check(pos?.type==='VEC3'&&pos.componentType===5126&&!pos.normalized&&!pos.sparse&&Number.isSafeInteger(pos.count)&&pos.count>0&&Number.isSafeInteger(count)&&count>0&&count%3===0&&(p.indices===undefined||ix?.type==='SCALAR'&&[5121,5123,5125].includes(ix.componentType)&&!ix.normalized&&!ix.sparse),'CPU header accessor declaration');
                vertices+=pos.count;triangles+=count/3;
                const limit=[400000,600000].includes(source.headerGeometryLimit)?source.headerGeometryLimit:200000;
                check(vertices<=limit&&triangles<=limit,`CPU header declared geometry budget: vertices=${vertices}, triangles=${triangles}, limit=${limit}`);
                if(p.extensions){
                    const ext=p.extensions.KHR_draco_mesh_compression,b=d.bufferViews?.[ext?.bufferView],offset=b?.byteOffset??0,id=ext?.attributes?.POSITION;
                    check(Object.keys(p.extensions).length===1&&ext&&ix&&Number.isSafeInteger(id)&&id>=0&&b?.buffer===0&&!b.extensions&&Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(b.byteLength)&&b.byteLength>0&&offset+b.byteLength<=bl,'CPU header Draco declaration');
                    compressed.push({p,pos,count,id,offset,length:b.byteLength});
                }
            }
        }
        for(const c of compressed){
            check(typeof decode==='function','CPU header Draco unavailable');
            const array=new Uint8Array(buffer,bin+c.offset,c.length).slice();
            const result=await decode({array,bufferView:{byteLength:c.length},compressedAttributes:{POSITION:c.id},dequantizeInShader:false});
            const attr=result?.attributeData?.POSITION,positions=attr?.array,indices=result?.indexArray?.typedArray;
            check(positions instanceof Float32Array&&!attr.data?.quantization&&attr.data?.componentsPerAttribute===3&&positions.length===3*c.pos.count&&ArrayBuffer.isView(indices)&&indices.length===c.count,'CPU header Draco result');
            decoded.set(c.p,{positions,indices});
        }
        return extract(buffer,{...source,vertices,triangles},decoded,parsed);
    }
    return {extract,extractHeader};
});
