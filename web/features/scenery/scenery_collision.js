// Static, texture-free local-space collider. No GPU reads or network in sweeps.
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('../scene/scene_environment.js').FPVTunnelFlythrough:root.FPVTunnelFlythrough,typeof module==='object'&&module.exports?require('./scenery_alignment.js'):root.FPVSceneryAlignment);if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVSceneryCollision=api;})(globalThis,function(T,A){
    'use strict';
    const maxBytes=64*1024*1024;
    const workerUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('./scenery_collision_worker.js',document.currentScript.src).href:null;
    const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
    function parse(buffer){
        if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<16||buffer.byteLength>maxBytes)throw Error('Invalid collision asset size');
        const h=new DataView(buffer),v=h.getUint32(4,true),t=h.getUint32(8,true),n=h.getUint32(12,true);
        if(h.getUint32(0,true)!==0x31435046||!v||v>2000000||!t||t>2000000||!n||n>2*t||16+12*v+12*t+32*n!==buffer.byteLength)throw Error('Invalid FPC1 header');
        const vertices=new Float32Array(buffer,16,3*v),indices=new Uint32Array(buffer,16+12*v,3*t),bounds=new Float32Array(buffer,16+12*v+12*t,6*n),children=new Int32Array(buffer,16+12*v+12*t+24*n,2*n);
        for(const x of vertices)if(!Number.isFinite(x)||Math.abs(x)>1e5)throw Error('Invalid vertex');
        for(const x of indices)if(x>=v)throw Error('Invalid triangle index');
        // Validate the tree, contiguous leaf coverage and actual triangle bounds.
        let nextNode=0,nextTriangle=0;
        function visit(i,parent,depth){
            if(i!==nextNode++||i>=n||depth>48)throw Error('Invalid BVH topology');
            const b=i*6;
            for(let j=0;j<3;j++)if(!Number.isFinite(bounds[b+j])||!Number.isFinite(bounds[b+j+3])||bounds[b+j]>bounds[b+j+3]||(parent>=0&&(bounds[b+j]<bounds[parent+j]||bounds[b+j+3]>bounds[parent+j+3])))throw Error('Invalid BVH bounds');
            const l=children[2*i],r=children[2*i+1];
            if(l<0){const start=-l-1;if(start!==nextTriangle||r<1||r>16||start+r>t)throw Error('Invalid BVH leaf');
                nextTriangle+=r;
                for(let k=3*start;k<3*(start+r);k++)for(let j=0;j<3;j++){const x=vertices[3*indices[k]+j];if(x<bounds[b+j]||x>bounds[b+j+3])throw Error('Triangle outside BVH leaf');}
            }else{visit(l,b,depth+1);visit(r,b,depth+1);}
        }
        visit(0,-1,0);if(nextNode!==n||nextTriangle!==t)throw Error('Incomplete BVH');
        return {vertices,indices,bounds,children,triangleCount:t,nodeCount:n,byteLength:buffer.byteLength};
    }
    function parseAsync(buffer,signal){
        if(!(buffer instanceof ArrayBuffer))return Promise.reject(Error('Invalid collision asset buffer'));
        if(typeof Worker==='undefined'||!workerUrl)return Promise.resolve().then(()=>parse(buffer));
        if(buffer.byteLength>maxBytes)return Promise.reject(Error('Collision asset exceeds size limit'));
        return new Promise((resolve,reject)=>{
            const worker=new Worker(workerUrl);let done=false;
            const finish=(error,data)=>{if(done)return;done=true;signal?.removeEventListener('abort',cancel);worker.terminate();if(error)reject(error);else{try{
                if(!(data instanceof ArrayBuffer)||data.byteLength<16||data.byteLength>maxBytes)throw Error('Invalid collision worker result');
                const h=new DataView(data),v=h.getUint32(4,true),t=h.getUint32(8,true),n=h.getUint32(12,true);
                if(h.getUint32(0,true)!==0x31435046||!v||v>2000000||!t||t>2000000||!n||n>2*t||16+12*v+12*t+32*n!==data.byteLength)throw Error('Invalid collision worker header');
                resolve({vertices:new Float32Array(data,16,3*v),indices:new Uint32Array(data,16+12*v,3*t),bounds:new Float32Array(data,16+12*v+12*t,6*n),children:new Int32Array(data,16+12*v+12*t+24*n,2*n),triangleCount:t,nodeCount:n,byteLength:data.byteLength});
            }catch(error){reject(Error('Invalid collision worker result: '+error.message));}}};
            const cancel=()=>finish(new DOMException('Collision loading cancelled','AbortError'));
            worker.onmessage=e=>e.data.error?finish(Error(e.data.error)):finish(null,e.data.buffer);worker.onerror=()=>finish(Error('Collision worker unavailable'));
            signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted){cancel();return;}try{worker.postMessage(buffer,[buffer]);}catch(error){finish(error);}
        });
    }
    async function load(url,signal){
        const r=await fetch(url,{signal,cache:'no-store'});if(!r.ok)throw Error('Collision asset HTTP '+r.status);
        if(Number(r.headers.get('content-length'))>maxBytes)throw Error('Collision asset exceeds size limit');
        // Local assets only; stream cap also covers missing Content-Length.
        if(!r.body?.getReader)return parseAsync(await r.arrayBuffer(),signal);
        const reader=r.body.getReader(),chunks=[];let size=0;
        try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error('Collision asset exceeds size limit');}chunks.push(value);}}
        finally{reader.releaseLock();}
        const data=new Uint8Array(size);let off=0;for(const c of chunks){data.set(c,off);off+=c.length;}return parseAsync(data.buffer,signal);
    }
    function triangle(mesh,i){return [0,1,2].map(j=>{const k=mesh.indices[i*3+j]*3;return [mesh.vertices[k],mesh.vertices[k+1],mesh.vertices[k+2]];});}
    function faceNormal(p,q,tri,radius,fraction){
        const [a,b,c]=tri;let n=cross(sub(b,a),sub(c,a));const len=Math.hypot(...n);if(len<1e-12||fraction===0)return null;n=n.map(x=>x/len);
        const center=lerp(p,q,fraction),d=dot(sub(center,a),n);
        // Edge/corner contacts may have a different normal: use hard stop.
        if(Math.abs(Math.abs(d)-radius)>Math.max(1e-6,radius*.02))return null;
        const contact=center.map((x,i)=>x-d*n[i]);
        for(const [u,v] of [[a,b],[b,c],[c,a]])if(dot(cross(sub(v,u),sub(contact,u)),n)<-1e-9)return null;
        n=n.map(x=>x*Math.sign(d));return dot(n,sub(q,p))<0?n:null;
    }
    const partitionRoots=new WeakMap();
    function largeMeshPartitions(mesh){
        let roots=partitionRoots.get(mesh);if(roots)return roots;
        roots=[];
        // Preorder leaves of a depth-four cut of the validated tree. They
        // cover every triangle exactly once, with original traversal order.
        function visit(i,depth){const l=mesh.children[2*i],r=mesh.children[2*i+1];if(depth===4||l<0){roots.push(i);return;}visit(l,depth+1);visit(r,depth+1);}
        visit(0,0);partitionRoots.set(mesh,roots);return roots;
    }
    function sweep(mesh,p,q,radius,sidedness='double',stats=null,budget=null){
        if(!['double','front','back'].includes(sidedness))throw Error('Invalid collision sidedness');
        if(!mesh||![...p,...q,radius].every(Number.isFinite)||radius<=0)return null;
        const r2=radius*radius,stack=[0];let best=null,fraction=1;
        // Optional observational work budget. A stopped traversal is never a
        // complete miss; any returned contact is only a confirmed partial hit.
        if(budget&&!stats)throw Error('Bounded sweep requires work diagnostics');
        const work=stats;
        const positive=budget?.positiveOnly===true;
        const limited=budget?()=>(budget.now()>=budget.deadline||
            (work.nodes??0)>=budget.nodes||(work.triangles??0)>=budget.triangles):null;
        // For native positive-only sweeps the endpoint never shortens; avoid
        // allocating an interpolated vector for each partition/leaf visited.
        const segmentMin=positive?p.map((v,j)=>Math.min(v,q[j])-radius):null,segmentMax=positive?p.map((v,j)=>Math.max(v,q[j])+radius):null;
        function overlapsFixed(i){const b=i*6;for(let j=0;j<3;j++)if(segmentMax[j]<mesh.bounds[b+j]||segmentMin[j]>mesh.bounds[b+j+3])return false;return true;}
        if(positive&&mesh.triangleCount>200000){
            // Reuse a compact partition index without duplicating mesh or
            // triangle storage. AABB rejection cannot remove a possible hit.
            if(limited()){work.incomplete=true;return null;}
            if(!overlapsFixed(0)){work.partitionRejects=(work.partitionRejects??0)+1;return null;}
            stack.length=0;const roots=largeMeshPartitions(mesh);
            for(let i=roots.length-1;i>=0;i--){
                if(limited()){work.incomplete=true;return null;}
                work.partitionRootsTested=(work.partitionRootsTested??0)+1;
                if(overlapsFixed(roots[i])){stack.push(roots[i]);work.partitionRootsSelected=(work.partitionRootsSelected??0)+1;}
                else work.partitionRejects=(work.partitionRejects??0)+1;
            }
        }
        while(stack.length){if(limited?.()){work.incomplete=true;return best;}const i=stack.pop(),b=i*6,end=positive?q:lerp(p,q,fraction);let overlap=true;
            if(work)work.nodes=(work.nodes??0)+1;
            for(let j=0;j<3;j++)if(Math.max(p[j],end[j])+radius<mesh.bounds[b+j]||Math.min(p[j],end[j])-radius>mesh.bounds[b+j+3]){overlap=false;break;}
            if(!overlap)continue;
            const l=mesh.children[2*i],r=mesh.children[2*i+1];if(l>=0){
                // The segmented FPC1 root hierarchy already bounds every
                // partition. Test both child bounds before descending; never
                // omit a potentially intersecting subtree or change hit order.
                if(budget?.positiveOnly){for(const child of [r,l]){if(overlapsFixed(child))stack.push(child);else work.partitionRejects=(work.partitionRejects??0)+1;}}
                else stack.push(r,l);continue;
            }
            for(let k=-l-1;k<-l-1+r;k++){
                if(limited?.()){work.incomplete=true;return best;}
                if(work)work.triangles=(work.triangles??0)+1;
                const tri=triangle(mesh,k);
                if(sidedness!=='double'){
                    let n=cross(sub(tri[1],tri[0]),sub(tri[2],tri[0]));const length=Math.hypot(...n),sign=sidedness==='front'?1:-1;if(length<1e-12)continue;n=n.map(x=>x/length);
                    if(sign*dot(sub(p,tri[0]),n)<-1e-9||sign*dot(sub(q,p),n)>1e-9)continue;
                }
                const sweepEnd=positive?q:lerp(p,q,fraction);
                if(!T.sweptSphereHitsTriangle(p,sweepEnd,tri,r2))continue;
                let lo=0,hi=fraction;
                if(T.sweptSphereHitsTriangle(p,p,tri,r2)){
                    if(budget?.allowInitialEscape){
                        const move=sub(sweepEnd,p),normal=cross(sub(tri[1],tri[0]),sub(tri[2],tri[0]));
                        // The gradient of squared distance to a convex triangle
                        // is twice the separation vector. A nonnegative
                        // directional derivative cannot move deeper into it.
                        // Degenerate triangles remain conservative hard stops.
                        if(dot(normal,normal)>1e-16&&dot(move,move)>1e-16&&dot(T.pointTriangleDelta(p,...tri),move)>=0)continue;
                    }
                    hi=0;
                }
                // Native hard-stop callers only need a proven positive.
                // Do not spend the remaining physics budget refining an impact
                // fraction or normal that will not be consumed.
                if(budget?.positiveOnly)return {fraction:null,normal:null,triangle:k};
                if(hi!==0)for(let step=0;step<16;step++){const mid=(lo+hi)/2;if(T.sweptSphereHitsTriangle(p,lerp(p,q,mid),tri,r2))hi=mid;else lo=mid;}
                fraction=hi;best={fraction:hi,normal:faceNormal(p,q,tri,radius,hi),triangle:k};if(hi===0)return best;
            }
        }
        return best;
    }
    // RF uses the same validated BVH but never the aircraft sphere or sidedness.
    // Intersections are exact two-sided segment/triangle tests. Fresnel is a
    // conservative capsule envelope over the portion of the ray near a leaf.
    const rfMaterials=Object.freeze({
        unknown:[12,22,12],concrete:[14,24,20],reinforcedConcrete:[22,36,35],
        brick:[9,16,15],metal:[35,55,60],glass:[3,6,5],wood:[4,8,8]
    }); // illustrative dB at 868/5800 MHz and nominal dB/m, not measurements
    function normalizeRf(value={}){
        if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['material','thicknessM','surfaceLossDb','lossDbPerM'].includes(k)))throw Error('Invalid scenery RF material');
        const material=value.material??'unknown';if(!Object.hasOwn(rfMaterials,material))throw Error('Invalid scenery RF material');
        for(const [key,min,max] of [['thicknessM',.01,20],['surfaceLossDb',0,100],['lossDbPerM',0,100]])if(value[key]!==undefined&&(!Number.isFinite(value[key])||value[key]<min||value[key]>max))throw Error('Invalid scenery RF '+key);
        return {...value,material};
    }
    function rfLoss(profile,frequency,cosine){
        const [lo,hi,perM]=rfMaterials[profile.material];
        const mix=Math.max(0,Math.min(1,Math.log(frequency/868)/Math.log(5800/868)));
        const surface=profile.surfaceLossDb??lo+(hi-lo)*mix;
        const thickness=profile.thicknessM===undefined?0:profile.thicknessM/Math.max(.2,cosine);
        return Math.min(100,surface+thickness*(profile.lossDbPerM??perM)*(profile.lossDbPerM===undefined?1+.5*mix:1));
    }
    // An unclassified scan provides surface intersections, not a wall survey.
    // Treat those hits as one effective NLOS estimate with diminishing added
    // loss. Explicit materials/thickness/overrides retain their per-wall model.
    // Coefficients are simulator assumptions, not a multipath calculation.
    function rfCrossing(profile,frequency,cosine){
        return {lossDb:rfLoss(profile,frequency,cosine),assumed:profile.material==='unknown'&&
            profile.thicknessM===undefined&&profile.surfaceLossDb===undefined&&profile.lossDbPerM===undefined};
    }
    function rfPathLoss(hits,frequency,fresnel=false){
        let explicit=0,unknown=0;
        for(const hit of hits){if(hit.assumed)unknown++;else explicit+=hit.lossDb;}
        const mix=Math.max(0,Math.min(1,Math.log(frequency/868)/Math.log(5800/868)));
        const assumedLossDb=unknown?rfLoss({material:'unknown'},frequency,1)+(5+2*mix)*Math.log2(unknown):0;
        return {lossDb:Math.min(160,explicit+assumedLossDb+(!hits.length&&fresnel?4:0)),
            assumedCrossings:unknown,assumedLossDb};
    }
    function rfBoxInterval(bounds,offset,p,d,pad=0){
        let lo=0,hi=1;
        for(let j=0;j<3;j++){
            const a=bounds[offset+j]-pad,b=bounds[offset+j+3]+pad;
            if(Math.abs(d[j])<1e-12){if(p[j]<a||p[j]>b)return null;continue;}
            const t=(a-p[j])/d[j],u=(b-p[j])/d[j];lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));if(lo>hi)return null;
        }
        return [lo,hi];
    }
    function rfIntersection(p,d,tri,length){
        const [a,b,c]=tri,u=sub(b,a),v=sub(c,a),h=cross(d,v),det=dot(u,h),n=cross(u,v),norm=Math.hypot(...n);
        if(norm<1e-12||Math.abs(det)<norm*length*1e-10)return null;
        const s=sub(p,a),i=dot(s,h)/det,j=dot(d,cross(s,u))/det,t=dot(v,cross(s,u))/det;
        if(i< -1e-8||j< -1e-8||i+j>1+1e-8||t<=1e-9||t>=1-1e-9)return null;
        return {fraction:t,cosine:Math.min(1,Math.abs(det)/(norm*length)),normal:n.map(x=>x/norm)};
    }
    // A traversal owns one immutable ray and one validated mesh snapshot.
    // Keep the node stack AND the leaf cursor across time slices; restarting a
    // partially visited leaf can otherwise exhaust the same budget forever.
    function createRfTraversal(mesh,p,q,scale,frequency,fraction){
        p=[...p];q=[...q];
        const d=sub(q,p),length=Math.hypot(...d),distance=length*scale,hits=[];
        let fresnel=false,phase='line',leaf=null;
        const stack=[0];
        const coefficient=fraction*Math.sqrt(299.792458/frequency*distance)/scale;
        const radius=t=>coefficient*Math.sqrt(Math.max(0,t*(1-t)));
        const maxRadius=(lo,hi)=>radius(Math.max(lo,Math.min(hi,.5)));
        if(length<1e-9||!mesh?.bounds||!mesh?.children)phase='limited';
        else if(!rfBoxInterval(mesh.bounds,0,p,d,maxRadius(0,1)))phase='done';
        function advance(budget){
            const clock=budget.clock??(()=>performance.now());
            const expired=()=>budget.deadline!==undefined&&clock()>=budget.deadline;
            while(phase==='line'||phase==='fresnel'){
                if(!leaf&&!stack.length){
                    if(phase==='line'&&fraction>0&&!hits.length){phase='fresnel';stack.push(0);continue;}
                    phase='done';break;
                }
                // A hard crossing cap is terminal; never present it as a
                // resumable time slice or a fully evaluated clear path.
                if(hits.length>=128){phase='limited';break;}
                if(leaf){
                    if(budget.triangles<=0||expired())break;
                    const k=leaf.next++;budget.triangles--;
                    if(phase==='line'){
                        const hit=rfIntersection(p,d,triangle(mesh,k),length);
                        if(hit){hits.push({...hit,triangle:k});if(fraction>0)fresnel=true;}
                    }else if(leaf.r>0&&T.sweptSphereHitsTriangle(leaf.a,leaf.b,triangle(mesh,k),leaf.r*leaf.r)){
                        fresnel=true;phase='done';
                    }
                    if(leaf.next===leaf.end)leaf=null;
                    continue;
                }
                if(budget.nodes<=0||expired())break;
                budget.nodes--;const node=stack.pop(),offset=node*6;
                let near=null,r=0;
                if(phase==='line'){if(!rfBoxInterval(mesh.bounds,offset,p,d))continue;}
                else{
                    const interval=rfBoxInterval(mesh.bounds,offset,p,d,maxRadius(0,1));if(!interval)continue;
                    r=maxRadius(...interval);near=rfBoxInterval(mesh.bounds,offset,p,d,r);if(!near)continue;
                }
                const left=mesh.children[node*2],right=mesh.children[node*2+1];
                if(left>=0){stack.push(right,left);continue;}
                leaf={next:-left-1,end:-left-1+right,...(near?{a:lerp(p,q,near[0]),b:lerp(p,q,near[1]),r}:{})};
            }
            // Sort a copy: an in-progress traversal retains its raw hits and
            // deduplicates all accumulated crossings, not just this slice.
            const unique=[];
            for(const hit of [...hits].sort((a,b)=>a.fraction-b.fraction)){
                const last=unique.at(-1),copy={...hit,normal:[...hit.normal]};
                if(last&&(hit.fraction-last.fraction)*distance<=.01){if(hit.cosine>last.cosine)unique[unique.length-1]=copy;}
                else unique.push(copy);
            }
            return {hits:unique,fresnel,complete:phase==='done'};
        }
        return {advance,get pending(){return phase==='line'||phase==='fresnel';}};
    }
    function rfTrace(mesh,p,q,scale,frequency,fraction,budget){
        return createRfTraversal(mesh,p,q,scale,frequency,fraction).advance(budget);
    }
    // Exact-ray, per-mesh LRU. Weak keys do not pin unloaded collision assets.
    // Never round positions or frequencies: a changed ray may cross an opening.
    function createRfTraversalCache(maxPerMesh=4){
        if(!Number.isInteger(maxPerMesh)||maxPerMesh<1||maxPerMesh>16)throw Error('Invalid RF traversal cache budget');
        let meshes=new WeakMap();
        function trace(mesh,p,q,scale,frequency,fraction,budget){
            let cache=meshes.get(mesh);if(!cache){cache=new Map();meshes.set(mesh,cache);}
            const key=JSON.stringify([p,q,scale,frequency,fraction]);
            let traversal=cache.get(key);const reused=!!traversal;
            if(!traversal)traversal=createRfTraversal(mesh,p,q,scale,frequency,fraction);
            cache.delete(key);cache.set(key,traversal);
            if(cache.size>maxPerMesh)cache.delete(cache.keys().next().value);
            const result=traversal.advance(budget);
            return {...result,pending:traversal.pending,reused};
        }
        return {trace,clear(){meshes=new WeakMap();}};
    }
    // Same WGS84 local ENU transform as scenery_alignment.modelMatrix,
    // including clockwise heading and the Cesium model's uniform scale.
    const rad=Math.PI/180;
    function ecef(lon,lat,h){const x=lon*rad,y=lat*rad,s=Math.sin(y),c=Math.cos(y),n=6378137/Math.sqrt(1-.0066943799901413165*s*s);return [(n+h)*c*Math.cos(x),(n+h)*c*Math.sin(x),(n*(1-.0066943799901413165)+h)*s];}
    function transform(a){const lon=a.longitude*rad,lat=a.latitude*rad,origin=ecef(a.longitude,a.latitude,a.ellipsoidHeightM),rotation=A.rotationMatrix(a);
        const east=[-Math.sin(lon),Math.cos(lon),0],north=[-Math.sin(lat)*Math.cos(lon),-Math.sin(lat)*Math.sin(lon),Math.cos(lat)],up=[Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)];
        return {local(p){const d=sub(ecef(p.longitude,p.latitude,p.height),origin),enu=[dot(d,east),dot(d,north),dot(d,up)];
            return [0,1,2].map(j=>(rotation[j]*enu[0]+rotation[3+j]*enu[1]+rotation[6+j]*enu[2])/a.scale);},
            normal(n){return n?{east:dot(rotation.slice(0,3),n),north:dot(rotation.slice(3,6),n),up:dot(rotation.slice(6,9),n)}:null;},scale:a.scale};
    }
    function contact(mesh,frame,from,to,radius=.25,sidedness='double'){const hit=sweep(mesh,frame.local(from),frame.local(to),radius/frame.scale,sidedness);return hit?{kind:'scenery',fraction:hit.fraction,normal:frame.normal(hit.normal),triangle:hit.triangle}:false;}
    function visualize(C,viewer,mesh,matrix){
        if(mesh.vertices.length*8+mesh.indices.length*8>128*1024*1024)throw Error('Collision visualization exceeds the preview memory budget');
        const positions=new Float64Array(mesh.vertices),indices=new Uint32Array(mesh.indices.length*2);
        for(let i=0,j=0;i<mesh.indices.length;i+=3){const [a,b,c]=mesh.indices.subarray(i,i+3);indices.set([a,b,b,c,c,a],j);j+=6;}
        const geometry=new C.Geometry({attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:positions})},indices,primitiveType:C.PrimitiveType.LINES,boundingSphere:C.BoundingSphere.fromVertices(positions)});
        const primitive=new C.Primitive({geometryInstances:new C.GeometryInstance({geometry,attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(C.Color.ORANGE.withAlpha(.8))}}),appearance:new C.PerInstanceColorAppearance({flat:true,translucent:true}),modelMatrix:matrix,asynchronous:false,allowPicking:false});
        viewer.scene.primitives.add(primitive);return primitive;
    }
    // Explicitly imported, regional RF-only proxies. The declared coverage is
    // producer evidence, not proof of survey completeness. No renderer or network.
    function createBuildingRf(){
        const cell=250,maxBuildings=4096,maxCells=256,maxCandidates=128,maxResident=256;
        let enabled=false,data=null,revision=0,pending=new Set(),scheduled=false;
        const cache=new Map(),traversals=createRfTraversalCache();let hits=0,misses=0,evictions=0,queries=0,incomplete=0;
        const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
        const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=512;
        const box=v=>Array.isArray(v)&&v.length===4&&v.every(x=>finite(x,-5000,5000))&&v[0]<v[2]&&v[1]<v[3];
        const contains=(b,x,y,pad=0)=>x>=b[0]+pad&&x<=b[2]-pad&&y>=b[1]+pad&&y<=b[3]-pad;
        const corners=b=>[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]];
        function cells(b){const result=[];for(let x=Math.floor(b[0]/cell);x<=Math.floor(b[2]/cell);x++)for(let y=Math.floor(b[1]/cell);y<=Math.floor(b[3]/cell);y++)result.push(`${x}:${y}`);return result;}
        function convex(p){
            if(!Array.isArray(p)||p.length<3||p.length>8||p.some(v=>!Array.isArray(v)||v.length!==2||!v.every(x=>finite(x,-5000,5000))))return false;
            // Every other vertex must be strictly left of every directed edge.
            // This rejects clockwise, concave, duplicate and self-crossing rings.
            return p.every((a,i)=>{const b=p[(i+1)%p.length];return p.every((c,j)=>j===i||j===(i+1)%p.length||(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])>1e-6);});
        }
        function inside(b,p){return p[2]>=b.baseM&&p[2]<=b.roofM&&b.footprint.every((a,i)=>{const q=b.footprint[(i+1)%b.footprint.length];return (q[0]-a[0])*(p[1]-a[1])-(q[1]-a[1])*(p[0]-a[0])>=0;});}
        function meshFor(b){
            const n=b.footprint.length,vertices=new Float64Array([...b.footprint.flatMap(([x,y])=>[x,y,b.baseM]),...b.footprint.flatMap(([x,y])=>[x,y,b.roofM])]);
            const triangles=[];for(let i=0;i<n;i++){const j=(i+1)%n;triangles.push(i,j,j+n,i,j+n,i+n);}
            for(let i=1;i<n-1;i++)triangles.push(n,n+i,n+i+1,0,i+1,i);
            const indices=new Uint32Array(triangles),bounds=[],children=[];
            function visit(start,count){const node=children.length/2;children.push(0,0);const bb=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
                for(let i=start*3;i<(start+count)*3;i++)for(let j=0;j<3;j++){const v=vertices[indices[i]*3+j];bb[j]=Math.min(bb[j],v);bb[j+3]=Math.max(bb[j+3],v);}bounds.push(...bb);
                if(count<=16){children[node*2]=-start-1;children[node*2+1]=count;}
                else{const left=Math.floor(count/2);children[node*2]=visit(start,left);children[node*2+1]=visit(start+left,count-left);}return node;
            }
            visit(0,indices.length/3);return {vertices,indices,bounds:new Float64Array(bounds),children:new Int32Array(children)};
        }
        function reset(){revision++;cache.clear();traversals.clear();pending.clear();scheduled=false;hits=misses=evictions=queries=incomplete=0;}
        async function install(input,signal){
            const token=revision;const a=input?.anchor,s=input?.source;
            if(input?.schemaVersion!==1||input.frame!=='WGS84_ENU_METRES'||!a||!finite(a.longitude,-180,180)||!finite(a.latitude,-85,85)||!finite(a.heightM,-10000,20000)||
                !s||!['dataset','edition','attribution','license','horizontalReference','verticalReference'].every(k=>text(s[k]))||typeof input.coverageComplete!=='boolean'||!box(input.coverage)||!Array.isArray(input.noData)||input.noData.length>64||input.noData.some(b=>!box(b)||!corners(b).every(p=>contains(input.coverage,...p)))||
                !Array.isArray(input.buildings)||input.buildings.length>maxBuildings)throw Error('Invalid building RF region (schema, source, coverage or limits)');
            const frame=transform({longitude:a.longitude,latitude:a.latitude,ellipsoidHeightM:a.heightM,rotationDeg:0,pitchDeg:0,rollDeg:0,scale:1,surveyEnu:true});
            const index=new Map(),ids=new Set(),buildings=[];let memberships=0;
            for(const raw of input.buildings){
                if(!raw||!text(raw.id)||ids.has(raw.id)||!convex(raw.footprint)||!raw.footprint.every(p=>contains(input.coverage,...p))||!finite(raw.baseM,-5000,5000)||!finite(raw.roofM,-5000,5000)||raw.roofM<=raw.baseM||raw.roofM-raw.baseM>1000)throw Error('Invalid building RF footprint or verified height');
                const footprint=raw.footprint.map(p=>p.slice()),xs=footprint.map(p=>p[0]),ys=footprint.map(p=>p[1]);
                const rect=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
                const b={id:raw.id,footprint,baseM:raw.baseM,roofM:raw.roofM,material:normalizeRf({material:raw.material??'unknown'}),rect,bounds:[rect[0],rect[1],raw.baseM,rect[2],rect[3],raw.roofM]};
                const keys=cells(rect);if(keys.length>64||(memberships+=keys.length)>16384)throw Error('Building RF spatial index budget exceeded');
                ids.add(b.id);buildings.push(b);for(const key of keys){if(!index.has(key))index.set(key,[]);index.get(key).push(b);}
                if(buildings.length%128===0){await new Promise(r=>setTimeout(r,0));signal?.throwIfAborted?.();if(token!==revision)throw Error('Building RF configuration changed');}
            }
            signal?.throwIfAborted?.();if(token!==revision)throw Error('Building RF configuration changed');
            reset();data={frame,source:{dataset:s.dataset,edition:s.edition,attribution:s.attribution,license:s.license,horizontalReference:s.horizontalReference,verticalReference:s.verticalReference},coverage:input.coverage.slice(),coverageComplete:input.coverageComplete,noData:input.noData.map(b=>b.slice()),buildings,index};return status();
        }
        function configure(value){if(typeof value!=='boolean')throw Error('Invalid building RF setting');if(enabled!==value){enabled=value;reset();}return status();}
        function clear(){reset();data=null;return status();}
        function status(){return {enabled,loaded:!!data,source:data?.source??null,coverage:data?.coverage??null,coverageComplete:data?.coverageComplete??false,buildings:data?.buildings.length??0,indexCells:data?.index.size??0,resident:cache.size,pending:pending.size,hits,misses,evictions,queries,incomplete};}
        function load(b){let mesh=cache.get(b.id);if(mesh){cache.delete(b.id);cache.set(b.id,mesh);return mesh;}
            if(cache.size>=maxResident){cache.delete(cache.keys().next().value);evictions++;}mesh=meshFor(b);cache.set(b.id,mesh);return mesh;}
        function schedule(){if(scheduled||!pending.size)return;scheduled=true;const token=revision;setTimeout(()=>{if(token!==revision)return;scheduled=false;for(let i=0;i<8&&pending.size;i++){const b=pending.values().next().value;pending.delete(b);load(b);}schedule();},0);}
        function select(from,to,frequency,fraction){
            if(!data)return {complete:false,reason:'No building RF region loaded',candidates:[]};
            const p=data.frame.local(from),q=data.frame.local(to),d=q.map((v,i)=>v-p[i]),distance=Math.hypot(...d),pad=fraction*Math.sqrt(299.792458/frequency*distance/4);
            if(!Number.isFinite(pad)||distance<1||distance>50000||Math.hypot(...p)>100000||Math.hypot(...q)>100000)return {complete:false,reason:'Building RF path outside supported geometry',candidates:[]};
            const rect=[Math.min(p[0],q[0])-pad,Math.min(p[1],q[1])-pad,Math.max(p[0],q[0])+pad,Math.max(p[1],q[1])+pad];
            // Clamp to coverage before enumerating cells: far-away paths must not
            // create a global grid. Coverage tests use the whole ECEF ray envelope.
            let complete=data.coverageComplete&&contains(data.coverage,p[0],p[1],pad)&&contains(data.coverage,q[0],q[1],pad),reason=complete?null:'Building RF coverage incomplete';
            if(data.noData.some(b=>rfBoxInterval([b[0],b[1],-1e12,b[2],b[3],1e12],0,p,d,pad))){complete=false;reason='Building RF no-data region';}
            const clipped=[Math.max(rect[0],data.coverage[0]),Math.max(rect[1],data.coverage[1]),Math.min(rect[2],data.coverage[2]),Math.min(rect[3],data.coverage[3])];
            if(clipped[0]>clipped[2]||clipped[1]>clipped[3])return {complete:false,reason,candidates:[]};
            const keys=cells(clipped).filter(key=>{const [x,y]=key.split(':').map(Number);return rfBoxInterval([x*cell,y*cell,-1e12,(x+1)*cell,(y+1)*cell,1e12],0,p,d,pad);}),seen=new Set(),candidates=[];let checked=0;
            outer:for(const key of keys.slice(0,maxCells))for(const b of data.index.get(key)??[]){if(seen.has(b.id))continue;seen.add(b.id);if(++checked>1024){complete=false;reason='Building RF index budget';break outer;}
                const interval=rfBoxInterval(b.bounds,0,p,d,pad);if(interval){if(candidates.length>=maxCandidates){complete=false;reason='Building RF candidate budget';break outer;}candidates.push({b,interval});}}
            if(keys.length>maxCells){complete=false;reason='Building RF cell budget';}return {complete,reason,candidates,p,q,distance};
        }
        async function warm(from,to,frequency,fraction,signal){if(!enabled)return;const token=revision;const {candidates}=select(from,to,frequency,fraction);let n=0;
            for(const {b} of candidates){signal?.throwIfAborted?.();if(token!==revision)throw Error('Building RF configuration changed');pending.delete(b);load(b);if(++n%8===0)await new Promise(r=>setTimeout(r,0));}}
        function trace(from,to,frequency,fraction,budget,overlaps=[]){
            if(!enabled)return null;queries++;const selected=select(from,to,frequency,fraction),crossings=[];let {complete,reason}=selected,fresnel=false,suppressed=0,pendingTraversals=0,reusedTraversals=0;
            for(const {b,interval} of selected.candidates){
                if(overlaps.some(r=>r[0]<=interval[1]&&r[1]>=interval[0])){suppressed++;complete=false;reason='Building RF overlaps custom scenery; proxy omitted';continue;}
                const mesh=cache.get(b.id);if(!mesh){misses++;if(pending.size<maxResident)pending.add(b);complete=false;reason='Building RF geometry pending';continue;}
                hits++;cache.delete(b.id);cache.set(b.id,mesh);
                if(inside(b,selected.p)||inside(b,selected.q)){complete=false;reason='Building RF endpoint inside proxy';}
                const result=traversals.trace(mesh,selected.p,selected.q,1,frequency,fraction,budget);if(result.pending)pendingTraversals++;if(result.reused)reusedTraversals++;if(!result.complete){complete=false;reason='Building RF work limit';}fresnel||=result.fresnel;
                for(const hit of result.hits){if(crossings.length>=128){complete=false;reason='Building RF crossing limit';break;}crossings.push({id:b.id,material:b.material.material,at:hit.fraction*selected.distance,...rfCrossing(b.material,frequency,hit.cosine)});}
                if(crossings.length>=128){complete=false;reason='Building RF crossing limit';break;}
            }
            schedule();if(!complete)incomplete++;return {complete,reason,crossings,fresnel,suppressed,candidates:selected.candidates.length,pendingTraversals,reusedTraversals};
        }
        return {install,configure,clear,status,warm,trace};
    }
    return {parse,parseAsync,load,sweep,transform,contact,visualize,maxBytes,rfTrace,createRfTraversal,createRfTraversalCache,rfBoxInterval,normalizeRf,rfLoss,rfCrossing,rfPathLoss,createBuildingRf};
});
