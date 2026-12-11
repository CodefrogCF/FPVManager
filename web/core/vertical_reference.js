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
            modelMatrix:matrix(tileset.modelMatrix),qualification:tileset.fpvVerticalExperiment?(tileset.fpvVerticalExperiment.scope==='swiss-grid-experiment'?'experimental-national-mixed':'experimental-local-mixed'):'unverified',correctionApplied:!!tileset.fpvVerticalExperiment?.corrected,experiment:tileset.fpvVerticalExperiment??null};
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
    function bridgeProfileControls(axis,featureId,spacingM=25){
        if(!Array.isArray(axis)||axis.length<2||axis.length>256||!normalizeUuid(featureId)||!Number.isFinite(spacingM)||spacingM<5||spacingM>100)throw Error('Invalid bridge profile');
        const p=axis.map(a=>({longitude:a.longitude,latitude:a.latitude})).filter((a,i,all)=>!i||a.longitude!==all[i-1].longitude||a.latitude!==all[i-1].latitude);
        if(p.some(a=>!Number.isFinite(a.longitude)||!Number.isFinite(a.latitude)||a.longitude<5.5||a.longitude>11||a.latitude<45.5||a.latitude>48.5))throw Error('Invalid Swiss bridge axis');
        const ds=[0],rad=Math.PI/180;
        for(let i=1;i<p.length;i++){const a=p[i-1],b=p[i];ds.push(ds.at(-1)+6378137*rad*Math.hypot((b.longitude-a.longitude)*Math.cos((a.latitude+b.latitude)*rad/2),b.latitude-a.latitude));}
        const total=ds.at(-1);if(total<1||total>20000)throw Error('Invalid bridge length');
        const segments=Math.min(63,Math.max(1,Math.ceil(total/spacingM)));
        return Array.from({length:segments+1},(_,j)=>{const along=total*j/segments;let i=0;while(i<ds.length-2&&ds[i+1]<=along)i++;const a=p[i],b=p[i+1],t=(along-ds[i])/(ds[i+1]-ds[i]||1);return {longitude:a.longitude+(b.longitude-a.longitude)*t,latitude:a.latitude+(b.latitude-a.latitude)*t,alongM:along,featureProperty:'UUID',featureId};});
    }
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
    function createLocalGeometryExperiment(C,grid,kind,{nationwide=false}={}){
        if(C.VERSION!=='1.145.0'||grid?.reference!=='ln02'||!grid.covers)throw Error('Unsupported streamed datum experiment');
        const vegetation=kind==='vegetation',structures=kind==='structures';
        if(!['buildings','vegetation','structures'].includes(kind))throw Error('Unknown geometry provider');
        const bounds=nationwide?Object.freeze([5.85,45.75,10.5,47.85]):lenzburgExperiment;
        const stats={provider:structures?'swissStructures':vegetation?'swissVegetation':'swissBuildings',scope:nationwide?'swiss-grid-experiment':'lenzburg-local-experiment',bounds,corrected:0,skipped:0,external:0,manifests:0,sourceVersions:[],skipReasons:{},skippedSamples:[],failedManifests:[],visitedHeaders:0,attemptedHeaders:0,rewriteWallMs:0,affineCorrected:0,cartesianContainers:0,maxAffineBoundM:0,quarantined:0,oversizeAttempted:0};
        const officialRoot=structures?'https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/':vegetation?'https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/':'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/';
        const directPattern=vegetation||structures?/\.(?:i3dm|b3dm|cmpt|glb)(?:[?#]|$)/i:/\.(?:b3dm|glb)(?:[?#]|$)/i;
        const officialUrl=(uri,base=officialRoot)=>{try{return new URL(uri,base).href.startsWith(officialRoot);}catch(_){return false;}};
        const seen=new WeakMap(),quarantineRegions=[];let coverageUnknown=false;
        const allowAffine=nationwide&&(kind==='buildings'||structures);
        const maxDiameter=structures?60000:6000;
        const M=C.Matrix4,deg=180/Math.PI,rad=1/deg;
        const intersects=r=>r[0]*deg<bounds[2]&&r[2]*deg>bounds[0]&&r[1]*deg<bounds[3]&&r[3]*deg>bounds[1];
        const valid=r=>Array.isArray(r)&&r.length===6&&r.every(Number.isFinite)&&r[0]<r[2]&&r[1]<r[3]&&r[4]<=r[5]&&r[0]>=-Math.PI&&r[2]<=Math.PI&&r[1]>=-Math.PI/2&&r[3]<=Math.PI/2;
        function envelope(r){return [r[0]-1e-6,r[1]-1e-6,r[2]+1e-6,r[3]+1e-6,r[4]-1,r[5]+61];}
        function union(a,b){if(a[0]<=b[0]&&a[1]<=b[1]&&a[2]>=b[2]&&a[3]>=b[3]&&a[4]<=b[4]&&a[5]>=b[5])return a;return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3]),Math.min(a[4],b[4]),Math.max(a[5],b[5])];}
        function correction(r,reject,onAffine){
            if(!valid(r))return reject('invalid-region');
            const b=r.slice(0,4).map(x=>x*deg),[w,s,e,n]=b;
            if(w<bounds[0]||s<bounds[1]||e>bounds[2]||n>bounds[3])return reject('outside-scope');
            if(!grid.covers(b))return reject('grid-nodata');
            const lon=(w+e)/2,lat=(s+n)/2;
            const diameter=Math.hypot((e-w)*111320*Math.cos(lat*rad),(n-s)*111320);
            if(diameter>1800&&(!allowAffine||diameter>maxDiameter))return reject('tile-too-large');
            const offset=transform(0,'ln02',canonical,lon,lat,grid);
            // Include every crossed grid line: bilinear interpolation extrema on
            // each clipped cell occur at its corners, not just tile corners.
            const xs=[w,e],ys=[s,n];
            for(let i=Math.ceil((w-5.85)*120);5.85+i/120<e;i++)xs.push(5.85+i/120);
            for(let i=Math.ceil((s-45.75)*120);45.75+i/120<n;i++)ys.push(45.75+i/120);
            let rigid=true;
            for(const x of xs)for(const y of ys){const value=grid.offset(x,y);if(!Number.isFinite(value))return reject('grid-nodata');if(Math.abs(value-offset)>.07)rigid=false;}
            // Bound grid variation and local-up approximation before use.
            if(diameter<=1800&&rigid&&Math.abs(offset)*diameter/6370000<=.03){
                const a=C.Cartesian3.fromDegrees(lon,lat,0),z=C.Cartesian3.fromDegrees(lon,lat,offset);
                return M.fromTranslation(C.Cartesian3.subtract(z,a,new C.Cartesian3()));
            }
            if(!allowAffine)return reject('approximation-budget');
            if(xs.length*ys.length>4096)return reject('affine-work-budget');
            // A bounded world-space affine approximation to the displacement
            // field. No global scale, no vertex edits and no change of datum
            // for unrelated children. Certify the entire declared content
            // region, including height extremes and every intersected grid cell.
            const affine=affineCorrection(r,xs,ys,grid,lon,lat);
            if(!affine)return reject('affine-budget');
            onAffine(affine.bound);return affine.matrix;
        }
        function affineCorrection(r,xs,ys,grid,lon,lat){
            if(r[4]<-1000||r[5]>10000||r[5]-r[4]>3000)return null;
            xs.sort((a,b)=>a-b);ys.sort((a,b)=>a-b);
            // Remove coincident edges caused by floating-point grid boundaries.
            xs=xs.filter((v,i)=>!i||v-xs[i-1]>1e-10);ys=ys.filter((v,i)=>!i||v-ys[i-1]>1e-10);
            if(xs.length<2||ys.length<2)return null;
            const P=C.Cartesian3,vec=(x,y,z)=>new P(x,y,z),sub=(a,b)=>P.subtract(a,b,new P()),mag=P.magnitude;
            const displacement=(x,y)=>{const h=grid.offset(x,y);if(!Number.isFinite(h))throw Error('Affine grid sample unavailable');return vec(h*Math.cos(y*rad)*Math.cos(x*rad),h*Math.cos(y*rad)*Math.sin(x*rad),h*Math.sin(y*rad));};
            const h=(r[4]+r[5])/2,origin=P.fromDegrees(lon,lat,h),frame=C.Transforms.eastNorthUpToFixedFrame(origin),inv=M.inverseTransformation(frame,new M());
            const t=displacement(lon,lat),w=xs[0],e=xs.at(-1),s=ys[0],n=ys.at(-1);
            const local=(x,y,z)=>M.multiplyByPoint(inv,P.fromDegrees(x,y,z),new P());
            const east=P.divideByScalar(sub(displacement(e,lat),displacement(w,lat)),local(e,lat,h).x-local(w,lat,h).x,new P());
            const north=P.divideByScalar(sub(displacement(lon,n),displacement(lon,s)),local(lon,n,h).y-local(lon,s,h).y,new P());
            const norm=mag(east)+mag(north);
            if(!Number.isFinite(norm)||norm>0.001)return null;
            // Bounded local linear displacement; Frobenius/operator bound is
            // conservatively majorized by the sum of the column lengths.
            const predict=p=>P.add(t,P.add(P.multiplyByScalar(east,p.x,new P()),P.multiplyByScalar(north,p.y,new P()),new P()),new P());
            const samples=xs.map(x=>ys.map(y=>({d:displacement(x,y),g:grid.offset(x,y)})));
            let worst=0;
            for(let i=0;i<xs.length-1;i++)for(let j=0;j<ys.length-1;j++){
                const dx=(xs[i+1]-xs[i])*rad,dy=(ys[j+1]-ys[j])*rad;
                const a=samples[i][j].g,b=samples[i+1][j].g,c=samples[i][j+1].g,d=samples[i+1][j+1].g;
                const gx=Math.max(Math.abs(b-a),Math.abs(d-c))/dx,gy=Math.max(Math.abs(c-a),Math.abs(d-b))/dy;
                let corner=0;
                for(const k of [i,i+1])for(const l of [j,j+1])for(const z of [r[4],r[5]])corner=Math.max(corner,mag(sub(samples[k][l].d,predict(local(xs[k],ys[l],z)))));
                // Linear interpolation error <= max |f''| * interval^2/8.
                // The grid is bilinear per cell; unit-normal first/second
                // angular derivatives are <=1. For WGS84 and the allowed
                // heights, 1e7 m/rad² bounds pure ECEF angular derivatives.
                // ECEF and the prediction are linear in height.
                const remainder=((60+2*gx+1e7*norm)*dx*dx+(60+2*gy+1e7*norm)*dy*dy)/8;
                worst=Math.max(worst,corner+remainder+1e-6);
            }
            if(!Number.isFinite(worst)||worst>.1)return null;
            // Columns are world-space displacement derivatives in the ENU
            // frame. Add them to the identity in world coordinates.
            const localDelta=M.fromArray([east.x,east.y,east.z,0,north.x,north.y,north.z,0,0,0,0,0,t.x,t.y,t.z,1]);
            // localDelta maps ENU positions to displacement plus homogeneous
            // coordinate; compose with world->ENU then add the identity linear
            // part (not the homogeneous component).
            const matrix=M.multiply(localDelta,inv,new M());
            matrix[0]+=1;matrix[5]+=1;matrix[10]+=1;
            return {matrix,bound:worst};
        }
        // Only a contentless root container can use a Cartesian box here.
        // Expand its original oriented box in local units to contain a world
        // displacement of up to 61m. Never reinterpret local box coordinates
        // as geographic degrees or use its centre as a datum observation.
        function expandedRootBox(box,world){
            if(!Array.isArray(box)||box.length!==12||!box.every(Number.isFinite))throw Error('Invalid Cartesian root box');
            const P=C.Cartesian3,axes=[3,6,9].map(i=>new P(...box.slice(i,i+3))),lengths=axes.map(P.magnitude);
            if(lengths.some(x=>x<=0))throw Error('Degenerate Cartesian root box');
            const unit=axes.map((a,i)=>P.divideByScalar(a,lengths[i],new P()));
            if(Math.abs(P.dot(unit[0],unit[1]))>1e-6||Math.abs(P.dot(unit[0],unit[2]))>1e-6||Math.abs(P.dot(unit[1],unit[2]))>1e-6)throw Error('Nonorthogonal Cartesian root box');
            const inverse=M.inverse(world,new M());
            if(!M.equalsEpsilon(M.multiply(world,inverse,new M()),M.IDENTITY,1e-7))throw Error('Singular Cartesian root transform');
            const expanded=box.slice(0,3);
            for(let i=0;i<3;i++){
                const u=unit[i],localRow=new P(u.x*inverse[0]+u.y*inverse[1]+u.z*inverse[2],u.x*inverse[4]+u.y*inverse[5]+u.z*inverse[6],u.x*inverse[8]+u.y*inverse[9]+u.z*inverse[10]);
                const length=lengths[i]+61*P.magnitude(localRow);
                if(!Number.isFinite(length))throw Error('Invalid Cartesian expansion');
                expanded.push(u.x*length,u.y*length,u.z*length);
            }
            return expanded;
        }
        function rewrite(json,parent=M.IDENTITY,sourceUrl=officialRoot+"tileset.json"){
            if(!officialUrl(sourceUrl))return json;
            if(seen.has(json))return seen.get(json);
            const start=typeof performance!=='undefined'?performance.now():Date.now();
            let count=0,skipped=0,external=0,visited=0,affineCount=0,boxCount=0,maxBound=0,quarantined=0,oversizeAttempted=0,context={path:'root'};
            const reasons={},samples=[],rejectedRegions=[];
            const version=/\/v1\/(\d{8})\//.exec(sourceUrl)?.[1]??json?.asset?.tilesetVersion??'unversioned';
            const shortUrl=String(sourceUrl).split(/[?#]/)[0].slice(0,300);
            const fail=reason=>{throw Error(reason);};
            const safeKeys=v=>Object.keys(v??{}).slice(0,12).map(k=>k.slice(0,80));
            function sample(reason,r,uri){
                reasons[reason]=(reasons[reason]??0)+1;
                if(samples.length<64)samples.push({reason,manifest:shortUrl,path:context.path,uri:String(uri??'').split(/[?#]/)[0].slice(0,200),region:r?.slice(0,6)});
                return null;
            }
            // Explicit geographic-region trees and a bounded Cartesian root container. Unknown
            // metadata/implicit formats fail closed for the complete manifest.
            function visit(node,rawParent,fixedParent,depth,path){
                context={path,node};
                if(++visited>300000||depth>128)fail('Manifest traversal budget exceeded');
                const region=node?.boundingVolume?.region;
                const content=node?.content,uri=content?.uri??content?.url;
                const childJson=typeof uri==='string'&&officialUrl(uri,sourceUrl)&&/\.json(?:[?#]|$)/i.test(uri);
                const boxRoot=nationwide&&(kind==='buildings'||structures)&&Array.isArray(node?.boundingVolume?.box)&&
                    (!content&&Array.isArray(node?.children)&&node.children.length>0||childJson&&!node.children?.length)&&
                    !content?.boundingVolume&&!content?.metadata&&!content?.extensions&&M.equals(rawParent,fixedParent);
                if(!boxRoot&&!valid(region))fail('Unsupported streamed header: geographic region required');
                if(!boxRoot&&!intersects(region)&&M.equals(rawParent,fixedParent))return node;
                if(node.boundingVolume.extensions||node.metadata||node.implicitTiling||node.extensions?.['3DTILES_implicit_tiling']||node.viewerRequestVolume||node.contents)fail('Unsupported streamed header: extensions, metadata, request volume or multiple contents');
                if(node.transform&&(!Array.isArray(node.transform)||node.transform.length!==16||!node.transform.every(Number.isFinite)||node.transform[3]!==0||node.transform[7]!==0||node.transform[11]!==0||node.transform[15]!==1))throw Error('Invalid tile matrix');
                const source=node.transform?M.unpack(node.transform):M.IDENTITY;
                const raw=source===M.IDENTITY?rawParent:M.multiply(rawParent,source,new M());
                if(boxRoot){
                    const out={...node,boundingVolume:{...node.boundingVolume,box:expandedRootBox(node.boundingVolume.box,raw)}};
                    if(node.children)out.children=node.children.map((c,i)=>visit(c,raw,raw,depth+1,`${path}/${i}`));
                    if(childJson)external++;
                    boxCount++;return out;
                }
                const direct=typeof uri==='string'&&officialUrl(uri,sourceUrl)&&directPattern.test(uri);
                if(structures&&nationwide&&content&&!direct&&!childJson)fail('Unsupported structures content');
                const contentRegion=content?.boundingVolume?.region??region;
                if(content?.metadata||content?.boundingVolume&&(content.boundingVolume.extensions||!valid(content.boundingVolume.region)))throw Error('Unsupported content bounds');
                const delta=direct?correction(contentRegion,reason=>intersects(contentRegion)?sample(reason,contentRegion,uri):null,bound=>{affineCount++;maxBound=Math.max(maxBound,bound);}):null;
                if(structures&&direct&&intersects(contentRegion)){
                    const r=contentRegion,mid=(r[1]+r[3])/2;
                    if(Math.hypot((r[2]-r[0])*6378137*Math.cos(mid),(r[3]-r[1])*6378137)>1800)oversizeAttempted++;
                }
                if(delta)count++;else if(direct&&intersects(contentRegion))skipped++;
                if(childJson&&intersects(region))external++;
                const fixed=delta?M.multiply(delta,raw,new M()):raw;
                const needsMatrix=!!delta||!M.equals(rawParent,fixedParent);
                const out={...node};
                if(needsMatrix)out.transform=M.pack(M.multiply(M.inverse(fixedParent,new M()),fixed,new M()),[]);
                // Geographic regions ignore the tile transform in 3D Tiles.
                // Enclose old and translated content, including unloaded external
                // children, before Cesium performs culling and distance tests.
                // In the national structures experiment, do not publish a known LN02
                // content tile into the corrected scene when its approximation failed.
                // Keep descendants and source LOD metadata; this is a gap, not a clear volume.
                const quarantine=structures&&nationwide&&direct&&!delta&&intersects(contentRegion);
                if(quarantine){delete out.content;quarantined++;if(rejectedRegions.length<8192)rejectedRegions.push(contentRegion.slice(0,6));}
                let bounds=delta||childJson&&intersects(region)?envelope(region):region;
                if((delta||childJson&&intersects(contentRegion))&&content){out.content={...content};if(content.boundingVolume)out.content.boundingVolume={...content.boundingVolume,region:envelope(contentRegion)};bounds=union(bounds,envelope(contentRegion));}
                let childrenChanged=false;
                if(node.children){const children=node.children.map((c,i)=>visit(c,raw,fixed,depth+1,`${path}/${i}`));for(let i=0;i<children.length;i++){if(!valid(children[i].boundingVolume.region))fail('Unsupported mixed Cartesian child of geographic container');bounds=union(bounds,children[i].boundingVolume.region);childrenChanged ||= children[i]!==node.children[i];}if(childrenChanged)out.children=children;}
                if(bounds!==region)out.boundingVolume={...node.boundingVolume,region:bounds};
                return needsMatrix||out.content!==node.content||childrenChanged||bounds!==region?out:node;
            }
            let out;
            try{
                if(!json?.root||!['1.0','1.1','0.0'].includes(json.asset?.version))fail('Unsupported manifest asset version or missing root');
                out={...json,root:visit(json.root,parent,parent,0,'root')};
            }catch(error){
                stats.unsupported=(stats.unsupported??0)+1;stats.lastError=String(error.message??error);
                if(stats.failedManifests.length<24)stats.failedManifests.push({manifest:shortUrl,sourceVersion:version,reason:stats.lastError,path:context.path,volumeKeys:safeKeys(context.node?.boundingVolume),nodeKeys:safeKeys(context.node),contentKeys:safeKeys(context.node?.content),contentVolumeKeys:safeKeys(context.node?.content?.boundingVolume),uri:String(context.node?.content?.uri??context.node?.content?.url??'').split(/[?#]/)[0].slice(0,200),attemptedHeaders:visited,discardedCorrections:count,discardedSkips:skipped});
                stats.attemptedHeaders+=visited;stats.rewriteWallMs+=(typeof performance!=='undefined'?performance.now():Date.now())-start;
                // Failed traversal is transactional: do not count provisional corrections/skips.
                if(structures&&nationwide){coverageUnknown=true;throw Error('Unqualified structures manifest: '+stats.lastError);}
                seen.set(json,json);return json;
            }
            if(quarantineRegions.length+quarantined>8192||rejectedRegions.length!==quarantined)coverageUnknown=true;
            else quarantineRegions.push(...rejectedRegions);
            stats.quarantined+=quarantined;stats.oversizeAttempted+=oversizeAttempted;
            stats.corrected+=count;stats.affineCorrected+=affineCount;stats.cartesianContainers+=boxCount;stats.maxAffineBoundM=Math.max(stats.maxAffineBoundM,maxBound);stats.skipped+=skipped;stats.external+=external;stats.manifests++;
            stats.visitedHeaders+=visited;stats.attemptedHeaders+=visited;stats.rewriteWallMs+=(typeof performance!=='undefined'?performance.now():Date.now())-start;
            for(const [reason,n] of Object.entries(reasons))stats.skipReasons[reason]=(stats.skipReasons[reason]??0)+n;
            stats.skippedSamples.push(...samples.slice(0,Math.max(0,64-stats.skippedSamples.length)));
            if(stats.sourceVersions.length<16&&!stats.sourceVersions.includes(version))stats.sourceVersions.push(version);
            seen.set(json,out);seen.set(out,out);return out;
        }
        function rootResource(url){
            const resource=new C.Resource({url}),clone=resource.clone,fetchJson=resource.fetchJson;
            let fetched=false;
            function wrapClone(...args){const copy=clone.apply(this,args);if(!fetched&&copy.url===url){copy.clone=wrapClone;copy.fetchJson=function(...args){const pending=fetchJson.apply(this,args);if(!pending||fetched||this.url!==url)return pending;fetched=true;return pending.then(json=>rewrite(json,M.IDENTITY,url));};}return copy;}
            resource.clone=wrapClone;return resource;
        }
        function coverageAt(point){
            if(!point||![point.longitude,point.latitude].every(Number.isFinite)||coverageUnknown)return 'unknown';
            const x=point.longitude*rad,y=point.latitude*rad,pad=10/6378137;
            return quarantineRegions.some(r=>x>=r[0]-pad&&x<=r[2]+pad&&y>=r[1]-pad&&y<=r[3]+pad)?'quarantined':'not-quarantined';
        }
        return {stats,rewrite,rootResource,coverageAt};
    }
    const createBuildingExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'buildings',options);
    const createVegetationExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'vegetation',options);
    const createStructuresExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'structures',options);
    function describe(id){return providers[id]??providers.custom;}
    return Object.freeze({canonical,transform,fromAGL,swissHeightGrid,providers,describe,normalizeUuid,matchesFeature,createBuildingExperiment,createVegetationExperiment,createStructuresExperiment,tilesetObservation,probeStreamedSurface,observeStreamedSurface,observeSurfaceBatch,bridgeProfileControls,compareStreamedControls});
});
