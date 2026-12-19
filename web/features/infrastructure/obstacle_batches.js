(function(root,factory){
    if(typeof module==='object'&&module.exports)module.exports=factory(require('./obstacle_batch_meshes.generated.js'));
    else root.FPVObstacleBatches=factory(root.FPVObstacleBatchMeshes);
})(globalThis,function(catalog){
    'use strict';
    const CELL=2500, MAX_INSTANCES=48, MAX_VERTICES=60000, MAX_LINE_VERTICES=4096;
    const cell=p=>[p.x,p.y,p.z].map(v=>Math.floor(v/CELL)).join(':');
    const valid=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);
    const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    const templates=new Map();
    function template(asset){
        if(!templates.has(asset)){
            const data=catalog?.[asset];if(!data)return null;
            templates.set(asset,{positions:new Float32Array(bytes(data.positions).buffer),
                normals:new Float32Array(bytes(data.normals).buffer),indices:new Uint16Array(bytes(data.indices).buffer),color:data.color});
        }
        return templates.get(asset);
    }
    // Visual templates are deliberately separate from the immutable GLB data.
    // Cluster positions in unit-height space; retain extrema and all surviving
    // faces, including thin members. Fall back to the preceding level if a
    // reduction would erase the height or produce no useful mesh.
    const lodTemplates=new WeakMap();
    function reduced(t,step){
        const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let i=0;i<t.positions.length;i++) {const k=i%3;lo[k]=Math.min(lo[k],t.positions[i]);hi[k]=Math.max(hi[k],t.positions[i]);}
        const cells=new Map(),vertices=[],remap=[];
        for(let i=0;i<t.positions.length;i+=3){
            const v=Array.from(t.positions.subarray(i,i+3));
            // Do not merge opposite exterior faces into an interior vertex.
            const key=v.map((x,k)=>x===lo[k]?'min':x===hi[k]?'max':Math.round((x-lo[k])/step)).join(':');
            let c=cells.get(key);if(!c){c={id:vertices.length,sum:[0,0,0],count:0};cells.set(key,c);vertices.push(c);}
            c.count++;for(let k=0;k<3;k++)c.sum[k]+=v[k];remap.push(c.id);
        }
        const points=vertices.map(c=>c.sum.map(x=>x/c.count)),out=[],seen=new Set();
        for(let i=0;i<t.indices.length;i+=3){const ids=Array.from(t.indices.subarray(i,i+3),j=>remap[j]);
            if(new Set(ids).size!==3)continue;
            const [a,b,c]=ids.map(j=>points[j]),u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
            const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n);
            if(length<1e-10)continue;const key=[...ids].sort((x,y)=>x-y).join(':');if(seen.has(key))continue;seen.add(key);
            out.push({points:[a,b,c],normal:n.map(x=>x/length)});
        }
        if(!out.length||out.length>=t.indices.length/3)return t;
        const positions=new Float32Array(out.length*9),normals=new Float32Array(out.length*9),indices=new Uint16Array(out.length*3);
        out.forEach((f,i)=>f.points.forEach((v,j)=>{positions.set(v,i*9+j*3);normals.set(f.normal,i*9+j*3);indices[i*3+j]=i*3+j;}));
        for(let k=0;k<3;k++){let a=Infinity,b=-Infinity;for(let i=k;i<positions.length;i+=3){a=Math.min(a,positions[i]);b=Math.max(b,positions[i]);}
            if(Math.abs(a-lo[k])>1e-6||Math.abs(b-hi[k])>1e-6)return t;}
        return {positions,normals,indices,color:t.color};
    }
    function visualTemplate(t,level){if(!level)return t;let variants=lodTemplates.get(t);
        if(!variants){const medium=reduced(t,.018),far=reduced(t,.045);variants=[t,medium,far.indices.length<medium.indices.length?far:medium];lodTemplates.set(t,variants);}
        if(level===3&&!variants[3]){let ultra=variants[2];for(const step of [.09,.16,.25]){const candidate=reduced(t,step);if(candidate.indices.length<ultra.indices.length)ultra=candidate;}
            variants[3]=ultra;}
        return variants[level]??t;}
    function selectLod(distance,pixels,previous=0){
        if(!Number.isFinite(distance)||!Number.isFinite(pixels)||distance<=300)return 0;
        if(previous===0&& (distance<375||pixels>=26))return 0;
        if(distance<300||pixels>=36)return 0;
        if(previous!==2&&(distance<1500||pixels>=9))return 1;
        if(distance<1000||pixels>=14)return 1;
        return 2;
    }
    // Ultra-far is an adaptive visual budget, never a physical admission rule.
    // Use real projected size, not the already pressure-adjusted pixel count.
    const extents=new WeakMap();
    function visualExtent(t){if(!extents.has(t)){let radius=0;for(let i=0;i<t.positions.length;i+=3)radius=Math.max(radius,Math.hypot(t.positions[i],t.positions[i+1],t.positions[i+2]));extents.set(t,Math.max(1,2*radius));}return extents.get(t);}
    function selectUltraLod(distance,pixels,previous,pressure){
        if(!Number.isFinite(distance)||!Number.isFinite(pixels)||pressure<=0)return false;
        const limit=pressure>=2?5:3;
        return previous===3?distance>=2200&&pixels<=limit*1.4:distance>=3000&&pixels<=limit;
    }
    // CPU-only authoritative obstacle meshes. The broad phase is geographic
    // ECEF cells; each original unit-height template owns one reusable BVH.
    // No visual LOD, scene depth, readiness or frame-state dependency.
    const physicalTemplates=new WeakMap(), PHYSICAL_CELL=500;
    function physicalTemplate(t){if(physicalTemplates.has(t))return physicalTemplates.get(t);
        const faces=[];let extent=0;
        for(let i=0;i<t.indices.length;i+=3){const tri=Array.from(t.indices.subarray(i,i+3),k=>Array.from(t.positions.subarray(k*3,k*3+3)));
            const min=[0,1,2].map(k=>Math.min(...tri.map(v=>v[k]))),max=[0,1,2].map(k=>Math.max(...tri.map(v=>v[k])));
            for(const v of tri)extent=Math.max(extent,Math.hypot(...v));faces.push({tri,min,max});}
        function tree(items){const min=[0,1,2].map(k=>Math.min(...items.map(x=>x.min[k]))),max=[0,1,2].map(k=>Math.max(...items.map(x=>x.max[k])));
            if(items.length<=8)return {min,max,items};const axis=[0,1,2].sort((a,b)=>(max[b]-min[b])-(max[a]-min[a]))[0];
            items.sort((a,b)=>a.min[axis]+a.max[axis]-b.min[axis]-b.max[axis]);const half=items.length>>1;
            return {min,max,left:tree(items.slice(0,half)),right:tree(items.slice(half))};}
        const result={root:tree(faces),extent,triangles:faces.length};physicalTemplates.set(t,result);return result;
    }
    let templatesPrepared=false;
    async function prepareTemplates(yieldWork,valid=()=>true){
        if(templatesPrepared)return;
        for(const asset of Object.keys(catalog??{})){
            if(!valid())return;
            const t=template(asset);if(!t)continue;
            physicalTemplate(t);await yieldWork();if(!valid())return;
            if(!lodTemplates.has(t)){
                const medium=reduced(t,.018);await yieldWork();if(!valid())return;
                const far=reduced(t,.045);await yieldWork();if(!valid())return;
                if(!lodTemplates.has(t))lodTemplates.set(t,[t,medium,far.indices.length<medium.indices.length?far:medium]);
            }
            const variants=lodTemplates.get(t);
            if(!variants[3]){
                let ultra=variants[2];for(const step of [.09,.16,.25]){
                    const candidate=reduced(t,step);if(candidate.indices.length<ultra.indices.length)ultra=candidate;
                    await yieldWork();if(!valid())return;
                }
                variants[3]??=ultra;
            }
            await yieldWork();
        }
        if(valid())templatesPrepared=true;
    }
    function overlaps(a,b,min,max,r){return min.every((v,i)=>Math.max(a[i],b[i])+r>=v&&Math.min(a[i],b[i])-r<=max[i]);}
    function createPhysicalIndex(C,hitTriangle){
        let records=new Map(),grid=new Map(),metrics=null,revision=0;
        function cells(min,max,visit){for(let x=Math.floor(min[0]/PHYSICAL_CELL);x<=Math.floor(max[0]/PHYSICAL_CELL);x++)for(let y=Math.floor(min[1]/PHYSICAL_CELL);y<=Math.floor(max[1]/PHYSICAL_CELL);y++)for(let z=Math.floor(min[2]/PHYSICAL_CELL);z<=Math.floor(max[2]/PHYSICAL_CELL);z++)visit(`${x}:${y}:${z}`);}
        const arr=p=>[p.x,p.y,p.z];
        function replace(items){if(!hitTriangle)return;
            if(items.length===records.size&&items.every(item=>records.get(item.id)?.sig===(item.physicalSignature??item.signature)))return;
            const start=metrics?performance.now():0,next=new Map();let changed=false;
            // Prepare new transforms first; unchanged world-space records and
            // their cell membership are retained even while visuals rebuild.
            for(const item of items){const sig=item.physicalSignature??item.signature;let r=records.get(item.id);
                if(r?.sig!==sig){const mesh=physicalTemplate(item.t),radius=mesh.extent*item.entry.agl;
                    r={id:item.id,sig,mesh,scale:item.entry.agl,entity:item.entity,position:arr(item.position),radius,inverse:C.Matrix4.inverse(modelMatrix(C,item.position,item.entry.agl),new C.Matrix4()),cells:[]};
                    cells(r.position.map(v=>v-r.radius),r.position.map(v=>v+r.radius),key=>r.cells.push(key));
                    changed=true;if(metrics)metrics.builds++;
                }else if(metrics)metrics.reusedRecords++;
                next.set(item.id,r);
            }
            for(const [id,old] of records)if(next.get(id)!==old){
                changed=true;for(const key of old.cells){const bucket=grid.get(key);bucket?.delete(old);if(!bucket?.size)grid.delete(key);}
                if(metrics)metrics.removedRecords++;
            }
            for(const [id,r] of next)if(records.get(id)!==r){
                for(const key of r.cells){if(!grid.has(key))grid.set(key,new Set());grid.get(key).add(r);}
            }
            if(changed)revision++;
            records=next;if(metrics)metrics.buildMs+=performance.now()-start;
        }
        function collision(from,to,radius=.25,onlyId=null,excludeId=null,contactIds=null){if(!hitTriangle||!records.size||!from||!to||![from.longitude,from.latitude,from.height,to.longitude,to.latitude,to.height,radius].every(Number.isFinite)||radius<=0||radius>1)return false;
            const start=metrics?performance.now():0;if(metrics)metrics.queries++;
            try{const a=C.Cartesian3.fromDegrees(from.longitude,from.latitude,from.height),b=C.Cartesian3.fromDegrees(to.longitude,to.latitude,to.height),p=arr(a),q=arr(b);
                // Existing simulator sweeps are short; very long requests can
                // otherwise traverse an unbounded Cartesian volume.
                if(C.Cartesian3.distance(a,b)>15)return false;
                const candidates=new Set();cells(p.map((v,i)=>Math.min(v,q[i])-radius),p.map((v,i)=>Math.max(v,q[i])+radius),key=>{for(const r of grid.get(key)??[])candidates.add(r);});
                candidateLoop: for(const r of candidates){if((onlyId!==null&&r!==records.get(onlyId))||(excludeId!==null&&r===records.get(excludeId)))continue;if(!overlaps(p,q,r.position.map(v=>v-r.radius),r.position.map(v=>v+r.radius),radius))continue;
                    if(metrics)metrics.candidates++;
                    const local=v=>arr(C.Matrix4.multiplyByPoint(r.inverse,v,new C.Cartesian3())),u=local(a),v=local(b),rr=radius/r.scale,stack=[r.mesh.root];
                    while(stack.length){const n=stack.pop();if(!overlaps(u,v,n.min,n.max,rr))continue;
                        if(n.items){for(const f of n.items){if(!overlaps(u,v,f.min,f.max,rr))continue;if(metrics)metrics.triangleTests++;if(hitTriangle(u,v,f.tri,rr*rr)){if(metrics)metrics.contacts++;if(contactIds){contactIds.push(r.id);continue candidateLoop;}return true;}}}
                        else stack.push(n.left,n.right);}
                }return contactIds?contactIds.length>0:false;
            }finally{if(metrics)metrics.queryMs+=performance.now()-start;}
        }
        return {replace,collision,contactIds(from,to,radius=.25){const ids=[];collision(from,to,radius,null,null,ids);return ids;},available:!!hitTriangle,has:id=>records.has(id),revision:()=>revision,entities:()=>[...records.values()].map(r=>r.entity),
            setDiagnosticsEnabled(v){if(v)metrics??={builds:0,buildMs:0,reusedRecords:0,removedRecords:0,queries:0,queryMs:0,candidates:0,triangleTests:0,contacts:0};else metrics=null;},
            diagnostics(){return metrics?{...metrics,available:!!hitTriangle,objects:records.size,cells:grid.size,triangles:[...records.values()].reduce((n,r)=>n+r.mesh.triangles,0)}:null;}};
    }
    function supports(C,viewer){return !!(catalog&&C.Primitive&&C.Geometry&&C.GeometryInstance&&C.PerInstanceColorAppearance&&
        C.DistanceDisplayConditionGeometryInstanceAttribute&&C.ShowGeometryInstanceAttribute&&C.Matrix4&&C.Transforms&&
        viewer.scene.primitives?.add&&viewer.scene.primitives?.remove&&viewer.scene.preUpdate?.addEventListener);}
    function geometry(C,t){
        // Fresh geometry arrays: Cesium's combine pipeline transforms them in place.
        const positions=Float64Array.from(t.positions);
        return new C.Geometry({attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:positions}),
            normal:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:3,values:t.normals.slice()})},
            indices:t.indices.slice(),primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(positions)});
    }
    function modelMatrix(C,position,agl){
        const enu=C.Transforms.eastNorthUpToFixedFrame(position),
            axis=C.Matrix4.multiplyTransformation(C.Axis.Y_UP_TO_Z_UP,C.Axis.Z_UP_TO_X_UP,new C.Matrix4());
        return C.Matrix4.multiplyByUniformScale(C.Matrix4.multiply(enu,axis,new C.Matrix4()),agl,new C.Matrix4());
    }
    function modelItem(C,entry,time){
        const position=entry.entity.position?.getValue(time),t=template(entry.asset);
        if(!entry.entity.show||!valid(position)||!t)return null;
        return {id:entry.entity.id,key:entry.key??entry.entity.id,entity:entry.entity,entry,position,t,
            cell:cell(position),vertices:t.positions.length/3,triangles:t.indices.length/3,
            bytes:t.positions.length*8+t.normals.byteLength+t.indices.byteLength,
            signature:[entry.asset,entry.agl,entry.range,position.x,position.y,position.z].join(':')};
    }
    function lineItem(entity,time,key=entity.id){
        const p=entity.polyline,positions=p?.positions?.getValue(time),width=p?.width?.getValue(time)??3;
        const color=p?.material?.getValue(time)?.color;
        if(!Array.isArray(positions)||positions.length<2||positions.length>MAX_LINE_VERTICES||!positions.every(valid)||!color||p.show?.getValue(time)===false)return null;
        const first=positions[0];
        if(positions.some(v=>Math.hypot(v.x-first.x,v.y-first.y,v.z-first.z)>CELL))return null;
        return {id:entity.id,key,entity,positions,width,color,cell:cell(first),vertices:positions.length,
            signature:JSON.stringify([width,color.red,color.green,color.blue,color.alpha,positions.map(v=>[v.x,v.y,v.z])])};
    }
    function partition(items,limit=MAX_VERTICES,previous=null){
        const cells=new Map(),result=new Map();
        for(const item of items){if(!cells.has(item.cell))cells.set(item.cell,[]);cells.get(item.cell).push(item);}
        for(const [key,members] of cells){members.sort((a,b)=>a.key.localeCompare(b.key)||a.id.localeCompare(b.id));
            if(previous){
                const byId=new Map(members.map(i=>[i.id,i])),assigned=new Set(),slots=new Map();
                // Keep surviving members in their old slot; removing the first
                // object must not shift all following chunks in a dense cell.
                for(const [oldKey,oldItems] of previous){
                    if(!oldKey.startsWith(`${key}/`))continue;
                    const index=Number(oldKey.slice(key.length+1));
                    if(!Number.isSafeInteger(index)||index<0)continue;
                    const slot={items:[],vertices:0};
                    for(const old of oldItems){const item=byId.get(old.id),n=item?.partitionVertices??item?.vertices;
                        if(!item||assigned.has(item.id)||slot.items.length>=MAX_INSTANCES||slot.vertices+n>limit)continue;
                        slot.items.push(item);slot.vertices+=n;assigned.add(item.id);}
                    if(slot.items.length)slots.set(index,slot);
                }
                for(const item of members){if(assigned.has(item.id))continue;const n=item.partitionVertices??item.vertices;
                    let index=[...slots.keys()].sort((a,b)=>a-b).find(i=>slots.get(i).items.length<MAX_INSTANCES&&slots.get(i).vertices+n<=limit);
                    if(index===undefined){index=0;while(slots.has(index))index++;slots.set(index,{items:[],vertices:0});}
                    const slot=slots.get(index);slot.items.push(item);slot.vertices+=n;
                }
                for(const [index,slot] of slots){slot.items.sort((a,b)=>a.key.localeCompare(b.key)||a.id.localeCompare(b.id));result.set(`${key}/${index}`,slot.items);}
                continue;
            }
            let part=[],vertices=0,index=0;
            const flush=()=>{if(part.length){result.set(`${key}/${index++}`,part);part=[];vertices=0;}};
            for(const item of members){if(part.length>=MAX_INSTANCES||vertices+(item.partitionVertices??item.vertices)>limit)flush();part.push(item);vertices+=item.partitionVertices??item.vertices;}
            flush();
        }return result;
    }
    function create(C,viewer,{kind='model',onReady=()=>{},onFallback=()=>{},now=()=>performance.now(),buildInterval=()=>0,scheduler=null,maxPending=1}={}){
        maxPending=kind==='model'&&[2,3].includes(maxPending)?maxPending:1;
        const scene=viewer.scene,groups=new Map();let desired=new Map(),disposed=false,dirty=false,metrics=null;
        let priorityIds=new Set();
        const cache=new Map(),cacheLimit=32,cacheBytesLimit=24*1024*1024;let cacheBytes=0;
        let enabled=supports(C,viewer)&&(kind==='model'||!!(C.PolylineCollection&&C.Material));
        const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v.id===b[i].id&&v.signature===b[i].signature);
        function setDiagnosticsEnabled(value){if(value)metrics??={chunkBuilds:0,chunkReuses:0,chunkDisposals:0,chunkFailures:0,chunkBuildMs:0,chunkDisposeMs:0,chunkReadyWallMs:0,lodCacheHits:0,lodCacheStores:0,lodCacheEvictions:0};else metrics=null;}
        function remove(batch){if(!batch)return;const start=metrics?now():0;
            scene.primitives.remove(batch.wrapper);if(metrics){metrics.chunkDisposals++;metrics.chunkDisposeMs+=Math.max(0,now()-start);}}
        const cacheKey=(key,items)=>`${key}|${items.map(i=>i.id+':'+i.signature).join('|')}`;
        const batchBytes=b=>b.items.reduce((n,i)=>n+(i.bytes??0),0);
        const samePhysical=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v.id===b[i].id&&v.entity===b[i].entity&&typeof v.physicalSignature==='string'&&v.physicalSignature===b[i].physicalSignature);
        function evict(key){const b=cache.get(key);if(!b)return;cache.delete(key);cacheBytes-=batchBytes(b);remove(b);if(metrics)metrics.lodCacheEvictions++;}
        function park(key,b,next){if(!b)return;
            if(kind!=='model'||!b.ready||b.failed||b.hidden.size||!samePhysical(b.items,next)){remove(b);return;}
            const k=cacheKey(key,b.items);evict(k);b.cached=true;cache.set(k,b);cacheBytes+=batchBytes(b);if(metrics)metrics.lodCacheStores++;
            while(cache.size>cacheLimit||cacheBytes>cacheBytesLimit)evict(cache.keys().next().value);
        }
        function take(key,items){const k=cacheKey(key,items),b=cache.get(k);if(!b)return null;
            if(!samePhysical(b.items,items)){evict(k);return null;}
            cache.delete(k);cacheBytes-=batchBytes(b);b.cached=false;if(metrics)metrics.lodCacheHits++;return b;
        }
        function hideMember(batch,item){
            batch.hidden.add(item.id);
            if(kind==='line'){const line=batch.lines.get(item.id);if(line)line.show=false;}
            else if(batch.ready){try{const attr=batch.primitive.getGeometryInstanceAttributes(item.entity);if(!attr)return false;attr.show=C.ShowGeometryInstanceAttribute.toValue(false,attr.show);}catch(_){return false;}}
            return true;
        }
        function build(items){
            const start=metrics?now():0;let primitive,lines=new Map();
            if(kind==='model'){
                const instances=items.map(item=>new C.GeometryInstance({id:item.entity,geometry:geometry(C,item.t),
                    modelMatrix:modelMatrix(C,item.position,item.entry.agl),attributes:{
                        color:C.ColorGeometryInstanceAttribute.fromColor(new C.Color(...item.t.color)),
                        show:new C.ShowGeometryInstanceAttribute(true),
                        distanceDisplayCondition:new C.DistanceDisplayConditionGeometryInstanceAttribute(0,item.entry.range)}}));
                primitive=new C.Primitive({geometryInstances:instances,appearance:new C.PerInstanceColorAppearance({translucent:false,closed:false,faceForward:true}),
                    asynchronous:true,allowPicking:true,releaseGeometryInstances:true,shadows:C.ShadowMode.DISABLED});
            }else{
                primitive=new C.PolylineCollection();
                try{for(const item of items)lines.set(item.id,primitive.add({id:item.entity,positions:item.positions,width:item.width,
                    material:C.Material.fromType('Color',{color:item.color})}));}catch(error){primitive.destroy();throw error;}
            }
            const batch={items,primitive,lines,hidden:new Set(),started:now(),ready:false,failed:false,updated:false};
            // Isolate a failed GPU/worker batch instead of stopping scene rendering.
            batch.wrapper={update(frameState){if(batch.failed||batch.cached)return;const start=frameState.commandList.length;try{primitive.update(frameState);batch.updated=true;
                    if(!batch.ready)frameState.commandList.length=start;}
                    catch(_){frameState.commandList.length=start;batch.failed=true;scene.requestRender?.();}},isDestroyed(){return primitive.isDestroyed();},destroy(){if(!primitive.isDestroyed())primitive.destroy();}};
            try{scene.primitives.add(batch.wrapper);}catch(error){batch.wrapper.destroy();throw error;}
            if(metrics){metrics.chunkBuilds++;metrics.chunkBuildMs+=Math.max(0,now()-start);}return batch;
        }
        const matches=(batch,items)=>!!batch&&!batch.hidden.size&&same(batch.items,items);
        function sortPriority(){
            const nearest=part=>part.reduce((n,i)=>Math.min(n,i.distance??Infinity),Infinity);
            const protectedPart=part=>part.some(i=>priorityIds.has(i.id));
            desired=new Map([...desired].sort((a,b)=>Number(protectedPart(b[1]))-Number(protectedPart(a[1]))||nearest(a[1])-nearest(b[1])||a[0].localeCompare(b[0])));
        }
        function setPriority(ids){
            const next=new Set(ids);if(next.size===priorityIds.size&&[...next].every(id=>priorityIds.has(id)))return;
            priorityIds=next;if(kind==='model'){sortPriority();dirty=true;scene.requestRender?.();}
        }
        function reconcile(items){
            if(!enabled||disposed)return;
            desired=partition(items,kind==='line'?MAX_LINE_VERTICES:MAX_VERTICES,kind==='model'?desired:null);
            if(kind==='model')sortPriority();
            // Sparse lines already benefit from Cesium's Entity batching. Do
            // not split them into extra single-purpose collections.
            if(kind==='line')for(const [key,part] of desired)if(part.length<4)desired.delete(key);
            // Cache never survives source membership or physical transform changes.
            for(const [k,b] of cache){const key=k.split('|',1)[0];if(!samePhysical(b.items,desired.get(key)))evict(k);}
            for(const [key,g] of groups){
                const next=desired.get(key);
                if(g.pending&&!same(g.pending.items,next)){remove(g.pending);g.pending=null;}
                if(g.active&&!matches(g.active,next)){
                    const nextById=new Map((next??[]).map(i=>[i.id,i]));let keep=true;
                    for(const old of g.active.items){if(!g.active.hidden.has(old.id)&&(nextById.get(old.id)?.physicalSignature??nextById.get(old.id)?.signature)!==(old.physicalSignature??old.signature)){keep=hideMember(g.active,old)&&keep;onFallback(old,false);}}
                    if(!keep||!next){for(const old of g.active.items)if(!g.active.hidden.has(old.id))onFallback(old,false);remove(g.active);g.active=null;}
                }else if(g.active&&metrics)metrics.chunkReuses++;
                if(!next){remove(g.pending);groups.delete(key);}
                else if(g.failed&&!same(g.failed,next))g.failed=null;
            }
            dirty=true;scene.requestRender?.();
        }
        let lastBuild=-Infinity;
        function update(){
            if(disposed||!enabled)return;
            // At most one new admission per frame, with a bounded desktop
            // pipeline of up to three async chunks. Existing valid visuals stay alive.
            for(const g of groups.values()){
                const p=g.pending;
                if(p&&now()-p.started>20000&&!p.primitive.ready)p.failed=true;
                if(p&&(p.failed||(p.updated&&(kind==='line'||p.primitive.ready)))){
                    g.pending=null;
                    if(p.failed){remove(p);remove(g.active);g.active=null;g.failed=p.items;if(metrics)metrics.chunkFailures++;
                        for(const i of p.items)onFallback(i,true);}
                    else{p.ready=true;if(metrics)metrics.chunkReadyWallMs+=Math.max(0,now()-p.started);park(g.key,g.active,p.items);g.active=p;for(const i of p.items)onReady(i);}
                    dirty=true;scene.requestRender?.();
                }
                if(g.active?.failed){const a=g.active;remove(a);g.active=null;g.failed=a.items;if(metrics)metrics.chunkFailures++;for(const i of a.items)if(!a.hidden.has(i.id))onFallback(i,true);dirty=true;}
            }
            let pendingCount=0;for(const g of groups.values())if(g.pending)pendingCount++;
            if(pendingCount>=maxPending){scene.requestRender?.();return;}
            if(!dirty){if(pendingCount)scene.requestRender?.();return;}
            if(now()-lastBuild<buildInterval()){scene.requestRender?.();return;}
            dirty=false;
            for(const [key,items] of desired){
                let g=groups.get(key);if(!g){g={key,active:null,pending:null,failed:null};groups.set(key,g);}
                if(g.pending||matches(g.active,items)||same(g.failed,items))continue;
                // Cached visual swaps also publish geometry and can occupy
                // the main thread. Admit them through the same fair RF gate.
                if(scheduler&&!scheduler.admit('obstacleGeometry')){dirty=true;scene.requestRender?.();return;}
                const reuseStarted=now(),reused=take(key,items);
                if(reused){park(key,g.active,items);g.active=reused;for(const i of items)onReady(i);scheduler?.record('obstacleGeometry',now()-reuseStarted);dirty=true;scene.requestRender?.();break;}
                lastBuild=now();try{g.pending=build(items);}catch(_){remove(g.active);g.active=null;g.failed=items;if(metrics)metrics.chunkFailures++;for(const i of items)onFallback(i,true);}
                finally{scheduler?.record('obstacleGeometry',now()-lastBuild);}
                dirty=true;scene.requestRender?.();break;
            }
        }
        const stop=enabled?scene.preUpdate.addEventListener(update):null;
        function diagnostics(){
            if(!metrics)return null;const active=[...groups.values()].map(g=>g.active).filter(Boolean),pending=[...groups.values()].map(g=>g.pending).filter(Boolean);
            const owners=new Set([...active,...pending].map(b=>b.primitive));const list=scene.frameState?.commandList;
            let matched=null;if(Array.isArray(list)&&list.length<=8192){matched=0;for(const command of list)if(owners.has(command.owner))matched++;}
            const expected=[...desired.values()].flat(),current=new Map(expected.map(i=>[i.id,i]));
            const admitted=active.flatMap(b=>b.items.filter(i=>!b.hidden.has(i.id)&&(current.get(i.id)?.physicalSignature??current.get(i.id)?.signature)===(i.physicalSignature??i.signature)));
            return {...metrics,batchSupported:enabled,batchedRequested:expected.length,batchedReady:admitted.length,spatialChunks:active.length,primitives:active.length+pending.length,instances:admitted.length,
                lodCachedChunks:cache.size,lodCacheEstimatedBytes:cacheBytes,residentPrimitives:active.length+pending.length+cache.size,pendingChunks:pending.length,pendingChunkLimit:maxPending,queuedChunks:[...desired.keys()].filter(k=>!matches(groups.get(k)?.active,desired.get(k))&&!same(groups.get(k)?.failed,desired.get(k))).length,
                vertices:admitted.reduce((n,i)=>n+i.vertices,0),triangles:kind==='model'?admitted.reduce((n,i)=>n+i.triangles,0):null,
                estimatedBytes:kind==='model'?admitted.reduce((n,i)=>n+i.bytes,0):null,ownerMatchedCommands:matched,
                lodFull:kind==='model'?admitted.filter(i=>!i.lod).length:null,lodMedium:kind==='model'?admitted.filter(i=>i.lod===1).length:null,lodFar:kind==='model'?admitted.filter(i=>i.lod===2).length:null,lodUltraFar:kind==='model'?admitted.filter(i=>i.lod===3).length:null};
        }
        return {enabled,reconcile,setPriority,diagnostics,setDiagnosticsEnabled,settled:()=>!dirty&&![...groups.values()].some(g=>g.pending),
            exclusions:()=>[...groups.values()].flatMap(g=>[g.active,g.pending].filter(Boolean).flatMap(b=>[b.primitive,b.wrapper])),dispose(){disposed=true;stop?.();for(const g of groups.values()){remove(g.active);remove(g.pending);}groups.clear();for(const k of [...cache.keys()])evict(k);desired.clear();metrics=null;}};
    }
    return {create,supports,template,geometry,modelMatrix,modelItem,lineItem,partition,selectLod,selectUltraLod,visualExtent,visualTemplate,createPhysicalIndex,prepareTemplates};
});
