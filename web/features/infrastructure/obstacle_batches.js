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
    function partition(items,limit=MAX_VERTICES){
        const cells=new Map(),result=new Map();
        for(const item of items){if(!cells.has(item.cell))cells.set(item.cell,[]);cells.get(item.cell).push(item);}
        for(const [key,members] of cells){members.sort((a,b)=>a.key.localeCompare(b.key)||a.id.localeCompare(b.id));
            let part=[],vertices=0,index=0;
            const flush=()=>{if(part.length){result.set(`${key}/${index++}`,part);part=[];vertices=0;}};
            for(const item of members){if(part.length>=MAX_INSTANCES||vertices+item.vertices>limit)flush();part.push(item);vertices+=item.vertices;}
            flush();
        }return result;
    }
    function create(C,viewer,{kind='model',onReady=()=>{},onFallback=()=>{},now=()=>performance.now()}={}){
        const scene=viewer.scene,groups=new Map();let desired=new Map(),disposed=false,dirty=false,metrics=null;
        let enabled=supports(C,viewer)&&(kind==='model'||!!(C.PolylineCollection&&C.Material));
        const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v.id===b[i].id&&v.signature===b[i].signature);
        function setDiagnosticsEnabled(value){if(value)metrics??={chunkBuilds:0,chunkReuses:0,chunkDisposals:0,chunkFailures:0,chunkBuildMs:0,chunkDisposeMs:0,chunkReadyWallMs:0};else metrics=null;}
        function remove(batch){if(!batch)return;const start=metrics?now():0;
            scene.primitives.remove(batch.wrapper);if(metrics){metrics.chunkDisposals++;metrics.chunkDisposeMs+=Math.max(0,now()-start);}}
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
            batch.wrapper={update(frameState){if(batch.failed)return;const start=frameState.commandList.length;try{primitive.update(frameState);batch.updated=true;
                    if(!batch.ready)frameState.commandList.length=start;}
                    catch(_){frameState.commandList.length=start;batch.failed=true;scene.requestRender?.();}},isDestroyed(){return primitive.isDestroyed();},destroy(){if(!primitive.isDestroyed())primitive.destroy();}};
            try{scene.primitives.add(batch.wrapper);}catch(error){batch.wrapper.destroy();throw error;}
            if(metrics){metrics.chunkBuilds++;metrics.chunkBuildMs+=Math.max(0,now()-start);}return batch;
        }
        const matches=(batch,items)=>!!batch&&!batch.hidden.size&&same(batch.items,items);
        function reconcile(items){
            if(!enabled||disposed)return;
            desired=partition(items,kind==='line'?MAX_LINE_VERTICES:MAX_VERTICES);
            // Sparse lines already benefit from Cesium's Entity batching. Do
            // not split them into extra single-purpose collections.
            if(kind==='line')for(const [key,part] of desired)if(part.length<4)desired.delete(key);
            for(const [key,g] of groups){
                const next=desired.get(key);
                if(g.pending&&!same(g.pending.items,next)){remove(g.pending);g.pending=null;}
                if(g.active&&!matches(g.active,next)){
                    const nextById=new Map((next??[]).map(i=>[i.id,i]));let keep=true;
                    for(const old of g.active.items){if(!g.active.hidden.has(old.id)&&nextById.get(old.id)?.signature!==old.signature){keep=hideMember(g.active,old)&&keep;onFallback(old,false);}}
                    if(!keep||!next){for(const old of g.active.items)if(!g.active.hidden.has(old.id))onFallback(old,false);remove(g.active);g.active=null;}
                }else if(g.active&&metrics)metrics.chunkReuses++;
                if(!next){remove(g.pending);groups.delete(key);}
                else if(g.failed&&!same(g.failed,next))g.failed=null;
            }
            dirty=true;scene.requestRender?.();
        }
        function update(){
            if(disposed||!enabled)return;
            // At most one new chunk in flight. Other chunks retain their last valid geometry.
            for(const g of groups.values()){
                const p=g.pending;
                if(p&&now()-p.started>20000&&!p.primitive.ready)p.failed=true;
                if(p&&(p.failed||(p.updated&&(kind==='line'||p.primitive.ready)))){
                    g.pending=null;
                    if(p.failed){remove(p);remove(g.active);g.active=null;g.failed=p.items;if(metrics)metrics.chunkFailures++;
                        for(const i of p.items)onFallback(i,true);}
                    else{p.ready=true;if(metrics)metrics.chunkReadyWallMs+=Math.max(0,now()-p.started);remove(g.active);g.active=p;for(const i of p.items)onReady(i);}
                    dirty=true;scene.requestRender?.();
                }
                if(g.active?.failed){const a=g.active;remove(a);g.active=null;g.failed=a.items;if(metrics)metrics.chunkFailures++;for(const i of a.items)if(!a.hidden.has(i.id))onFallback(i,true);dirty=true;}
            }
            if([...groups.values()].some(g=>g.pending)){scene.requestRender?.();return;}
            if(!dirty)return;
            dirty=false;
            for(const [key,items] of desired){
                let g=groups.get(key);if(!g){g={active:null,pending:null,failed:null};groups.set(key,g);}
                if(matches(g.active,items)||same(g.failed,items))continue;
                try{g.pending=build(items);}catch(_){remove(g.active);g.active=null;g.failed=items;if(metrics)metrics.chunkFailures++;for(const i of items)onFallback(i,true);}
                dirty=true;scene.requestRender?.();break;
            }
        }
        const stop=enabled?scene.preUpdate.addEventListener(update):null;
        function diagnostics(){
            if(!metrics)return null;const active=[...groups.values()].map(g=>g.active).filter(Boolean),pending=[...groups.values()].map(g=>g.pending).filter(Boolean);
            const owners=new Set([...active,...pending].map(b=>b.primitive));const list=scene.frameState?.commandList;
            const matched=Array.isArray(list)&&list.length<=8192?list.filter(c=>owners.has(c.owner)).length:null;
            const expected=[...desired.values()].flat(),current=new Map(expected.map(i=>[i.id,i]));
            const admitted=active.flatMap(b=>b.items.filter(i=>!b.hidden.has(i.id)&&current.get(i.id)?.signature===i.signature));
            return {...metrics,batchSupported:enabled,batchedRequested:expected.length,batchedReady:admitted.length,spatialChunks:active.length,primitives:active.length+pending.length,instances:admitted.length,
                pendingChunks:pending.length,queuedChunks:[...desired.keys()].filter(k=>!matches(groups.get(k)?.active,desired.get(k))&&!same(groups.get(k)?.failed,desired.get(k))).length,
                vertices:admitted.reduce((n,i)=>n+i.vertices,0),triangles:kind==='model'?admitted.reduce((n,i)=>n+i.triangles,0):null,
                estimatedBytes:kind==='model'?admitted.reduce((n,i)=>n+i.bytes,0):null,ownerMatchedCommands:matched};
        }
        return {enabled,reconcile,diagnostics,setDiagnosticsEnabled,dispose(){disposed=true;stop?.();for(const g of groups.values()){remove(g.active);remove(g.pending);}groups.clear();desired.clear();metrics=null;}};
    }
    return {create,supports,template,geometry,modelMatrix,modelItem,lineItem,partition};
});
