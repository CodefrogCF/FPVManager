(function(root,factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./obstacle_batches.js'),()=>require('../scene/scene_environment.js').FPVTunnelFlythrough?.sweptSphereHitsTriangle);
    else root.FPVObstacleModels = factory(root.FPVObstacleBatches,()=>root.FPVTunnelFlythrough?.sweptSphereHitsTriangle);
})(typeof globalThis !== 'undefined' ? globalThis : this, function(Batches,collisionKernel) {
    'use strict';
    const types = Object.freeze({TRANSMISSION_LINE:'power-pylon', POLE:'utility-pole',
        MAST:'antenna-mast', TOWER:'lattice-tower', CRANE:'tower-crane', STACK:'chimney',
        WINDMILL:'wind-turbine', CABLE_CAR:'cableway-support', CATENARY:'cableway-support'});
    const meshIds=new WeakMap();
    function meshIdentity(item){
        let fingerprint=meshIds.get(item.t);
        if(!fingerprint){
            // Compare the immutable asset and triangle data, not visual LOD or position.
            let hash=2166136261;
            for(const array of [item.t.positions,item.t.indices])for(const byte of new Uint8Array(array.buffer,array.byteOffset,array.byteLength))hash=Math.imul(hash^byte,16777619)>>>0;
            fingerprint=`${item.entry.asset}:${item.t.positions.length}:${item.t.indices.length}:${hash.toString(16)}`;
            meshIds.set(item.t,fingerprint);
        }
        return `${fingerprint}:${item.entry.agl}`;
    }
    function targetIdentity(item,target){
        if(!item||item.key!==target?.featureId)return false;
        if(!target.meshIdentity||!target.worldPosition)return item.physicalSignature===target.geometrySignature;
        const p=target.worldPosition,q=item.position;
        return meshIdentity(item)===target.meshIdentity&&[p.x,p.y,p.z,q.x,q.y,q.z].every(Number.isFinite)&&Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)<=.01;
    }
    const range = 6000;
    const maximumRange = 12000;
    // The obstacle feed is the official Swiss BAZL/Skyguide source, NOT an
    // OpenStreetMap import. Optional OSM tags refine only schematic visuals.
    // Reference point: OSM way 210985229 (Säntis transmitter); position is
    // used solely for a bounded model choice, never to replace source height.
    const SAENTIS = Object.freeze({longitude:9.342444, latitude:47.249464,
        height:123.5, toleranceMeters:80});
    const catalog = new Set([...Object.values(types),'communication-tower',
        'communication-lattice','observation-tower']);
    const tagValue = (tags,key) => typeof tags?.[key] === 'string'
        ? tags[key].trim().toLowerCase() : '';
    function nearbySite(coordinates, site=SAENTIS) {
        if (!Array.isArray(coordinates) || coordinates.length < 2 ||
            !coordinates.slice(0,2).every(Number.isFinite)) return false;
        const [lon,lat]=coordinates;
        return Math.hypot((lon-site.longitude)*111320*Math.cos(site.latitude*Math.PI/180),
            (lat-site.latitude)*111320) < site.toleranceMeters;
    }
    // Explicit tags take priority. Sparse BAZL obstacle classes fall back
    // conservatively; large generic POLE objects are never wooden crosses.
    function classify(sourceType, heightAgl, osmTags={}, coordinates=null) {
        const type=String(sourceType??'').trim().toUpperCase();
        const height=Number.isFinite(heightAgl)&&heightAgl>0&&heightAgl<1500?heightAgl:null;
        const man=tagValue(osmTags,'man_made'), tower=tagValue(osmTags,'tower:type'),
            structure=tagValue(osmTags,'tower:construction') || tagValue(osmTags,'construction'),
            power=tagValue(osmTags,'power');
        const hasOsmTower=man==='tower'||man==='mast'||man==='communications_tower';
        if (power==='tower') return 'power-pylon';
        if (power==='pole') return 'utility-pole';
        if (hasOsmTower) {
            if (tower==='observation'||tower==='watchtower') return 'observation-tower';
            if (tower==='communication'||tower==='communications'||man==='communications_tower'||
                tagValue(osmTags,'communication:mobile_phone')==='yes'||
                tagValue(osmTags,'communication:radio')==='yes'||
                tagValue(osmTags,'communication:television')==='yes') {
                if (structure.includes('lattice')||structure.includes('freestanding_lattice'))
                    return 'communication-lattice';
                return man==='mast'?'antenna-mast':'communication-tower';
            }
            if (structure.includes('lattice')) return 'lattice-tower';
            return man==='mast'?'antenna-mast':'lattice-tower';
        }
        if (!Object.hasOwn(types,type) && !['COMMUNICATION_TOWER','OBSERVATION_TOWER',
            'COMMUNICATION_MAST'].includes(type)) return null;
        if (type==='OBSERVATION_TOWER') return 'observation-tower';
        if (type==='COMMUNICATION_TOWER') return 'communication-tower';
        if (type==='COMMUNICATION_MAST') return 'antenna-mast';
        if (['POLE','TOWER','MAST'].includes(type) && height!==null &&
            Math.abs(height-SAENTIS.height)<35 && nearbySite(coordinates))
            return 'communication-tower';
        if (type==='POLE' && height!==null && height>=30) return 'antenna-mast';
        if (type==='TOWER' && height!==null && height>=45) return 'communication-tower';
        return types[type]??null;
    }
    function uri(sourceType,heightAgl,osmTags,coordinates) {
        const name=classify(sourceType,heightAgl,osmTags,coordinates);
        return name && catalog.has(name)?`models/obstacles/${name}.glb`:null;
    }
    function rangeFor(heightAgl) {
        return Number.isFinite(heightAgl)&&heightAgl>=80?Math.min(50000,heightAgl*400):range;
    }
    // Batch publication is driven by committed source/terrain changes. The
    // legacy per-model visualizer remains a fallback for unsupported/failed batches.
    function create(C,viewer,{now=()=>performance.now(),visualLod=true,scheduler=null,maxPending=1}={}) {
        const entries = new Map();
        let disposed = false, stopAdded = null, stopRemoved = null, metrics=null;
        const physical=Batches?.createPhysicalIndex(C,C.Matrix4?.inverse&&C.Cartesian3?.fromDegrees?collisionKernel?.():null);
        let physicalItems=[],allModelsCpuCovered=false,lastLodCheck=-Infinity,lastCamera=null,lastProjection=null;
        const lods=new Map(),baselineLods=new Map();let adaptivePressure=0,lodPressureDirty=false;
        function view(){const camera=viewer.camera,p=camera?.positionWC,fovy=camera?.frustum?.fovy,
            height=viewer.scene.drawingBufferHeight??viewer.scene.canvas?.height;
            if(!p||![p.x,p.y,p.z,fovy,height].every(Number.isFinite)||fovy<=0||fovy>=Math.PI||height<=0)return null;
            return {p,projection:height/(2*Math.tan(fovy/2))};}
        function visualItems(v,initial=false){let changed=false;const items=[];
            for(const item of physicalItems){if(item.entry.legacy)continue;const old=lods.get(item.id)??0;
                const distance=v?Math.max(1,C.Cartesian3.distance(v.p,item.position)-item.entry.agl):0;
                // Full detail when no reliable projected size or physical kernel exists.
                const pixels=v?item.entry.agl*v.projection/distance:0;
                const available=visualLod&&physical?.available&&v;
                const baseline=available?Batches.selectLod(distance,pixels,baselineLods.get(item.id)??0):0;
                baselineLods.set(item.id,baseline);
                // Keep the manual-policy hysteresis independent. Recovery
                // returns to the baseline even with a stationary camera.
                let lod=available&&adaptivePressure&&distance>375?
                    Math.max(baseline,Batches.selectLod(distance,pixels/(1+adaptivePressure*1.5),Math.min(2,old))):baseline;
                if(available&&lod===2&&adaptivePressure){const extent=Batches.visualExtent(item.t),size=item.entry.agl*extent;
                    const conservativeDistance=Math.max(1,C.Cartesian3.distance(v.p,item.position)-size);
                    if(Batches.selectUltraLod(conservativeDistance,size*v.projection/conservativeDistance,old,adaptivePressure)&&Batches.visualTemplate(item.t,3)!==Batches.visualTemplate(item.t,2))lod=3;}
                const t=Batches.visualTemplate(item.t,lod);const effective=t===item.t?0:lod;
                if(old!==effective){changed=true;if(metrics&&!initial)metrics.lodTransitions++;}lods.set(item.id,effective);
                items.push({...item,t,lod:effective,distance,partitionVertices:item.vertices,vertices:t.positions.length/3,triangles:t.indices.length/3,
                    bytes:t.positions.length*8+t.normals.byteLength+t.indices.byteLength,signature:`${item.physicalSignature}:${effective}`});}
            // Source-stable partitions are unaffected by this admission order;
            // nearby cells are published before distant ones.
            items.sort((a,b)=>a.distance-b.distance||a.key.localeCompare(b.key));
            return {items,changed};
        }
        let activeIds=new Set();
        const batches=Batches?.create(C,viewer,{now,scheduler,maxPending,buildInterval:()=>adaptivePressure>1?120:adaptivePressure?80:0,onReady(item){
            const e=entries.get(item.id);if(e!==item.entry)return;
            e.batchedReady=true;e.failed=false;e.entity.model.show=false;
            e.marker.point.distanceDisplayCondition=new C.DistanceDisplayCondition(e.range,Number.MAX_VALUE);
            e.stem.polyline.distanceDisplayCondition=new C.DistanceDisplayCondition(e.range,Number.MAX_VALUE);
        },onFallback(item,failed){
            const e=entries.get(item.id);if(e!==item.entry)return;
            e.batchedReady=false;
            e.marker.point.distanceDisplayCondition=new C.DistanceDisplayCondition(0,Number.MAX_VALUE);
            e.stem.polyline.distanceDisplayCondition=new C.DistanceDisplayCondition(0,Number.MAX_VALUE);
            if(failed){e.legacy=true;e.entity.model.show=true;listen();}
        }});
        // The rendered-depth fallback excludes exactly these CPU-indexed entities.
        // Cache coverage at publication, not during every collision/physics step.
        function refreshCpuCoverage(){
            if(!physical?.available){allModelsCpuCovered=false;return;}
            const covered=new Set(physical.entities());
            allModelsCpuCovered=[...entries.values()].every(e=>covered.has(e.entity));
        }
        function sync(ids=activeIds){
            activeIds=ids;
            if(!batches?.enabled&&!physical?.available)return;
            const time=C.JulianDate.now(),items=[];
            for(const id of ids){const e=entries.get(id);if(!e)continue;
                const item=Batches.modelItem(C,e,time);if(item)items.push({...item,physicalSignature:item.signature});}
            const prior=new Map(physicalItems.map(item=>[item.id,item]));
            const unchanged=items.length===physicalItems.length&&items.every(item=>{const old=prior.get(item.id);return old?.entity===item.entity&&old.physicalSignature===item.physicalSignature;});
            if(unchanged&&physicalItems.length){if(!allModelsCpuCovered)refreshCpuCoverage();if(metrics)metrics.unchangedModelSyncs++;return;}
            allModelsCpuCovered=false;
            physical?.replace(items);physicalItems=items;refreshCpuCoverage();
            for(const id of lods.keys())if(!ids.has(id)){lods.delete(id);baselineLods.delete(id);}
            if(batches?.enabled)batches.reconcile(visualItems(view(),true).items);
        }
        const stopLod=viewer.scene.preUpdate?.addEventListener(()=>{
            if(disposed||!visualLod||!batches?.enabled||!physical?.available||!physicalItems.length||now()-lastLodCheck<2000||!batches.settled())return;
            const v=view();lastLodCheck=now();if(!v)return;
            if(!lodPressureDirty&&lastCamera&&C.Cartesian3.distance(lastCamera,v.p)<80&&Math.abs(v.projection/lastProjection-1)<.15)return;
            lodPressureDirty=false;lastCamera=C.Cartesian3.clone(v.p);lastProjection=v.projection;
            if(metrics)metrics.lodEvaluations++;
            const result=visualItems(v);if(result.changed)batches.reconcile(result.items);
        });
        function exclusions(){
            if(!physical?.available)return [];
            const entities=new Set(physical.entities()),result=batches?.exclusions()??[];
            for(const e of entries.values())if(entities.has(e.entity)){result.push(e.entity,e.marker,e.stem);if(e.primitive)result.push(e.primitive);}
            return result;
        }
        function collision(from,to){return physical?.collision(from,to)===true;}
        function setDiagnosticsEnabled(value){if(value)metrics??={created:0,removed:0,primitiveAdded:0,primitiveRemoved:0,readyEvents:0,errorEvents:0,readyWallMs:0,buildMs:0,disposeMs:0,lodTransitions:0,lodEvaluations:0,unchangedModelSyncs:0};else metrics=null;batches?.setDiagnosticsEnabled(value);physical?.setDiagnosticsEnabled(value);}
        function diagnostics(ids){
            if(!metrics)return null;
            let primitives=0,ready=0,failed=0,requested=0,triangles=0,bytes=0,known=0,eligible=0,readyEligible=0,legacyRequested=0,legacyReady=0;
            const owners=new Set();const batched=batches?.diagnostics();
            let eligibleFailed=0,eligibleBatchWaiting=0,eligibleLegacyWaiting=0;
            for(const [id,e] of entries){if(ids&&!ids.has(id))continue;requested++;if(e.entity.show)eligible++;if(e.legacy)legacyRequested++;if(e.primitive){primitives++;owners.add(e.primitive);}
                if(e.primitive?.ready&&!e.failed){ready++;legacyReady++;if(e.entity.show)readyEligible++;const stats=e.primitive.statistics;
                    if(Number.isFinite(stats?.trianglesLength)&&Number.isFinite(stats?.geometryByteLength)){known++;triangles+=stats.trianglesLength;bytes+=stats.geometryByteLength;}}
                if(e.batchedReady){ready++;if(e.entity.show)readyEligible++;const t=Batches.template(e.asset);if(t){known++;}}
                if(e.failed)failed++;
                if(e.entity.show&&!e.batchedReady&&!(e.primitive?.ready&&!e.failed)){
                    if(e.failed)eligibleFailed++;else if(e.legacy)eligibleLegacyWaiting++;else eligibleBatchWaiting++;
                }}
            const list=viewer.scene.frameState?.commandList;
            let ownerMatchedCommands=null;
            if(Array.isArray(list)&&list.length<=8192){ownerMatchedCommands=batched?.ownerMatchedCommands??0;for(const command of list)if(owners.has(command.owner))ownerMatchedCommands++;}
            return {...metrics,...(batched??{}),allModelsCpuCovered,requiresRenderedFallback:entries.size>0&&!allModelsCpuCovered,requested,eligible,readyEligible,legacyRequested,legacyReady,primitives:primitives+(batched?.primitives??0),ready,failed,pending:Math.max(0,requested-ready-failed),eligibleFailed,eligibleBatchWaiting,eligibleLegacyWaiting,
                statsKnownModels:known,triangles:known===ready?triangles+(batched?.triangles??0):null,estimatedBytes:known===ready?bytes+(batched?.estimatedBytes??0):null,
                physical:physical?.diagnostics()??null,sourceTriangles:physicalItems.reduce((n,i)=>n+i.triangles,0),
                rendered:null,culled:null,instances:batched?.instances??null,vertices:batched?.vertices??null,commands:null,ownerMatchedCommands,spatialChunks:batched?.spatialChunks??null,gpuMs:null};
        }
        function detach(entry) { entry.stopReady?.(); entry.stopError?.(); entry.stopReady=entry.stopError=null; }
        function display(entry,ready,failed=false) {
            entry.marker.point.distanceDisplayCondition = new C.DistanceDisplayCondition(ready ? entry.range : 0,Number.MAX_VALUE);
            entry.stem.polyline.distanceDisplayCondition = new C.DistanceDisplayCondition(ready ? entry.range : 0,Number.MAX_VALUE);
            entry.entity.model.show = !failed;
            viewer.scene.requestRender?.();
        }
        function listen() {
        if (stopAdded) return;
        stopAdded = viewer.scene.primitives?.primitiveAdded?.addEventListener(primitive => {
            const entry = entries.get(primitive.id?.id);
            if (!entry || disposed) return;
            detach(entry); entry.primitive = primitive;entry.failed=false;
            const d=metrics,started=d?now():0;if(d)d.primitiveAdded++;
            const showModel = ready => {
                if (disposed || !entries.has(entry.entity.id) || entry.primitive !== primitive) return;
                entry.failed=!ready;
                if(d&&metrics===d){if(ready){d.readyEvents++;d.readyWallMs+=Math.max(0,now()-started);}else d.errorEvents++;}
                display(entry,ready,!ready);
            };
            entry.stopReady = primitive.readyEvent.addEventListener(() => showModel(true));
            entry.stopError = primitive.errorEvent.addEventListener(() => showModel(false));
            if (primitive.ready) showModel(true);
        });
        stopRemoved = viewer.scene.primitives?.primitiveRemoved?.addEventListener(primitive => {
            const entry=entries.get(primitive.id?.id);
            if (!entry || entry.primitive !== primitive || disposed) return;
            if(metrics)metrics.primitiveRemoved++;
            detach(entry); entry.primitive=null;entry.failed=false; display(entry,false);
        });
        }
        function benchmarkTargets(point){
            if(!physical?.available||!point||![point.longitude,point.latitude,point.height].every(Number.isFinite))return [];
            const origin=C.Cartesian3.fromDegrees(point.longitude,point.latitude,point.height);
            const candidates=physicalItems.filter(i=>physical.has(i.id)).map(i=>({i,gap:C.Cartesian3.distance(origin,i.position)}))
                .filter(v=>v.gap<420).sort((a,b)=>a.gap-b.gap||a.i.key.localeCompare(b.i.key)).slice(0,32);
            const targets=[];
            for(const {i} of candidates){
                let best=null;
                const base=C.Cartographic.fromCartesian(i.position),matrix=Batches.modelMatrix(C,i.position,i.entry.agl),t=i.t;
                if(!base)continue;
                for(let n=0;n<t.indices.length;n+=3){
                    const a=t.indices[n]*3,b=t.indices[n+1]*3,c=t.indices[n+2]*3;
                    const p=C.Matrix4.multiplyByPoint(matrix,new C.Cartesian3(...[0,1,2].map(k=>(t.positions[a+k]+t.positions[b+k]+t.positions[c+k])/3)),new C.Cartesian3());
                    const geo=C.Cartographic.fromCartesian(p),rise=geo&&geo.height-base.height;
                    if(!geo||rise<Math.max(1,i.entry.agl*.25)||rise>i.entry.agl*.85)continue;
                    const horizontal=C.Cartesian3.distance(C.Cartesian3.fromDegrees(point.longitude,point.latitude,geo.height),p);
                    if(horizontal<8||horizontal>180)continue;
                    const score=horizontal+Math.abs(point.height-geo.height)*.5;
                    if(!best||score<best.score)best={score,featureId:i.key,triangle:n/3,longitude:geo.longitude*180/Math.PI,latitude:geo.latitude*180/Math.PI,height:geo.height,baseHeight:base.height,geometrySignature:i.physicalSignature,meshIdentity:meshIdentity(i),worldPosition:{x:i.position.x,y:i.position.y,z:i.position.z}};
                }
                if(best)targets.push(best);
            }
            return targets.sort((a,b)=>a.score-b.score||a.featureId.localeCompare(b.featureId)).slice(0,4).map(({score,...target})=>target);
        }
        return {
            setAdaptivePressure(value){if(adaptivePressure!==value){adaptivePressure=value;lodPressureDirty=true;viewer.scene.requestRender?.();}},
            benchmarkTargets,
            benchmarkTarget:point=>benchmarkTargets(point)[0]??null,
            benchmarkCorridorBlocked(from,to,allowedTarget=null){
                const item=allowedTarget&&physicalItems.find(i=>targetIdentity(i,allowedTarget));
                return physical?.collision(from,to,.25,null,item?.id??null)===true;
            },
            benchmarkTargetCollision(from,to,target){
                return this.benchmarkTargetContact(from,to,target).verified;
            },
            benchmarkTargetContact(from,to,target){
                const ids=new Set(physical?.contactIds(from,to,.25)??[]);
                const contacts=physicalItems.filter(i=>ids.has(i.id));
                const item=contacts.find(i=>i.key===target?.featureId);
                const describe=i=>({featureId:i.key,meshIdentity:meshIdentity(i),geometrySignature:i.physicalSignature,
                    worldPosition:{x:i.position.x,y:i.position.y,z:i.position.z}});
                return {verified:!!item&&contacts.length===1&&targetIdentity(item,target),hit:!!item,ambiguous:contacts.length>1,
                    targetFeatureId:target?.featureId??null,contacts:contacts.map(describe)};
            },
            setDiagnosticsEnabled,diagnostics,sync,exclusions,collision,requiresRenderedFallback:()=>!disposed&&entries.size>0&&!allModelsCpuCovered,setPriority:ids=>batches?.setPriority(ids),
            preparationStatus(entity){const e=entries.get(entity.id);if(!e)return {visual:false,physical:false};
                return {visual:!!(e.batchedReady||e.primitive?.ready),physical:!!(entity.show&&(physical?.available?physical.has(entity.id):e.primitive?.ready))};},collisionRevision:()=>physical?.revision()??0,
            add(sourceType,agl,position,source,marker,stem,osmTags={},coordinates=null,key=null) {
                const asset = uri(sourceType,agl,osmTags,coordinates);
                if (!asset) return null;
                const d=metrics,started=d?now():0;
                const legacy=!batches?.enabled||!Batches.template(asset);
                if(legacy)listen();
                const visibleRange=rangeFor(agl);
                const entity = source.entities.add({position,show:false,model:{uri:asset,show:legacy,
                    scale:agl,minimumPixelSize:0,maximumScale:agl,
                    enableVerticalExaggeration:false,heightReference:C.HeightReference.NONE,
                    runAnimations:false,shadows:C.ShadowMode.DISABLED,
                    distanceDisplayCondition:new C.DistanceDisplayCondition(0,visibleRange)}});
                allModelsCpuCovered=false;
                entries.set(entity.id,{entity,marker,stem,range:visibleRange,asset,agl,key,legacy,batchedReady:false});
                if(d){d.created++;d.buildMs+=Math.max(0,now()-started);}
                return entity;
            },
            remove(entity) {
                const entry=entries.get(entity.id);
                if (entry) {const d=metrics,started=d?now():0;detach(entry); allModelsCpuCovered=false; entries.delete(entity.id);if(d){d.removed++;d.disposeMs+=Math.max(0,now()-started);} }
                if (!entries.size) { stopAdded?.(); stopRemoved?.(); stopAdded=stopRemoved=null; }
            },
            dispose() {
                disposed = true; stopLod?.();physical?.replace([]);physicalItems=[];lods.clear();baselineLods.clear();batches?.dispose();stopAdded?.(); stopRemoved?.();
                for (const e of entries.values()) detach(e);
                entries.clear();metrics=null;
            }
        };
    }
    return {uri,classify,create,range,maximumRange,rangeFor,nearbySite,targetIdentity,meshIdentity};
});
