/* Shared vertical reference primitives. Coordinates are lon/lat in degrees.
 * ETRS89 is treated as a WGS84 visualization approximation for the Swiss grid. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVVerticalReference=api;})(globalThis,function(){
    'use strict';
    const canonical = 'wgs84Ellipsoid';
    const supported = new Set([canonical,'ln02','lhn95','dhhn2016','egm96','egm2008','besselEllipsoid']);
    function transform(height, from, to, lon, lat, model) {
        if (![height,lon,lat].every(Number.isFinite)||Math.abs(lon)>180||Math.abs(lat)>90)
            throw Error('Invalid vertical coordinate');
        if (!supported.has(from)||!supported.has(to)) throw Error('Unknown or relative vertical reference');
        if (from===to) return height;
        const reference=from===canonical?to:from;
        if ((from!==canonical&&to!==canonical)||model?.reference!==reference||typeof model.offset!=='function')
            throw Error('Vertical transformation unavailable: '+from+' -> '+to);
        const correction=model.offset(lon,lat);
        if (!Number.isFinite(correction)) throw Error('Vertical transformation outside qualified grid coverage');
        const result=height+(to===canonical?correction:-correction);
        if (!Number.isFinite(result)) throw Error('Invalid transformed height');
        return result;
    }
    function fromAGL(ground, agl) {
        if (ground?.reference!==canonical||![ground.height,agl].every(Number.isFinite)||!Number.isFinite(ground.height+agl))
            throw Error('AGL requires canonical terrain at the same position');
        return ground.height+agl;
    }
    function swissHeightGrid(buffer) {
        const data = new DataView(buffer);
        const width = 559, height = 253;
        if (data.byteLength !== 40 + width * height * 4 ||
            data.getUint32(0, true) !== 0x4e4c4843 || data.getUint32(4, true) !== 0x01003230 ||
            data.getUint32(8, true) !== width || data.getUint32(12, true) !== height)
            throw Error('Invalid Swiss LN02 grid');
        const west = data.getFloat64(16, true), north = data.getFloat64(24, true), step = data.getFloat64(32, true);
        if (west !== 5.85 || north !== 47.85 || Math.abs(step - 1/120) > 1e-12)
            throw Error('Invalid Swiss LN02 grid extent');
        const east = west + (width - 1) * step, south = north - (height - 1) * step;
        const valid = n => Number.isFinite(n) && n > 40 && n < 60;
        const at = (x, y) => data.getFloat32(40 + (y * width + x) * 4, true);
        function offset(lon, lat) {
            if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < west || lon > east || lat < south || lat > north) return null;
            const x = (lon - west) / step, y = (north - lat) / step;
            const col = Math.min(width - 2, Math.floor(x)), row = Math.min(height - 2, Math.floor(y));
            const dx = x - col, dy = y - row;
            const a = at(col, row), b = at(col + 1, row), c = at(col, row + 1), d = at(col + 1, row + 1);
            if (![a,b,c,d].every(valid)) return null;
            return (a * (1-dx) + b * dx) * (1-dy) + (c * (1-dx) + d * dx) * dy;
        }
        function covers(rect) {
            const [w,s,e,n] = rect;
            if (![w,s,e,n].every(Number.isFinite) || w < west || e > east || s < south || n > north || w >= e || s >= n) return false;
            // Do not interpolate across nodata even if the tile corners are valid.
            const x0=Math.max(0,Math.floor((w-west)/step)), x1=Math.min(width-1,Math.ceil((e-west)/step));
            const y0=Math.max(0,Math.floor((north-n)/step)), y1=Math.min(height-1,Math.ceil((north-s)/step));
            for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)if(!valid(at(x,y)))return false;
            return true;
        }
        return Object.freeze({reference:"ln02", model:"CHGeo2004+HTRANS", offset,covers});
    }

    const providers=Object.freeze(Object.fromEntries(Object.entries({
        swissLiveTerrain:{horizontal:'global geodetic mesh',reference:'unverified',candidate:'ln02',status:'local-evidence-only'},
        swissLiveTerrainTest:{horizontal:'global geodetic mesh',reference:'unverified',qualifiedTileReference:canonical,sourceReference:'ln02',status:'experimental-covered-tiles-only'},
        swissOfflineTerrain:{horizontal:'WGS84',reference:canonical,sourceReference:'ln02',status:'prepared-package-contract'},
        swissTerrainRaster:{horizontal:'EPSG:2056',reference:'ln02',status:'source-metadata'},
        swissBuildings:{horizontal:'3D Tiles',reference:'unverified',candidate:'ln02',status:'local-lenzburg-evidence-only'},
        swissVegetation:{horizontal:'3D Tiles',reference:'unverified',candidate:'ln02',status:'local-single-tree-live-validated'},
        swissStructures:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        bkgTerrain:{horizontal:'global geodetic mesh',reference:'unverified',candidate:'dhhn2016',status:'local-rf-experiment-only'},
        bkgBuildings:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        swissObstacleAbsolute:{horizontal:'WGS84',reference:'ln02',status:'source-metadata'},
        swissBuildingDownload:{horizontal:'EPSG:2056',reference:'ln02',status:'qualified-recipe-required'},
        imagery:{horizontal:'provider-specific',reference:'notApplicable',status:'not-applicable'},
        importedSurvey:{horizontal:'WGS84/ECEF/ENU',reference:canonical,status:'validated-absolute-anchor-only'},
        legacyScenery:{horizontal:'local',reference:'unverified',status:'placement-specific'},
        syntheticInfrastructure:{horizontal:'WGS84',reference:'terrainRelative',status:'depends-on-terrain'},
        custom:{horizontal:'unverified',reference:'unverified',status:'unqualified'}
    }).map(([id,value])=>[id,Object.freeze({id,...value})])));
    // These are observations of rendered tiles, not evidence of their datum.
    // Never derive a vertical offset from a bounding volume or change its matrix.
    function tilesetObservation(C,tileset){
        if(!tileset)return null;
        function sphere(s){
            const p=s?.center;
            if(!p||![p.x,p.y,p.z,s.radius].every(Number.isFinite))return null;
            let c=null;try{c=C.Cartographic?.fromCartesian(p);}catch(_){}
            return {ecef:[p.x,p.y,p.z],radiusM:s.radius,centerEllipsoidHeightM:Number.isFinite(c?.height)?c.height:null};
        }
        function matrix(m){const a=Array.from({length:16},(_,i)=>m?.[i]);return a.every(Number.isFinite)?a:null;}
        return {reference:tileset.fpvVerticalReference??describe('custom'),visible:tileset.show===true,
            boundingSphere:sphere(tileset.boundingSphere),rootTransform:matrix(tileset.root?.computedTransform),
            modelMatrix:matrix(tileset.modelMatrix),qualification:tileset.fpvVerticalExperiment?'experimental-local-mixed':'unverified',correctionApplied:!!tileset.fpvVerticalExperiment?.corrected,experiment:tileset.fpvVerticalExperiment??null};
    }
    // Explicit, synchronous developer probe of a resident rendered surface.
    // A terrain/other-provider pick, absent tile or mismatched ID is not a control.
    function normalizeUuid(value){
        const v=String(value??'').trim().replace(/^\{([0-9a-f-]+)\}$/i,'$1').toUpperCase();
        return /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(v)?v:null;
    }
    function matchesFeature(feature,control){
        const actual=feature.getProperty?.(control.featureProperty);
        const a=control.featureProperty.toUpperCase()==='UUID'?normalizeUuid(actual):null;
        const b=control.featureProperty.toUpperCase()==='UUID'?normalizeUuid(control.featureId):null;
        if(a&&b?a!==b:String(actual)!==control.featureId)return false;
        const egid=feature.getProperty?.('EGID');
        return control.egid==null||egid==null||String(egid)===String(control.egid);
    }
    const pendingProbes=new WeakSet();
    function probeStreamedSurface(C,scene,tileset,control){
        const {longitude,latitude,featureProperty,featureId}=control??{};
        if(![longitude,latitude].every(Number.isFinite)||Math.abs(longitude)>180||Math.abs(latitude)>=90||
            typeof featureProperty!=='string'||!featureProperty||typeof featureId!=='string'||!featureId)
            throw Error('Expected geographic control and independent feature identity');
        const result={longitude,latitude,featureProperty,featureId,reference:tileset?.fpvVerticalReference??describe('custom'),status:'unavailable'};
        if(!tileset||tileset.show===false||!scene?.pickFromRay||!C.Cartographic?.fromCartesian)return result;
        if(pendingProbes.has(scene))return {...result,reason:'probe-in-progress'};
        const excluded=[];for(let i=0;i<(scene.primitives?.length??0);i++){const p=scene.primitives.get(i);if(p!==tileset)excluded.push(p);}
        const lon=longitude*Math.PI/180,lat=latitude*Math.PI/180;
        const globe=scene.globe,previousShow=globe?.show;
        try{
            // Temporarily exclude terrain, including a surface above buried models.
            // This is an explicit idle developer probe; always restore visibility.
            if(globe&&typeof previousShow==='boolean')globe.show=false;
            const hit=scene.pickFromRay(new C.Ray(C.Cartesian3.fromDegrees(longitude,latitude,100000),
                new C.Cartesian3(-Math.cos(lat)*Math.cos(lon),-Math.cos(lat)*Math.sin(lon),-Math.sin(lat))),excluded,.05);
            const feature=hit?.object;
            if(!hit)return {...result,status:'no-matching-feature',reason:'no-hit'};
            if(feature?.tileset!==tileset)return {...result,status:'no-matching-feature',reason:'wrong-tileset'};
            const properties=Object.fromEntries((feature.getPropertyIds?.()??[]).map(key=>[key,feature.getProperty(key)]));
            if(!hit.position)return {...result,status:'no-matching-feature',reason:'no-position',properties};
            if(!matchesFeature(feature,control))return {...result,status:'no-matching-feature',reason:'identity-mismatch',properties};
            const c=C.Cartographic.fromCartesian(hit.position);
            if(!Number.isFinite(c?.height))return result;
            return {...result,status:'observed',properties,ecef:[hit.position.x,hit.position.y,hit.position.z],renderedEllipsoidHeightM:c.height};
        }catch(_){return result;}finally{if(globe&&typeof previousShow==='boolean'){globe.show=previousShow;scene.requestRender?.();}}
    }
    // Explicit, single-flight developer observation. A point without an
    // independently identified feature is raw evidence, not qualification.
    async function observeStreamedSurface(C,scene,tileset,control,{mostDetailed=false}={}){
        const {longitude,latitude,featureProperty,featureId}=control??{};
        if(![longitude,latitude].every(Number.isFinite)||Math.abs(longitude)>180||Math.abs(latitude)>=90)throw Error('Expected geographic observation point');
        const result={longitude,latitude,reference:tileset?.fpvVerticalReference??describe('custom'),status:'unavailable',mostDetailed};
        const method=mostDetailed?'pickFromRayMostDetailed':'pickFromRay';
        if(!tileset||tileset.show===false||typeof scene?.[method]!=='function'||!C.Cartographic?.fromCartesian)return {...result,reason:'provider-or-api-unavailable'};
        if(pendingProbes.has(scene))return {...result,reason:'probe-in-progress'};
        const excluded=[];for(let i=0;i<(scene.primitives?.length??0);i++){const p=scene.primitives.get(i);if(p!==tileset)excluded.push(p);}
        const lon=longitude*Math.PI/180,lat=latitude*Math.PI/180,globe=scene.globe,previousShow=globe?.show;
        const terrain=globe?.getHeight?.(C.Cartographic.fromDegrees(longitude,latitude));
        pendingProbes.add(scene);
        try{
            if(globe&&typeof previousShow==='boolean'){globe.show=false;scene.requestRender?.();}
            const ray=new C.Ray(C.Cartesian3.fromDegrees(longitude,latitude,100000),new C.Cartesian3(-Math.cos(lat)*Math.cos(lon),-Math.cos(lat)*Math.sin(lon),-Math.sin(lat)));
            const hit=await scene[method](ray,excluded,.05),feature=hit?.object;
            if(!hit)return {...result,reason:'no-hit'};
            if(feature?.tileset!==tileset)return {...result,reason:'wrong-tileset'};
            const properties=Object.fromEntries((feature.getPropertyIds?.()??[]).map(key=>[key,feature.getProperty(key)]));
            if(!hit.position)return {...result,reason:'no-position',properties};
            const c=C.Cartographic.fromCartesian(hit.position);
            if(!Number.isFinite(c?.height))return {...result,reason:'invalid-height',properties};
            const identified=typeof featureProperty==='string'&&typeof featureId==='string'&&featureId.length>0;
            return {...result,featureProperty,featureId,egid:control.egid,properties,
                status:identified?(matchesFeature(feature,control)?'observed':'no-matching-feature'):'unverified-observation',
                ecef:[hit.position.x,hit.position.y,hit.position.z],renderedEllipsoidHeightM:c.height,
                renderedTerrainHeightM:Number.isFinite(terrain)?terrain:null,
                heightAboveRenderedTerrainM:Number.isFinite(terrain)?c.height-terrain:null};
        }catch(error){return {...result,reason:String(error?.message??error).slice(0,200)};}
        finally{pendingProbes.delete(scene);if(globe&&typeof previousShow==='boolean'){globe.show=previousShow;scene.requestRender?.();}}
    }
    // Explicit developer batch: no automatic reference promotion, no parallel
    // picking (the individual probe temporarily changes globe visibility).
    async function observeSurfaceBatch(probe,controls,{mostDetailed=true,canContinue=()=>true}={}){
        if(typeof probe!=='function'||!Array.isArray(controls)||!controls.length||controls.length>64)
            throw Error('Expected 1–64 observation controls');
        if(typeof mostDetailed!=='boolean'||typeof canContinue!=='function')throw Error('Invalid batch options');
        const seen=new Set();
        for(const c of controls){
            if(!c||![c.longitude,c.latitude].every(Number.isFinite)||Math.abs(c.longitude)>180||Math.abs(c.latitude)>=90)
                throw Error('Invalid observation coordinate');
            const key=`${c.longitude}:${c.latitude}`;
            if(seen.has(key))throw Error('Repeated observation coordinate');seen.add(key);
        }
        const rows=[];
        for(const c of controls){
            if(!canContinue())break;
            try{const result=await probe(c,{mostDetailed});
                rows.push({...c,...(result?.status?result:{status:'unavailable',reason:'missing-probe-result'})});}
            catch(error){rows.push({...c,status:'unavailable',reason:String(error?.message??error).slice(0,200)});}
        }
        const counts={};for(const r of rows){const key=r.status??'unavailable';counts[key]=(counts[key]??0)+1;}
        return {requested:controls.length,completed:rows.length,counts,rows,qualification:'requires-independent-review'};
    }
    // Candidate comparison only. An independent survey and a documented service
    // version are still required before enabling any provider transformation.
    function compareStreamedControls(controls,model,{toleranceM=1}={}){
        if(!Array.isArray(controls)||controls.length<3||controls.length>64||!Number.isFinite(toleranceM)||toleranceM<=0||toleranceM>5)
            throw Error('Expected 3–64 independent controls and a bounded tolerance');
        if(!model||model.reference===canonical||typeof model.offset!=='function')throw Error('Expected noncanonical candidate model');
        const ids=new Set(),positions=new Set();
        const provider=controls[0]?.reference?.id;
        if(!provider||provider==='custom'||!providers[provider])throw Error('Expected one identified provider');
        const rows=controls.map(c=>{
            if(c.reference?.id!==provider||typeof c.featureId!=='string'||!c.featureId||ids.has(normalizeUuid(c.featureId)??c.featureId)||c.status!=='observed'||
                ![c.longitude,c.latitude,c.renderedEllipsoidHeightM,c.sourceEllipsoidHeightM].every(Number.isFinite))throw Error('Invalid or repeated observed control');
            ids.add(normalizeUuid(c.featureId)??c.featureId);const key=`${c.longitude.toFixed(5)}:${c.latitude.toFixed(5)}`;
            if(positions.has(key))throw Error('Repeated control position');positions.add(key);
            const raw=c.renderedEllipsoidHeightM-c.sourceEllipsoidHeightM;
            const corrected=transform(c.renderedEllipsoidHeightM,model.reference,canonical,c.longitude,c.latitude,model)-c.sourceEllipsoidHeightM;
            return {featureId:c.featureId,longitude:c.longitude,latitude:c.latitude,rawResidualM:raw,correctedResidualM:corrected};
        });
        const identity=rows.every(r=>Math.abs(r.rawResidualM)<=toleranceM),candidate=rows.every(r=>Math.abs(r.correctedResidualM)<=toleranceM);
        return {provider,status:identity===candidate?'inconclusive':identity?'identity-candidate':'correction-candidate',candidateReference:model.reference,toleranceM,rows,qualification:'requires-independent-review',correctionApplied:false};
    }
    // Bounded opt-in experiment, not a nationwide datum declaration. A rigid
    // translation per small content tile approximates the location-dependent
    // grid; the source matrix is retained for unqualified content/children.
    const lenzburgExperiment=Object.freeze([8.168,47.379,8.192,47.396]);
    function createLocalGeometryExperiment(C,grid,kind){
        if(C.VERSION!=='1.145.0'||grid?.reference!=='ln02'||!grid.covers)throw Error('Unsupported streamed datum experiment');
        const vegetation=kind==='vegetation';
        const stats={provider:vegetation?'swissVegetation':'swissBuildings',scope:'lenzburg-local-experiment',bounds:lenzburgExperiment,corrected:0,skipped:0,external:0,manifests:0,sourceVersions:[]};
        const officialRoot=vegetation?'https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/':'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/';
        const directPattern=vegetation?/\.(?:i3dm|b3dm|cmpt|glb)(?:[?#]|$)/i:/\.(?:b3dm|glb)(?:[?#]|$)/i;
        const officialUrl=(uri,base=officialRoot)=>{try{return new URL(uri,base).href.startsWith(officialRoot);}catch(_){return false;}};
        const seen=new WeakMap();
        const M=C.Matrix4,deg=180/Math.PI,rad=1/deg;
        const intersects=r=>r[0]*deg<lenzburgExperiment[2]&&r[2]*deg>lenzburgExperiment[0]&&r[1]*deg<lenzburgExperiment[3]&&r[3]*deg>lenzburgExperiment[1];
        const valid=r=>Array.isArray(r)&&r.length===6&&r.every(Number.isFinite)&&r[0]<r[2]&&r[1]<r[3]&&r[4]<=r[5]&&r[0]>=-Math.PI&&r[2]<=Math.PI&&r[1]>=-Math.PI/2&&r[3]<=Math.PI/2;
        function envelope(r){return [r[0]-1e-6,r[1]-1e-6,r[2]+1e-6,r[3]+1e-6,r[4]-1,r[5]+61];}
        function union(a,b){return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3]),Math.min(a[4],b[4]),Math.max(a[5],b[5])];}
        function correction(r){
            if(!valid(r))return null;
            const b=r.slice(0,4).map(x=>x*deg),[w,s,e,n]=b;
            if(w<lenzburgExperiment[0]||s<lenzburgExperiment[1]||e>lenzburgExperiment[2]||n>lenzburgExperiment[3]||!grid.covers(b))return null;
            const lon=(w+e)/2,lat=(s+n)/2;
            const diameter=Math.hypot((e-w)*111320*Math.cos(lat*rad),(n-s)*111320);
            if(diameter>1800)return null;
            const offset=transform(0,'ln02',canonical,lon,lat,grid);
            const offsets=[[w,s],[w,n],[e,s],[e,n]].map(([x,y])=>grid.offset(x,y));
            // Bound grid variation and local-up approximation before use.
            if(!offsets.every(x=>Number.isFinite(x)&&Math.abs(x-offset)<=.08)||Math.abs(offset)*diameter/6370000>.03)return null;
            const a=C.Cartesian3.fromDegrees(lon,lat,0),z=C.Cartesian3.fromDegrees(lon,lat,offset);
            return M.fromTranslation(C.Cartesian3.subtract(z,a,new C.Cartesian3()));
        }
        function rewrite(json,parent=M.IDENTITY,sourceUrl=officialRoot+"tileset.json"){
            if(!officialUrl(sourceUrl))return json;
            if(seen.has(json))return seen.get(json);
            if(!json?.root||!['1.0','1.1','0.0'].includes(json.asset?.version))return json;
            let count=0,skipped=0,external=0,visited=0;
            // Only explicit geographic-region trees are understood. Unknown
            // metadata/implicit formats fail closed for the complete manifest.
            function visit(node,rawParent,fixedParent,depth){
                if(++visited>300000||depth>128||!valid(node?.boundingVolume?.region))throw Error('Unsupported streamed header');
                const region=node.boundingVolume.region;
                if(!intersects(region)&&M.equals(rawParent,fixedParent))return node;
                if(node.boundingVolume.extensions||node.metadata||node.implicitTiling||node.extensions?.['3DTILES_implicit_tiling']||node.viewerRequestVolume||node.contents)throw Error('Unsupported streamed header');
                if(node.transform&&(!Array.isArray(node.transform)||node.transform.length!==16||!node.transform.every(Number.isFinite)))throw Error('Invalid tile matrix');
                const source=node.transform?M.unpack(node.transform):M.IDENTITY;
                const raw=M.multiply(rawParent,source,new M());
                const content=node.content,uri=content?.uri??content?.url;
                const childJson=typeof uri==='string'&&officialUrl(uri,sourceUrl)&&/\.json(?:[?#]|$)/i.test(uri);
                const direct=typeof uri==='string'&&officialUrl(uri,sourceUrl)&&directPattern.test(uri);
                const contentRegion=content?.boundingVolume?.region??region;
                if(content?.metadata||content?.boundingVolume&&(content.boundingVolume.extensions||!valid(content.boundingVolume.region)))throw Error('Unsupported content bounds');
                const delta=direct?correction(contentRegion):null;
                if(delta)count++;else if(direct&&intersects(contentRegion))skipped++;
                if(childJson&&intersects(region))external++;
                const fixed=delta?M.multiply(delta,raw,new M()):raw;
                const local=M.multiply(M.inverse(fixedParent,new M()),fixed,new M());
                const out={...node};
                if(delta||!M.equals(rawParent,fixedParent))out.transform=M.pack(local,[]);
                // Geographic regions ignore the tile transform in 3D Tiles.
                // Enclose old and translated content, including unloaded external
                // children, before Cesium performs culling and distance tests.
                let bounds=delta||childJson&&intersects(region)?envelope(region):region;
                if((delta||childJson&&intersects(contentRegion))&&content){out.content={...content};if(content.boundingVolume)out.content.boundingVolume={...content.boundingVolume,region:envelope(contentRegion)};bounds=union(bounds,envelope(contentRegion));}
                if(node.children){out.children=node.children.map(c=>visit(c,raw,fixed,depth+1));for(const c of out.children)bounds=union(bounds,c.boundingVolume.region);}
                if(bounds!==region)out.boundingVolume={...node.boundingVolume,region:bounds};
                return out;
            }
            let out;
            try{out={...json,root:visit(json.root,parent,parent,0)};}catch(error){stats.unsupported=(stats.unsupported??0)+1;stats.lastError=String(error.message??error);return json;}
            stats.corrected+=count;stats.skipped+=skipped;stats.external+=external;stats.manifests++;
            const version=/\/v1\/(\d{8})\//.exec(sourceUrl)?.[1]??json.asset?.tilesetVersion??'unversioned';
            if(stats.sourceVersions.length<16&&!stats.sourceVersions.includes(version))stats.sourceVersions.push(version);
            seen.set(json,out);seen.set(out,out);return out;
        }
        function rootResource(url){
            const resource=new C.Resource({url}),clone=resource.clone,fetchJson=resource.fetchJson;
            let fetched=false;
            function wrapClone(...args){const copy=clone.apply(this,args);if(!fetched&&copy.url===url){copy.clone=wrapClone;copy.fetchJson=function(...args){const pending=fetchJson.apply(this,args);if(!pending||fetched||this.url!==url)return pending;fetched=true;return pending.then(json=>rewrite(json,M.IDENTITY,url));};}return copy;}
            resource.clone=wrapClone;return resource;
        }
        return {stats,rewrite,rootResource};
    }
    const createBuildingExperiment=(C,grid)=>createLocalGeometryExperiment(C,grid,'buildings');
    const createVegetationExperiment=(C,grid)=>createLocalGeometryExperiment(C,grid,'vegetation');
    function describe(id){return providers[id]??providers.custom;}
    return Object.freeze({canonical,transform,fromAGL,swissHeightGrid,providers,describe,normalizeUuid,matchesFeature,createBuildingExperiment,createVegetationExperiment,tilesetObservation,probeStreamedSurface,observeStreamedSurface,observeSurfaceBatch,compareStreamedControls});
});
