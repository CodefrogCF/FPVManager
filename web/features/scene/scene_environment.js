(function(root,factory){
    const api=factory(typeof module==='object'&&module.exports?require('../map/map_providers.js'):root.FPVMapProviders,
        typeof module==='object'&&module.exports?require('./scene_tile_loading.js'):root.FPVSceneTileLoading,
        typeof module==='object'&&module.exports?require('../vegetation/vegetation_models.js'):root.FPVVegetationModels,
        root.FPVVegetationShaderSeed);
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVSceneEnvironment=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(Credits,SceneTileLoading,VegetationModels,VegetationShaderSeed){
    'use strict';
    const Swiss=typeof module==='object'&&module.exports?require('../../core/swiss_geospatial_sources.generated.js'):globalThis.FPVSwissSources;
    const Vertical=typeof module==='object'&&module.exports?require('../../core/vertical_reference.js'):globalThis.FPVVerticalReference;
    const creditApi=Credits??{retainStaticCredit:(d,c)=>d?.addStaticCredit(c),releaseStaticCredit:(d,c)=>d?.removeStaticCredit(c)};
    const sources=Object.freeze({
        buildings:Swiss.datasets.buildings.services.tiles3d,
        vegetation:Swiss.datasets.vegetation.services.tiles3d,
        structures:Swiss.datasets.structures.services.tiles3d
    });
    const budgets=Object.freeze({quality:[12,24,48,24,8],balanced:[24,40,32,16,4],performance:[40,64,24,12,2],compatibility:[52,72,16,8,2],navigation:[32,56,24,12,2]});
    // Conservative pre-optimization budgets. The larger cache admitted more
    // fine geometry and regressed the controlled route benchmark.
    const structureBudgets=Object.freeze({
        quality:[24,16,8],balanced:[24,16,4],performance:[40,16,2],
        compatibility:[52,16,2],navigation:[32,16,2]
    });
    // Opt-in experimental budgets; mobile and compatibility retain conservative limits.
    const stableBudgets=Object.freeze({quality:[192,96,64,32],balanced:[96,48,32,16],performance:[48,24,24,8],compatibility:[24,12,16,4],navigation:[48,24,24,8]});
    // Visual tileset memory is independent of the native CPU mesh budget.
    const urbanBuildingBudgets=Object.freeze({quality:[384,1024,128],balanced:[192,576,64],performance:[48,96,16],compatibility:[16,24,4],navigation:[192,384,64]});
    const urbanStructureBudgets=Object.freeze({quality:[64,128,24],balanced:[48,96,16],performance:[24,48,8],compatibility:[16,16,2],navigation:[48,96,16]});
    const buildingAppearances=new Set(['source','legacy','materials','detail']);
    const benchmarkSse=new Set([24,32,40,48,64]),benchmarkCache=new Set([16,24,32,48]);
    function validateStructureTuning(value){
        if(value==null)return null;
        if(typeof value!=='object'||Array.isArray(value)||!benchmarkSse.has(value.sse)||
            !benchmarkCache.has(value.cacheMiB)||typeof value.bridgeSupports!=='boolean'||
            (value.bridgeMode!==undefined&&(![0,1,2].includes(value.bridgeMode)||(!value.bridgeSupports&&value.bridgeMode!==0)))||
            Object.keys(value).some(key=>!['sse','cacheMiB','bridgeSupports','bridgeMode'].includes(key)))throw Error('Invalid benchmark structure tuning');
        return {sse:value.sse,cacheMiB:value.cacheMiB,bridgeSupports:value.bridgeSupports,bridgeMode:value.bridgeMode??0};
    }
    function time(value){
        if(value==null)return null;
        if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value))throw Error('Expected UTC scene time');
        const date=new Date(value);
        if(!Number.isFinite(date.getTime())||date.getUTCFullYear()<1900||date.getUTCFullYear()>2100||
            date.toISOString().slice(0,19)!==value.slice(0,19))throw Error('Scene date must be within 1900–2100');
        return date.toISOString();
    }
    // Use the same aperture equations for loaded 3D model walls as for Globe
    // terrain. Source textures and horizontal surfaces remain untouched.
    function modelPortalShaderOptions(C,specs,detail=null,viewMatrix=C.Matrix4?.IDENTITY,capacity=8,uniformsOnly=false){
        const tunnel=typeof module==='object'&&module.exports?module.exports.FPVTunnelFlythrough:globalThis.FPVTunnelFlythrough;
        if(!tunnel?.portalClipShaderSource||!C.UniformType?.VEC3||!C.UniformType?.VEC4)return null;
        const uniforms={...(detail?.uniforms||{})};
        if(!Number.isInteger(capacity)||capacity<specs.length||capacity<1||capacity>tunnel.MAX_PORTAL_APERTURES)return null;
        for(let i=0;i<capacity;i++){
            const values=tunnel.apertureUniforms(C,specs[i]||null,i,{uniformPrefix:'fpvAperture'});
            if(!values)return null;
            if(specs[i]&&viewMatrix){
                const suffix=i||'',high=`fpvApertureOriginHigh${suffix}`,low=`fpvApertureOriginLow${suffix}`;
                const origin=C.Cartesian3.add(values[high],values[low],new C.Cartesian3());
                values[high]=C.Matrix4.multiplyByPoint(viewMatrix,origin,new C.Cartesian3());
                values[low]=new C.Cartesian3();
                // Transform the three directions once per camera change,
                // not in every fragment for each possible portal.
                for(const field of ['East','North','Up']){
                    const name=`fpvAperture${field}${suffix}`;
                    values[name]=C.Matrix4.multiplyByPointAsVector(viewMatrix,values[name],new C.Cartesian3());
                }
            }
            for(const [name,value] of Object.entries(values))uniforms[name]={
                type:name.includes('Bounds')||name.includes('Roof')?C.UniformType.VEC4:C.UniformType.VEC3,value};
        }
        if(uniformsOnly)return {uniforms};
        const helper=tunnel.portalClipShaderSource({uniformPrefix:'fpvAperture',count:capacity,
            declareUniforms:false,originInEyeCoordinates:true,axesInEyeCoordinates:true});
        return {...(detail||{}),uniforms,fragmentShaderText:helper+
            (detail?.fragmentShaderText||'').replace('void fragmentMain(', 'void fpvBuildingDetail(')+`
            void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
                vec3 positionEC = fsInput.attributes.positionEC;
                if (fpvApertureBounds.x >= 0.5) {
                    vec3 face = cross(dFdx(positionEC), dFdy(positionEC));
                    if (fpvPortalClips(positionEC, face)) discard;
                }
                ${detail?'fpvBuildingDetail(fsInput, material);':''}
            }`};
    }
    // Swiss-wide fixed metric basis: independent of per-tile/model origins.
    // Spatial colour fields are synthetic, not building identity or semantics.
    function enhancedBuildingShaderSource(C,profile,appearance){
        return {
            varyings:{v_fpv_roof:C.VaryingType.FLOAT,v_fpv_grid:C.VaryingType.VEC3,v_fpv_side:C.VaryingType.FLOAT},
            uniforms:{u_fpv_detail:{type:C.UniformType.FLOAT,value:profile==='quality'?.85:.50},
                u_fpv_close:{type:C.UniformType.FLOAT,value:profile==='quality'&&appearance==='detail'?1:0}},
            vertexShaderText:`void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
                vec3 offset = (czm_model[3].xyz - vec3(4329203.999028861,623847.826299891,4626573.039215522)) + mat3(czm_model) * vsInput.attributes.positionMC;
                vec3 normalWC = normalize(czm_inverseViewRotation * (czm_normal * vsInput.attributes.normalMC));
                vec3 up = normalize(offset + vec3(4329203.999028861,623847.826299891,4626573.039215522));
                v_fpv_roof = abs(dot(normalWC, up));
                v_fpv_grid = vec3(dot(offset,vec3(-0.142628934,0.989776231,0.000000000)),dot(offset,vec3(-0.721515820,-0.103972018,0.684547106)),dot(offset,vec3(0.677548454,0.097636224,0.728968627)));
                v_fpv_side = abs(dot(normalWC,vec3(-0.142628934,0.989776231,0.000000000))) - abs(dot(normalWC,vec3(-0.721515820,-0.103972018,0.684547106)));
            }`,
            fragmentShaderText:`
                float fpvMaterialHash(vec2 p) {
                    vec3 q = fract(vec3(p.xyx) * 0.1031);
                    q += dot(q, q.yzx + 33.33);
                    return fract((q.x + q.y) * q.z);
                }
                float fpvField(vec2 p) {
                    vec2 cell=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
                    return mix(mix(fpvMaterialHash(cell),fpvMaterialHash(cell+vec2(1,0)),f.x),
                               mix(fpvMaterialHash(cell+vec2(0,1)),fpvMaterialHash(cell+vec2(1,1)),f.x),f.y);
                }
                void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
                    #if !defined(HAS_BASE_COLOR_TEXTURE) && !defined(HAS_COLOR_0)
                    float materialDistance=length(fsInput.attributes.positionEC);
                    // Fade only synthetic untextured tint; distant source
                    // materials are unchanged. Keep derivatives in the full
                    // fragment path for nearby detail (outside detail branch).
                    float tint=1.0-smoothstep(350.0,650.0,materialDistance);
                    vec3 p=v_fpv_grid;
                    float roof=smoothstep(0.55,0.82,v_fpv_roof);
                    // No procedural contribution at or beyond 650 m. The
                    // close-detail derivative path below is only used in the
                    // uniform quality/detail mode, where derivatives must be
                    // evaluated before any non-uniform branch.
                    // At 650 m both tint and close detail are exactly zero,
                    // also in the quality profile. The derivative-dependent
                    // 110 m detail region is far inside this outer gate.
                    if(tint<=0.0)return;
                    float seed=fpvField(p.xy/37.0);
                    vec3 roofColor=mix(vec3(0.60,0.29,0.20),vec3(0.48,0.52,0.55),smoothstep(0.35,0.75,seed));
                    vec3 shade=roofColor;
                    // Fully upward surfaces need no facade palette.
                    if(roof<1.0){
                        // Representative synthetic plaster, concrete, wood, brick,
                        // natural stone and metal tones; smooth spatial transitions.
                        vec3 wall=mix(vec3(0.92,0.88,0.80),vec3(0.69,0.70,0.72),smoothstep(0.08,0.26,seed));
                        wall=mix(wall,vec3(0.61,0.43,0.29),smoothstep(0.26,0.40,seed));
                        wall=mix(wall,vec3(0.66,0.36,0.27),smoothstep(0.42,0.55,seed));
                        wall=mix(wall,vec3(0.70,0.66,0.57),smoothstep(0.58,0.73,seed));
                        wall=mix(wall,vec3(0.65,0.70,0.73),smoothstep(0.80,0.95,seed));
                        shade=mix(wall,roofColor,roof);
                    }
                    // Distance fading, no new geometry, alpha or depth writes.
                    if(u_fpv_close>0.5){
                        float dist=materialDistance;
                        float detail=1.0-smoothstep(45.0,110.0,dist);
                        // Derivatives must be evaluated before the per-fragment
                        // branch. Beyond 110 m the old procedural contribution
                        // was exactly zero; skip masks and hashes there.
                        float horizontal=mix(p.x,p.y,step(0.0,v_fpv_side));
                        // Linear UV transforms share the same screen footprint.
                        // Staggered brick UVs below still need their own derivative.
                        vec2 wallUv=vec2(horizontal,p.z);
                        vec2 footprint=fwidth(wallUv);
                        vec2 uv=wallUv/vec2(2.8,3.1);
                        vec2 aa=clamp(footprint/vec2(2.8,3.1),vec2(0.002),vec2(0.25));
                        float roofUv=p.x/0.6;
                        float roofAA=clamp(fwidth(roofUv),0.002,0.25);
                        vec2 brickUv=wallUv/vec2(0.40,0.20);
                        // The original stagger contributes to the derivative.
                        brickUv.x+=0.5*mod(floor(brickUv.y),2.0);
                        vec2 mortarAA=clamp(fwidth(brickUv),vec2(0.005),vec2(0.25));
                        float woodUv=horizontal/0.18;
                        float woodAA=clamp(footprint.x/0.18,0.005,0.25);
                        float grainFade=1.0-smoothstep(0.04,0.18,max(footprint.x,footprint.y));
                        if(detail>0.0){
                            // All derivatives are available before surface selection.
                            float wallDetail=0.0, roofDetail=0.0;
                            if(roof<1.0){
                                vec2 f=abs(fract(uv)-0.5);
                                vec2 windowMask=1.0-smoothstep(vec2(0.22,0.25)-aa,vec2(0.22,0.25)+aa,f);
                                float windows=windowMask.x*windowMask.y*(1.0-roof)*(1.0-smoothstep(0.20,0.45,v_fpv_roof));
                                vec2 mortar=1.0-smoothstep(vec2(0.025),vec2(0.025)+mortarAA,abs(fract(brickUv)-0.5));
                                float brickWeight=smoothstep(0.40,0.52,seed)*(1.0-smoothstep(0.57,0.65,seed));
                                float woodWeight=smoothstep(0.25,0.36,seed)*(1.0-smoothstep(0.39,0.47,seed));
                                float board=1.0-smoothstep(0.025,0.025+woodAA,abs(fract(woodUv)-0.5));
                                float grain=fpvMaterialHash(floor(wallUv*8.0));
                                float wallPattern=0.07*brickWeight*max(mortar.x,mortar.y)+0.06*woodWeight*board+0.035*grain*grainFade;
                                wallDetail=0.25*windows+(1.0-roof)*wallPattern;
                            }
                            if(roof>0.0){
                                float seam=1.0-smoothstep(0.04,0.10+roofAA,abs(fract(roofUv)-0.5));
                                roofDetail=0.10*roof*seam;
                            }
                            shade*=1.0-detail*(wallDetail+roofDetail);
                        }
                    }
                    material.diffuse*=mix(vec3(1.0),shade,u_fpv_detail*tint);
                    #endif
                }`
        };
    }
    // Conservative envelope of the actual portal shader discard region. It
    // deliberately includes horizontal faces and the corners of round roofs:
    // only a possible overlap disables CPU authority, never a distant portal.
    function nativePortalCollisionBounds(C,specs){
        const result=[];
        for(const spec of specs){
            const grade=spec?.grade??0,approach=spec?.approachGrade??grade,e=spec?.forward?.east,n=spec?.forward?.north;
            if(![spec?.longitude,spec?.latitude,spec?.floor,spec?.halfWidth,spec?.before,spec?.after,spec?.below,spec?.above,e,n,grade,approach].every(Number.isFinite)||
                Math.abs(Math.hypot(e,n)-1)>.005||Math.abs(grade)>.5||Math.abs(approach)>.5||spec.halfWidth<1||spec.halfWidth>9||spec.before<0||spec.before>28||spec.after<1||spec.after>45||spec.below<0||spec.below>3||spec.above<2||spec.above>18)return null;
            const lon=spec.longitude*Math.PI/180,lat=spec.latitude*Math.PI/180;
            const east=[-Math.sin(lon),Math.cos(lon),0],north=[-Math.sin(lat)*Math.cos(lon),-Math.sin(lat)*Math.sin(lon),Math.cos(lat)];
            const up=[Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)];
            if(!C.Cartesian3?.fromDegrees)return null;
            const origin=C.Cartesian3.fromDegrees(spec.longitude,spec.latitude,spec.floor);
            const grades=[0,-spec.before*approach,spec.after*grade];
            result.push({origin,axes:[east.map((v,i)=>-v*n+north[i]*e),east.map((v,i)=>v*e+north[i]*n),up],
                min:[-spec.halfWidth,-spec.before,-spec.below+Math.min(...grades)],max:[spec.halfWidth,spec.after,spec.above+Math.max(...grades)]});
        }
        return result;
    }
    function nativePortalSweepOverlaps(bounds,p,q,radius){
        if(!bounds)return true; // malformed aperture: preserve the old fail-closed gate
        const pad=radius+.15;
        for(const {origin,axes,min,max} of bounds){
            const a=[p.x-origin.x,p.y-origin.y,p.z-origin.z],d=[q.x-p.x,q.y-p.y,q.z-p.z];
            let lo=0,hi=1;
            for(let i=0;i<3;i++){
                const axis=axes[i],start=axis[0]*a[0]+axis[1]*a[1]+axis[2]*a[2],delta=axis[0]*d[0]+axis[1]*d[1]+axis[2]*d[2];
                const low=min[i]-pad,high=max[i]+pad;
                if(Math.abs(delta)<1e-12){if(start<low||start>high){lo=1;hi=0;break;}continue;}
                const t0=(low-start)/delta,t1=(high-start)/delta;
                lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));if(lo>hi)break;
            }
            if(lo<=hi)return true;
        }
        return false;
    }
    function collisionTileScope(C,tiles,point,id){
        if(!Array.isArray(tiles)||!tiles.length||tiles.length>512)return null;
        const origin=point&&C.Cartesian3?.fromDegrees?.(point.longitude,point.latitude,0);
        const upper=point&&C.Cartesian3?.fromDegrees?.(point.longitude,point.latitude,1);
        const dx=upper&&origin?upper.x-origin.x:NaN,dy=upper&&origin?upper.y-origin.y:NaN,dz=upper&&origin?upper.z-origin.z:NaN;
        const norm=Math.hypot(dx,dy,dz);
        const scoped=norm>.5&&tiles.every(tile=>{const s=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere;return s?.center&&[s.center.x,s.center.y,s.center.z,s.radius].every(Number.isFinite)&&s.radius>=0;});
        const ids=[];
        for(const tile of tiles){
            if(scoped){const s=tile.boundingSphere??tile.boundingVolume.boundingSphere,c=s.center;
                const x=c.x-origin.x,y=c.y-origin.y,z=c.z-origin.z,t=(x*dx+y*dy+z*dz)/norm;
                if(Math.hypot(x-t*dx/norm,y-t*dy/norm,z-t*dz/norm)>s.radius+10)continue;
            }
            if(tile?.contentReady!==true||!tile.content)return null;
            ids.push(`${id(tile)}:${id(tile.content)}`);
        }
        return {ids:ids.sort(),scoped};
    }
    function create(C,viewer,send=()=>{},{urls=sources,timeoutMs=15000,setTimer=setTimeout,clearTimer=clearTimeout,
        cachedOnly=false,isOnline=()=>globalThis.navigator?.onLine!==false,bridgeSupports=null,
        focusAdmissionEnabled=()=>false,radioGeometryFocus=()=>null,beforePortalUpdate=null,getTunnelApertures=()=>[],getTunnelApertureRevision=null,getTunnelApertureCapacity=()=>0,forestComposition,buildingDatumExperiment=false,vegetationDatumExperiment=false,structuresDatumExperiment=false,nationwideDatumExperiment=false,stableSceneRendering=nationwideDatumExperiment,urbanBuildingStreaming=stableSceneRendering,wideSceneHeaders=false,mobile=false,loadBuildingHeightGrid=null,deviceMemoryGiB=globalThis.navigator?.deviceMemory??null,now=()=>Date.now()}={}){
        const scene=viewer.scene,clock=viewer.clock,overrides=new Map();
        const tileLoader=SceneTileLoading?.create(C)??{load:(url,options)=>C.Cesium3DTileset.fromUrl(url,options),dispose(){}};
        const vegetationSeed=VegetationShaderSeed?.create(C,viewer);
        const original={time:C.JulianDate.clone(clock.currentTime),step:clock.clockStep,animate:clock.shouldAnimate,
            light:scene.light,lighting:scene.globe.enableLighting,atmosphere:scene.globe.dynamicAtmosphereLightingFromSun,
            lightingIn:scene.globe.lightingFadeInDistance,lightingOut:scene.globe.lightingFadeOutDistance,
            nightIn:scene.globe.nightFadeInDistance,nightOut:scene.globe.nightFadeOutDistance,
            ambient:scene.globe.vertexShadowDarkness};
        const credit=new C.Credit('© swisstopo',false);
        const forestCredit=new C.Credit('BAFU / WSL · Waldmischungsgrad LFI 2023',false);
        const creditDisplay=viewer.cesiumWidget?.creditDisplay;
        let diagnostics=null,lastBudgetCheck=-Infinity,buildingCollisionFrame=false,buildingCandidates={};
        const collisionGeometryIds=new WeakMap();let collisionGeometryId=0;
        const collisionId=value=>{if(!value||typeof value!=='object')return null;if(!collisionGeometryIds.has(value))collisionGeometryIds.set(value,++collisionGeometryId);return collisionGeometryIds.get(value);};
        const nativeRenderKeys=Object.keys(sources);
        const nativeCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
        const layers=Object.fromEntries(Object.keys(sources).map(key=>[key,{requested:false,tileset:null,pending:null,revision:0,
            phase:'hidden',failed:false,removers:[],lastStatus:null,timer:null,appliedOpacity:null,detailShader:null}]));
        let disposed=false,lighting=false,profile='balanced',credited=false,forestCredited=false,appliedTime=null,structuresOpacity=1;
        let buildingAppearance='legacy';
        let navigating=false,benchmarkLayers=null,benchmarkStructureTuning=null,benchmarkBuildingCacheMode=null,adaptiveSse=null;
        let mobileMemoryPressure=false,memoryPressureEpoch=0,memoryPressureSince=null,
            memoryRecoverySamples=0,lastRecoverySample=null,memoryRecoveries=0,
            memoryRecoveryState='idle',memoryHeadroomAvailableMiB=null,memoryHeadroomRequiredMiB=null;
        let portalCapacity=0,portalApertures=[],portalWorldFrames=[],portalCollisionBounds=[],portalSignature='',lastPortalCheck=-Infinity,lastPortalView=null,lastPortalRevision=null,lastPortalCapacity=0;
        const mapLayers={buildings:false,vegetation:false,structures:false},navigationLayers={buildings:null,vegetation:null};
        function publish(key){
            if(disposed)return;
            const l=layers[key],state=!l.requested?'hidden':l.phase;
            if(l.lastStatus===state || (l.lastStatus===null&&state==='hidden'))return;l.lastStatus=state;
            send('scene-layer-status',{layer:key,state});
        }
        function credits(){
            const needed=Object.values(layers).some(l=>l.requested);
            if(needed!==credited){credited=needed;
                if(needed)creditApi.retainStaticCredit(creditDisplay,credit);else creditApi.releaseStaticCredit(creditDisplay,credit);}
            const forestNeeded=layers.vegetation.requested&&layers.vegetation.usesForestComposition===true;
            if(forestNeeded!==forestCredited){forestCredited=forestNeeded;
                if(forestNeeded)creditApi.retainStaticCredit(creditDisplay,forestCredit);else creditApi.releaseStaticCredit(creditDisplay,forestCredit);}
        }
        function urbanBuildingPolicy(key){
            if(!['buildings','structures'].includes(key)||!urbanBuildingStreaming||mobile||(urls[key]??sources[key])!==sources[key]||key==='structures'&&benchmarkStructureTuning)return null;
            // Low-memory desktop devices retain the conservative policy. On
            // WebView2 deviceMemory may not be exposed; use bounded mid-tier growth.
            if(Number.isFinite(deviceMemoryGiB)&&deviceMemoryGiB<8)return null;
            const [initial,maximum,overflow]=(key==='buildings'?urbanBuildingBudgets:urbanStructureBudgets)[profile];
            // B174 Bern had 5,244 rapid reloads with both caches saturated.
            // Reserve extra capacity only after repeated measured churn.
            const extra=key==='structures'&&deviceMemoryGiB>=8?(layers[key].rapidReserveMiB??0):0;
            return {initial,maximum:Number.isFinite(deviceMemoryGiB)?maximum+extra:Math.ceil((initial+maximum)/2),overflow};
        }
        // A separate visual residency policy: retain already loaded render
        // tiles, not a higher requested LOD. Unknown memory gets a modest cap.
        function mobileBuildingPolicy(key){
            if(!mobile||mobileMemoryPressure||!urbanBuildingStreaming||key!=='buildings'||(urls[key]??sources[key])!==sources[key]||profile==='compatibility')return null;
            const known=Number.isFinite(deviceMemoryGiB),gib=known?deviceMemoryGiB:4;
            if(gib<3)return null;
            const cap=profile==='quality'?(gib>=8?128:known&&gib<4?64:80):
                profile==='performance'?(gib>=8?48:known&&gib<4?32:40):
                (gib>=8?96:known&&gib<4?48:64);
            return {initial:budgets[navigating?'navigation':profile][2],maximum:cap};
        }
        function mobileBuildingObservation(key){
            if(key!=='buildings')return null;
            const l=layers[key],policy=mobileBuildingPolicy(key),enabled=!!policy&&benchmarkBuildingCacheMode!=='fixed';
            return {mode:benchmarkBuildingCacheMode??'automatic',applicable:!!policy,enabled,memoryPressure:mobileMemoryPressure,
                memoryPressureEpoch,memoryRecoveries,memoryRecoverySamples,memoryRecoveryState,
                memoryHeadroomAvailableMiB,memoryHeadroomRequiredMiB,
                memoryPressureAgeMs:mobileMemoryPressure&&memoryPressureSince!==null?Math.max(0,now()-memoryPressureSince):null,
                initialMiB:policy?.initial??null,maximumMiB:policy?(enabled?policy.maximum:policy.initial):null,
                cacheBytes:l.tileset?.cacheBytes??null,pressureWindows:l.cachePressure??0,growths:l.cacheGrowths??0};
        }
        function resetMobileBuildingCache(l){
            l.mobileCacheMiB=0;l.mobileCacheSample=null;l.cachePressure=0;l.churnPressure=0;
        }
        function adaptMobileBuildingCache(instant){
            const key='buildings',l=layers[key],t=l.tileset,policy=mobileBuildingPolicy(key);
            if(!policy||benchmarkBuildingCacheMode==='fixed'||!t?.show||!Number.isFinite(t.totalMemoryUsageInBytes)||!(t.cacheBytes>0)){
                l.mobileCacheSample=null;l.cachePressure=0;return;
            }
            const reloads=l.residency?.reloads??0,unloads=l.residency?.renderableUnloads??0;
            const previous=l.mobileCacheSample;
            l.mobileCacheSample={instant,reloads,unloads};
            if(!previous||instant-previous.instant>4000||instant<=previous.instant||reloads<previous.reloads||unloads<previous.unloads){l.cachePressure=0;return;}
            const occupancy=t.totalMemoryUsageInBytes/t.cacheBytes;
            const dt=Math.max(1,(instant-previous.instant)/1000);
            l.cacheOccupancy=occupancy;
            // Non-rapid reloads matter as well: a repeated 180 degree flight
            // can revisit geometry after >10 seconds. Require eviction and
            // actual repeat loads, not first-time discovery or hierarchy loads.
            const cycling=(reloads-previous.reloads)/dt>=1.5&&(unloads-previous.unloads)/dt>=1;
            const pressure=occupancy>=.85&&cycling;
            // Two pressure windows; one isolated turn or slow frame cannot
            // expand memory by itself. Decay, rather than grow on quiet frames.
            l.cachePressure=pressure?Math.min(2,(l.cachePressure??0)+1):Math.max(0,(l.cachePressure??0)-1);
            const mb=1048576;
            if(l.cachePressure>=2&&t.cacheBytes<policy.maximum*mb){
                l.mobileCacheMiB=Math.min(policy.maximum,Math.max(policy.initial,Math.ceil(t.cacheBytes/mb*1.5)));
                t.cacheBytes=l.mobileCacheMiB*mb;l.cacheGrowths=(l.cacheGrowths??0)+1;l.cachePressure=0;
                // Do not change SSE, overflow, CPU scope or request pacing.
                scene.requestRender();
            }
        }
        function mobileBuildingReloadBudget(key){
            if(!mobile||mobileMemoryPressure||key!=='buildings'||profile==='compatibility')return 0;
            // Small/unknown-memory WebViews get a conservative bound. This
            // cache never increases the live collision registry or GPU cap.
            const known=Number.isFinite(deviceMemoryGiB),gib=known?deviceMemoryGiB:4;
            if(gib<3)return 0;
            if(profile==='performance')return (gib>=4?8:4)*1048576;
            return (gib>=8?(profile==='quality'?40:32):known?16:12)*1048576;
        }
        function cpuBudget(key){
            const mb=1048576,large=!mobile&&urbanBuildingStreaming&&(!Number.isFinite(deviceMemoryGiB)||deviceMemoryGiB>=8);
            const total=large?({quality:256,balanced:128,performance:64,compatibility:48,navigation:128}[profile]??48):(mobile?24:48);
            const initial=mobile?20:Math.min(80,Math.max(40,Math.floor(total/2)));
            return {initial:initial*mb,maximum:Math.floor(total*5/6)*mb,deferredInitial:(mobile?4:8)*mb,deferredMaximum:(total-Math.floor(total*5/6))*mb,reloadCacheBytes:mobileBuildingReloadBudget(key),headerGeometryLimit:key==='structures'&&large&&total>=128?400000:200000};
        }
        let flightFocus=null;
        function setNativeFlightFocus(point){
            if(!point||![point.latitude,point.longitude,point.height].every(Number.isFinite)){flightFocus=null;radioFocusCache=null;syncNativeFar(false);return;}
            const current=nativePoint(point),previous=flightFocus?.current;
            const dx=previous?current.x-previous.x:0,dy=previous?current.y-previous.y:0,dz=previous?current.z-previous.z:0,length=Math.hypot(dx,dy,dz);
            flightFocus={current,paused:point.paused===true||point.pending===true,ahead:length>.05&&length<30?{x:current.x+dx/length*120,y:current.y+dy/length*120,z:current.z+dz/length*120}:length<.05&&previous?flightFocus.ahead:current};
            // Optional Sprint native detail control is independent of the
            // terrain horizon. Only confirmed high clearance; immediately
            // restore ordinary native detail on descent, pause or exit.
            syncNativeFar(flightSprint&&!flightFocus.paused&&
                point.flightStreaming==='sprint'&&
                Number.isFinite(point.agl)&&point.agl>=(nativeFar?90:100)&&
                Number.isFinite(point.verticalSpeed)&&point.verticalSpeed>=-5);
        }
        function segmentGap(sphere,a,b){
            const c=sphere.center,dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,l=dx*dx+dy*dy+dz*dz,t=l?Math.max(0,Math.min(1,((c.x-a.x)*dx+(c.y-a.y)*dy+(c.z-a.z)*dz)/l)):0;
            return Math.max(0,Math.hypot(c.x-a.x-t*dx,c.y-a.y-t*dy,c.z-a.z-t*dz)-sphere.radius);
        }
        // Native content bounds are tighter than traversal bounds, which may
        // contain kilometres of empty space. Only reject a ray using a
        // validated conservative bound; unknown or degenerate boxes fail open.
        const rayResidentLimit=8192;
        const rayRenderable=tile=>tile?.hasRenderableContent!==false||!!tile?._expiredContent;
        function nativeRayIntersects(tile,a,b,pad=2){
            const volume=tile?.contentBoundingVolume;
            const sphere=volume?.boundingSphere??tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
            if(!c||![c.x,c.y,c.z,sphere.radius].every(Number.isFinite)||sphere.radius<0)return true;
            if(segmentGap(sphere,a,b)>pad)return false;
            const box=volume?.boundingVolume;
            if(!(C.OrientedBoundingBox&&box instanceof C.OrientedBoundingBox))return true;
            const h=box.halfAxes,o=box.center;
            if(!o||![o.x,o.y,o.z,...Array.from({length:9},(_,i)=>h?.[i])].every(Number.isFinite))return true;
            const axes=[[h[0],h[1],h[2]],[h[3],h[4],h[5]],[h[6],h[7],h[8]]];
            const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
            const delta=[b.x-a.x,b.y-a.y,b.z-a.z],start=[a.x-o.x,a.y-o.y,a.z-o.z];
            let lo=0,hi=1;
            // Face normals also handle non-orthogonal transformed half axes.
            // Validate every plane before using any negative result.
            const planes=[];
            for(let i=0;i<3;i++){
                const u=axes[(i+1)%3],v=axes[(i+2)%3],n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
                const len=Math.hypot(...n);if(!Number.isFinite(len)||len<1e-8)return true;
                const normal=n.map(x=>x/len),width=Math.abs(dot(normal,axes[i]));
                if(!Number.isFinite(width)||width<1e-6)return true;
                planes.push({normal,width:width+pad});
            }
            for(const {normal,width} of planes){
                const x=dot(normal,start),d=dot(normal,delta);
                if(Math.abs(d)<1e-9){if(Math.abs(x)>width)return false;continue;}
                const t0=(-width-x)/d,t1=(width-x)/d;
                lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
                if(lo>hi)return false;
            }
            return true;
        }
        function cpuTileProtected(tile){
            const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center,p=viewer.camera.positionWC;
            if(!c||!p||!Number.isFinite(sphere.radius))return false;
            return Math.hypot(c.x-p.x,c.y-p.y,c.z-p.z)<=sphere.radius+80||nativeFocusGap(sphere)<=25||flightFocus&&segmentGap(sphere,flightFocus.current,flightFocus.ahead)<=35;
        }
        // A missing/untrusted sphere or an unknown RF station must keep the
        // existing admission path. Scope is a work-priority decision only.
        let radioFocusCache=null;
        function nativeGeometryInterested(tile){
            if(!flightFocus||!focusAdmissionEnabled())return true;
            const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
            if(!c||![c.x,c.y,c.z,sphere.radius].every(Number.isFinite)||sphere.radius<0)return true;
            if(segmentGap(sphere,flightFocus.current,flightFocus.ahead)<=100||nativeFocusGap(sphere)<=45)return true;
            const radio=radioGeometryFocus();
            if(!radio||radio.required!==false){
                if(!radio?.pilot||![radio.pilot.longitude,radio.pilot.latitude,radio.pilot.height].every(Number.isFinite))return true;
                const station=radio.pilot;
                if(!radioFocusCache||station.longitude!==radioFocusCache.longitude||station.latitude!==radioFocusCache.latitude||station.height!==radioFocusCache.height)
                    radioFocusCache={...station,point:nativePoint(station)};
                const pilot=radioFocusCache.point,d=Math.hypot(pilot.x-flightFocus.ahead.x,pilot.y-flightFocus.ahead.y,pilot.z-flightFocus.ahead.z);
                if(!Number.isFinite(d)||d>50000)return true;
                // Cover both the current and predicted endpoints, including a
                // full first Fresnel zone at the lowest supported 100 MHz.
                // Add endpoint movement (turns), sampling and bounding margin.
                const padding=120+Math.sqrt(3*(d+120)/4);
                if(segmentGap(sphere,pilot,flightFocus.current)<=padding||segmentGap(sphere,pilot,flightFocus.ahead)<=padding)return true;
            }
            return false;
        }
        // Preserve the combined desktop building+structure cache ceiling.
        // A quiet mountain building layer need not reserve its whole possible
        // growth allowance while infrastructure is continuously reloaded.
        function structureSpareMiB(){
            if(!['quality','balanced'].includes(profile))return 0;
            const buildings=layers.buildings.tileset,policy=urbanBuildingPolicy('buildings');
            if(!policy||!buildings?.show||!Number.isFinite(buildings.totalMemoryUsageInBytes))return 0;
            if(buildings.totalMemoryUsageInBytes>buildings.cacheBytes*.7&&!(layers.structures.borrowedMiB>0&&deviceMemoryGiB>=8))return 0;
            // Benchmarks show saturated infrastructure caches even with the
            // old 64 MiB loan. Borrow more of the *unused* existing ceiling;
            // this cannot increase the combined building+structure cap.
            const loanLimit=(Number.isFinite(deviceMemoryGiB)?192:128)-(layers.structures.rapidReserveMiB??0);
            return Math.max(0,Math.min(loanLimit,policy.maximum-Math.ceil(buildings.cacheBytes/1048576)));
        }
        function observeTilesetUpdates(key,tileset){
            for(const [method,prefix] of [['update','update'],['prePassesUpdate','prePasses']]){
                const original=tileset[method];if(typeof original!=='function')continue;
                try{tileset[method]=function(...args){
                    const active=diagnostics;
                    if(!active)return original.apply(this,args);
                    const d=active[key]??(active[key]={peak:0,events:0}),timings=d[prefix+'Timings']??(d[prefix+'Timings']=[]),start=performance.now();
                    try{return original.apply(this,args);}finally{
                        const ms=performance.now()-start;
                        if(Number.isFinite(ms)&&ms>=0){
                            const count=d[prefix+'Count']??0;timings[count%120]=ms;d[prefix+'Count']=count+1;d[prefix+'TotalMs']=(d[prefix+'TotalMs']??0)+ms;
                        }
                    }
                };}catch(_){/* unsupported owner: timings remain unavailable */}
            }
        }
        function updateTiming(d,prefix='update'){
            const values=d[prefix+'Timings']?.slice().sort((a,b)=>a-b)??[];
            return {samples:values.length,calls:d[prefix+'Count']??0,totalMs:d[prefix+'TotalMs']??0,p50Ms:values.length?values[Math.ceil((values.length-1)*.5)]:null,p95Ms:values.length?values[Math.ceil((values.length-1)*.95)]:null};
        }
        function recordTileResidency(layer,tile,loading){
            const r=layer.residency,identity=tile?._contentResource?.url??tile?.content?.url;
            if(typeof identity!=='string'||identity.length>4096){if(loading)r.unidentifiedLoads++;return;}
            const history=layer.reloadHistory,previous=history.get(identity),instant=now();
            if(loading&&previous?.unloadedAt!=null){r.reloads++;if(instant-previous.unloadedAt<=10000)r.rapidReloads++;}
            history.delete(identity);history.set(identity,{unloadedAt:loading?null:instant});
            if(history.size>(mobile?1024:4096)){history.delete(history.keys().next().value);r.historyEvictions++;}
        }
        let flightSprint=false,nativeFar=false;
        const farDefaults={dynamicScreenSpaceError:true,dynamicScreenSpaceErrorDensity:.0002,dynamicScreenSpaceErrorFactor:24,dynamicScreenSpaceErrorHeightFalloff:.25};
        function syncNativeFar(enabled){
            if(nativeFar===enabled)return;
            nativeFar=enabled;
            // Mobile Sprint paces requests without changing the visual LOD policy.
            if(mobile)return;
            for(const key of ['buildings','structures']){
                const t=layers[key].tileset;if(!t||(urls[key]??sources[key])!==sources[key])continue;
                const policy=options(key);
                for(const [name,fallback] of Object.entries(farDefaults)){const value=policy[name]??fallback;if(t[name]!==value)t[name]=value;}
            }
        }
        function nativeDistantEligible(key,tile){
            if(!nativeFar||!flightFocus||flightFocus.paused||
                !['buildings','structures'].includes(key)||(urls[key]??sources[key])!==sources[key])return false;
            const distance=tile?._distanceToCamera;
            if(!Number.isFinite(distance)||distance<=450)return false;
            const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
            return !!c&&[c.x,c.y,c.z,sphere.radius].every(Number.isFinite)&&sphere.radius>=0&&
                segmentGap(sphere,flightFocus.current,flightFocus.ahead)>300&&!nativeGeometryInterested(tile);
        }
        function nativeDistantSseScale(key,tile){
            if(mobile||!nativeDistantEligible(key,tile))return 1;
            return 1+2*Math.min(1,(tile._distanceToCamera-450)/1350);
        }
        function nativeDistantRequestLimit(key,tile){
            // Request pacing is independent of visual LOD changes on mobile.
            if(!nativeDistantEligible(key,tile))return null;
            return key==='buildings'?(mobile?2:4):(mobile?1:2);
        }
        function nativeProcessBudget(key){
            // Pace only official owned native layers during an active flight.
            // Mapping, startup, pause and unknown/custom content use the
            // original Cesium path. The current native priority queue is kept.
            if(!flightFocus||flightFocus.paused||(urls[key]??sources[key])!==sources[key])return null;
            return flightSprint?((mobile?{buildings:3,structures:2.5,vegetation:1.5}:{buildings:2,structures:1.5,vegetation:1})[key]??null):
                ({buildings:4,structures:3,vegetation:2}[key]??null);
        }
        function options(key){
            const base=baseOptions(key);
            if(flightSprint&&(key==='buildings'||key==='structures')){
                base.loadSiblings=false;
                if(!mobile){
                    base.cullRequestsWhileMoving=true;
                    base.cullRequestsWhileMovingMultiplier=24;
                }
            }
            if(!mobile&&nativeFar&&['buildings','structures'].includes(key)&&(urls[key]??sources[key])===sources[key]){
                // Distance-dependent relaxation, not a global base SSE change.
                base.dynamicScreenSpaceError=true;
                base.dynamicScreenSpaceErrorDensity=.0008;
                base.dynamicScreenSpaceErrorFactor=24;
                base.dynamicScreenSpaceErrorHeightFalloff=.5;
            }
            return base;
        }
        function baseOptions(key){
            const mode=navigating?'navigation':profile,b=budgets[mode],trees=key==='vegetation',structures=key==='structures',mb=1024*1024;
            const urban=urbanBuildingPolicy(key);
            if(urban)return {show:false,maximumScreenSpaceError:structures?(adaptiveSse??structureBudgets[profile][0]):budgets[profile][0],
                cacheBytes:Math.min(urban.maximum+(structures?Math.min(layers[key].borrowedMiB??0,structureSpareMiB()):0),Math.max(urban.initial,layers[key].adaptiveCacheMiB??0))*mb,
                maximumCacheOverflowBytes:urban.overflow*mb,shadows:C.ShadowMode.DISABLED,
                preloadWhenHidden:false,preloadFlightDestinations:false,loadSiblings:key==='buildings'&&profile==='quality'&&layers[key].siblingPrefetch!==false,
                cullRequestsWhileMoving:layers[key].movingRequestCull===true,cullRequestsWhileMovingMultiplier:12,foveatedScreenSpaceError:false,dynamicScreenSpaceError:false};
            const [defaultSse,defaultCache,defaultOverflow]=structureBudgets[mode];
            const tuning=benchmarkStructureTuning;
            const stable=stableSceneRendering&&!mobile&&!tuning&&(urls[key]??sources[key])===sources[key],extra=stableBudgets[mode];
            const sse=adaptiveSse??tuning?.sse??defaultSse,cache=tuning?.cacheMiB??defaultCache,overflow=tuning?4:defaultOverflow;
            const cap=key==='buildings'&&stable&&!navigating&&['balanced','quality'].includes(mode)?256:extra[structures?2:trees?1:0],baseline=structures?cache:b[trees?3:2];
            const stableCache=Math.min(cap,Math.max(baseline,Math.ceil(extra[structures?2:trees?1:0]/2),layers[key].adaptiveCacheMiB??0));
            const mobilePolicy=mobileBuildingPolicy(key),mobileCache=mobilePolicy&&benchmarkBuildingCacheMode!=='fixed'?
                Math.min(mobilePolicy.maximum,Math.max(baseline,layers[key].mobileCacheMiB??0)):baseline;
            return {show:false,maximumScreenSpaceError:structures?sse:b[trees?1:0],cacheBytes:(stable?stableCache:mobileCache)*mb,
                maximumCacheOverflowBytes:(stable?extra[3]:structures?overflow:b[4])*mb,shadows:C.ShadowMode.DISABLED,
                ...(structures?{dynamicScreenSpaceError:true,dynamicScreenSpaceErrorFactor:24,
                    foveatedConeSize:.1,foveatedMinimumScreenSpaceErrorRelaxation:0}:{}),
                preloadWhenHidden:false,preloadFlightDestinations:false,loadSiblings:false,
                cullRequestsWhileMoving:!(stable&&key==='buildings'&&!navigating),foveatedScreenSpaceError:!(stable&&key==='buildings'&&!navigating),
                ...(stable&&key==='buildings'?{dynamicScreenSpaceError:false,loadSiblings:!navigating}:{}),
                ...(urls[key]===sources[key]?{}:{showCreditsOnScreen:true})};
        }
        function applyStructureStyle(){
            const layer=layers.structures,tileset=layer.tileset;
            bridgeSupports?.setOpacity?.(structuresOpacity);
            if(!tileset||!C.Cesium3DTileStyle||layer.appliedOpacity===structuresOpacity)return false;
            tileset.style=structuresOpacity>=1 ? undefined :
                new C.Cesium3DTileStyle({color:`color('white', ${structuresOpacity})`});
            layer.appliedOpacity=structuresOpacity;
            return true;
        }
        // Preserve the official swisstopo geometry and any source PBR textures.
        // In quality/balanced modes, subtle procedural detail varies roof and
        // facade reflectance without downloading imagery or inventing windows.
        // Cesium 3D Tiles CustomShader is not available for every tile format;
        // fall back to untouched source materials if unsupported.
        function buildingShaderSource(){
            if(buildingAppearance==='materials'||buildingAppearance==='detail'){
                return enhancedBuildingShaderSource(C,profile,buildingAppearance);
            }
            return {
                varyings:{v_fpv_roof:C.VaryingType.FLOAT},
                uniforms:{u_fpv_detail:{type:C.UniformType.FLOAT,value:profile==='quality'?.85:.50}},
                vertexShaderText:`void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
                    vec3 worldPoint = (czm_model * vec4(vsInput.attributes.positionMC, 1.0)).xyz;
                    vec3 worldNormal = normalize((czm_model * vec4(vsInput.attributes.normalMC, 0.0)).xyz);
                    v_fpv_roof = abs(dot(worldNormal, normalize(worldPoint)));
                }`,
                fragmentShaderText:`
                    float fpvHash(vec2 p) {return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
                    void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
                        #if !defined(HAS_BASE_COLOR_TEXTURE) && !defined(HAS_COLOR_0)
                        vec3 p = fsInput.attributes.positionMC;
                        float grain = fpvHash(floor(p.xy*2.0));
                        float band = smoothstep(0.07,0.12,fract(p.z*0.72));
                        float roof = smoothstep(0.67,0.88,v_fpv_roof);
                        float tiles = step(0.065,fract(p.x*0.85+step(0.5,fract(p.y*.6))*.5));
                        float roofDetail = (0.73+0.18*tiles+0.12*grain);
                        float wallDetail = (0.72+0.20*band+0.12*grain);
                        float modulation = mix(wallDetail,roofDetail,roof);
                        material.diffuse *= mix(vec3(1.0),vec3(modulation),u_fpv_detail);
                        #endif
                    }`
            };
        }
        function applyModelShader(key){
            const layer=layers[key],tileset=layer.tileset;
            if(!tileset)return;
            const enhanced=buildingAppearance==='materials'||buildingAppearance==='detail';
            const detailed=key==='buildings'&&buildingAppearance!=='source'&&(profile==='quality'||profile==='balanced')&&
                C.CustomShader&&C.UniformType?.FLOAT&&C.VaryingType?.FLOAT&&(!enhanced||C.VaryingType?.VEC3);
            const clip=portalCapacity>0&&C.CustomShader&&C.UniformType?.VEC3&&C.UniformType?.VEC4;
            if(!detailed&&!clip){
                if(layer.detailShader){
                    if(tileset.customShader===layer.detailShader)tileset.customShader=undefined;
                    try{layer.detailShader.destroy?.();}catch(_){/* 3D tiles own their source resources */}
                    layer.detailShader=null;layer.shaderMode=null;scene.requestRender?.();
                }
                return;
            }
            // Respect a shader installed by another owner.
            if(tileset.customShader&&tileset.customShader!==layer.detailShader)return;
            const mode=`${detailed?(enhanced?'enhanced':'legacy'):'source'}:${clip?portalCapacity:0}:${Boolean(clip)}`;
            if(layer.detailShader&&layer.shaderMode===mode){
                if(detailed){
                    layer.detailShader.setUniform?.('u_fpv_detail',profile==='quality'?.85:.50);
                    if(enhanced)layer.detailShader.setUniform?.('u_fpv_close',profile==='quality'&&buildingAppearance==='detail'?1:0);
                    scene.requestRender?.();
                }
                if(clip&&layer.portalSignature!==portalSignature){
                    const options=modelPortalShaderOptions(C,portalApertures,null,viewer.camera.viewMatrix,portalCapacity,true);
                    if(options)for(const [name,uniform] of Object.entries(options.uniforms))
                        layer.detailShader.setUniform(name,uniform.value);
                    layer.portalSignature=portalSignature;scene.requestRender?.();
                }
                return;
            }
            try{
                const options=clip?modelPortalShaderOptions(C,portalApertures,detailed?buildingShaderSource():null,
                    viewer.camera.viewMatrix,portalCapacity):buildingShaderSource();
                if(!options)return;
                const old=layer.detailShader,shader=new C.CustomShader(options);
                tileset.customShader=shader;layer.detailShader=shader;
                layer.shaderMode=mode;layer.portalSignature=portalSignature;
                old?.destroy?.();
                scene.requestRender?.();
            }catch(_){/* source materials remain visible */}
        }
        function applyBuildingDetail(){applyModelShader('buildings');}
        function refreshPortalShaders(){
            const reserved=getTunnelApertureCapacity();
            if(getTunnelApertureRevision){
                const revision=getTunnelApertureRevision();
                if(revision===lastPortalRevision&&reserved===lastPortalCapacity)return;
                lastPortalCapacity=reserved;
                lastPortalRevision=revision;
            }else{
                const instant=now();if(instant-lastPortalCheck<400)return;lastPortalCheck=instant;
            }
            const specs=getTunnelApertures();
            const next=Array.isArray(specs)?specs.slice(0,8):[];
            // Keep a stable shader layout through zero, one and several openings.
            // Collision and RF only receive actual active specs.
            portalCapacity=Number.isInteger(reserved)&&reserved>0&&reserved<=8&&reserved>=next.length?reserved:next.length?8:0;
            const signature=portalCapacity+':'+JSON.stringify(next);
            if(signature===portalSignature)return;
            // Aperture shaders change resident visual picking, not the
            // source-identified native bridge profiles. Do not cancel a road
            // discovery scan each time a tunnel enters/leaves the view.
            portalApertures=next;portalWorldFrames=[];
            try{
                const tunnel=typeof module==='object'&&module.exports?module.exports.FPVTunnelFlythrough:globalThis.FPVTunnelFlythrough;
                portalWorldFrames=next.map((spec,i)=>{
                    const prefix='fpvAperture',suffix=i||'',u=tunnel.apertureUniforms(C,spec,i,{uniformPrefix:prefix});
                    return u?{origin:C.Cartesian3.add(u[`${prefix}OriginHigh${suffix}`],u[`${prefix}OriginLow${suffix}`],new C.Cartesian3()),
                        axes:Object.fromEntries(['East','North','Up'].map(field=>[field,u[`${prefix}${field}${suffix}`]]))}:null;
                });
            }catch(_){portalWorldFrames=[];}
            try{portalCollisionBounds=nativePortalCollisionBounds(C,next);}catch(_){portalCollisionBounds=null;}portalSignature=signature;bridgeSupports?.invalidateVisualPicking?.();
            lastPortalView=null;
            applyModelShader('structures');applyBuildingDetail();
        }
        function updatePortalEyeOrigins(){
            const view=viewer.camera.viewMatrix;
            if(!portalApertures.length||!view||!C.Matrix4||
                (lastPortalView&&C.Matrix4.equals(view,lastPortalView)))return;
            // Encoded camera MC is model-local in glTF/3D Tiles. Compute the
            // aperture origins in eye coordinates on the CPU instead, avoiding
            // both that coordinate mismatch and cancellation at Earth radius.
            for(let i=0;i<portalApertures.length;i++){
                const frame=portalWorldFrames[i];if(!frame)continue;
                const values={OriginHigh:C.Matrix4.multiplyByPoint(view,frame.origin,new C.Cartesian3())};
                for(const field of ['East','North','Up'])values[field]=C.Matrix4.multiplyByPointAsVector(view,frame.axes[field],new C.Cartesian3());
                for(const key of ['structures','buildings']){
                    const layer=layers[key];
                    if(layer.detailShader&&layer.tileset?.customShader===layer.detailShader)for(const [field,value] of Object.entries(values)){
                        const name=`fpvAperture${field}${i||''}`;
                        if(layer.detailShader.uniforms[name])layer.detailShader.setUniform(name,value);
                    }
                }
            }
            lastPortalView=C.Matrix4.clone(view,lastPortalView||new C.Matrix4());
        }
        // Cesium setters can invalidate tile traversal even if a value is unchanged.
        // Keep profile refreshes idempotent and preserve the existing source geometry.
        function applyBudget(key){
            const l=layers[key];if(!l.tileset)return false;
            let changed=false;
            for(const [name,value] of Object.entries(options(key))){
                // `show` belongs to visibility(), not the immutable load budget.
                // Reapplying show:false on every preference change caused a hidden
                // then visible transition and extra Cesium tile traversals.
                if(name==='show'||l.tileset[name]===value)continue;
                l.tileset[name]=value;changed=true;
            }
            if(changed&&key==='structures')bridgeSupports?.invalidateLod?.();
            return changed;
        }
        function adaptCache(){
            if((!stableSceneRendering&&!urbanBuildingStreaming)||now()-lastBudgetCheck<1000)return;
            lastBudgetCheck=now();
            if(mobile){adaptMobileBuildingCache(lastBudgetCheck);return;}
            const mode=navigating?'navigation':profile,mb=1024*1024;
            for(const [key,l] of Object.entries(layers)){
                const t=l.tileset;if(!t?.show||(urls[key]??sources[key])!==sources[key])continue;
                const urban=urbanBuildingPolicy(key);
                if(!urban&&(!stableSceneRendering||benchmarkStructureTuning))continue;
                const nominalCap=stableBudgets[mode][key==='structures'?2:key==='vegetation'?1:0];
                const camera=viewer.camera.positionCartographic;
                const point=[camera.longitude,camera.latitude,camera.height,viewer.camera.heading,viewer.camera.pitch,viewer.camera.roll];
                const previous=l.budgetSample,loads=l.residency?.loads??0,unloads=l.residency?.unloads??0;
                const stationary=!!previous&&point.every((v,i)=>Number.isFinite(v)&&Number.isFinite(previous.point[i])&&Math.abs(v-previous.point[i])< (i===2?.5:1e-7));
                const rapid=l.residency?.rapidReloads??0;
                l.budgetSample={point,loads,unloads,rapid,at:lastBudgetCheck};
                const dt=previous?Math.max(1,(lastBudgetCheck-previous.at)/1000):1;
                const churn=stationary&&loads-previous.loads>=2*dt&&unloads-previous.unloads>=2*dt;
                const occupancy=(t.totalMemoryUsageInBytes??0)/Math.max(1,t.cacheBytes);
                if(urban){
                    if(!flightSprint&&key==='buildings'&&profile==='quality'){
                        const quiet=stationary&&occupancy<.8;
                        l.siblingQuietWindows=quiet?(l.siblingQuietWindows??0)+1:0;
                        const next=l.siblingPrefetch!==false?(!previous||quiet):l.siblingQuietWindows>=2;
                        if(l.siblingPrefetch!==next){l.siblingPrefetch=next;if(t.loadSiblings!==next)t.loadSiblings=next;}
                    }
                    const cycling=!!previous&&loads-previous.loads>=2*dt&&unloads-previous.unloads>=2*dt;
                    const ssePressure=Number.isFinite(t.memoryAdjustedScreenSpaceError)&&t.memoryAdjustedScreenSpaceError>t.maximumScreenSpaceError*1.05;
                    l.churnPressure=cycling&&occupancy>=.85?(l.churnPressure??0)+1:0;
                    l.cachePressure=ssePressure||l.churnPressure>0?(l.cachePressure??0)+1:0;
                    l.cacheOccupancy=occupancy;l.loadRate=previous?(loads-previous.loads)/dt:0;l.unloadRate=previous?(unloads-previous.unloads)/dt:0;
                    const translation=previous?Math.hypot((point[0]-previous.point[0])*6371009*Math.cos(point[1]),(point[1]-previous.point[1])*6371009,point[2]-previous.point[2])/dt:0;
                    const eligible=key==='structures'||['performance','compatibility'].includes(profile);
                    const movingChurn=eligible&&Number.isFinite(translation)&&translation>=12&&cycling&&occupancy>=.85;
                    l.movingChurnWindows=movingChurn?(l.movingChurnWindows??0)+1:0;
                    // Churn may subside because culling is working. Do not treat
                    // that as an immediate reason to re-enable speculative requests.
                    // Release promptly when stopped, or after sustained low pressure.
                    const moving=Number.isFinite(translation)&&translation>=6;
                    l.cullQuietWindows=!moving?(l.cullQuietWindows??0)+1:0;
                    l.cullLowPressureWindows=occupancy<.65?(l.cullLowPressureWindows??0)+1:0;
                    const cull=eligible&&(l.movingRequestCull===true?l.cullQuietWindows<3&&l.cullLowPressureWindows<5:l.movingChurnWindows>=2);
                    if(!flightSprint&&l.movingRequestCull!==cull){l.movingRequestCull=cull;if(t.cullRequestsWhileMoving!==cull){t.cullRequestsWhileMoving=cull;l.movingCullChanges=(l.movingCullChanges??0)+1;}}
                    const spare=key==='structures'?structureSpareMiB():0;
                    if(key==='structures'&&profile==='balanced'&&Number.isFinite(deviceMemoryGiB)&&deviceMemoryGiB>=8&&(l.rapidReserveMiB??0)<128){
                        // After the first 64 MiB reserve, require three additional
                        // saturated windows with severe rapid reloads in dense
                        // scenes before spending the final 64 MiB. No new SSE.
                        const second=l.rapidReserveMiB===64;
                        // At the building cap there is no unallocated growth
                        // allowance left to borrow. Bern repeatedly cycled
                        // structures with buildings at 87–88% of that cap.
                        const building=layers.buildings.tileset,policy=urbanBuildingPolicy('buildings');
                        const capped=policy&&building?.cacheBytes>=policy.maximum*mb;
                        const saturated=cycling&&occupancy>=.95&&rapid-previous.rapid>=(second?8:2)*dt&&
                            spare===0&&t.cacheBytes>=urban.maximum*mb&&layers.buildings.tileset?.show&&
                            Number.isFinite(building.totalMemoryUsageInBytes)&&
                            building.totalMemoryUsageInBytes>=(capped&&!second ? .8 : .9)*building.cacheBytes;
                        l.rapidWindows=saturated?(l.rapidWindows??0)+1:0;
                        if(l.rapidWindows>=3){
                            l.rapidWindows=0;l.rapidReserveMiB=second?128:64;l.adaptiveCacheMiB=urban.maximum+64;l.borrowedMiB=0;
                            t.cacheBytes=l.adaptiveCacheMiB*mb;l.cacheGrowths=(l.cacheGrowths??0)+1;
                            l.cachePressure=0;scene.requestRender();continue;
                        }
                    }
                    // The smaller desktop profiles had sustained rapid
                    // reloading even at their hard ceiling. Allow a single
                    // bounded reserve only after three saturated windows.
                    const smallReserve=profile==='performance'?32:profile==='compatibility'?16:0;
                    if(key==='structures'&&deviceMemoryGiB>=8&&smallReserve&&!(l.rapidReserveMiB>0)){
                        const severe=cycling&&occupancy>=.95&&t.cacheBytes>=urban.maximum*mb&&rapid-previous.rapid>=2*dt;
                        l.rapidWindows=severe?(l.rapidWindows??0)+1:0;
                        if(l.rapidWindows>=3){
                            l.rapidReserveMiB=smallReserve;l.rapidWindows=0;l.adaptiveCacheMiB=urban.maximum+smallReserve;
                            t.cacheBytes=l.adaptiveCacheMiB*mb;l.cacheGrowths=(l.cacheGrowths??0)+1;l.cachePressure=0;scene.requestRender();continue;
                        }
                    }
                    if(key==='structures'){
                        const borrowed=Math.max(0,t.cacheBytes/mb-urban.maximum);
                        // Release capacity before further borrowing, including
                        // when building growth consumed the shared headroom.
                        if(borrowed>spare){l.borrowedMiB=spare;l.adaptiveCacheMiB=urban.maximum+spare;t.cacheBytes=l.adaptiveCacheMiB*mb;l.cacheReclaims=(l.cacheReclaims??0)+1;scene.requestRender();}
                    }
                    const cap=urban.maximum+spare;
                    if(l.cachePressure>=3&&t.cacheBytes/mb<cap){
                        l.adaptiveCacheMiB=Math.min(cap,Math.ceil(t.cacheBytes/mb*1.5));l.cachePressure=0;l.cacheGrowths=(l.cacheGrowths??0)+1;
                        if(key==='structures')l.borrowedMiB=Math.max(0,l.adaptiveCacheMiB-urban.maximum);
                        t.cacheBytes=l.adaptiveCacheMiB*mb;scene.requestRender();
                    }
                    continue;
                }
                const headroom=Number.isFinite(deviceMemoryGiB)&&deviceMemoryGiB>=8;
                const urbanPressure=key==='buildings'&&!navigating&&['balanced','quality'].includes(mode)&&headroom&&churn&&occupancy>=.9;
                l.churnPressure=urbanPressure?(l.churnPressure??0)+1:0;
                const cap=l.churnPressure>=3?256:Math.max(nominalCap,l.adaptiveCacheMiB??0);
                const pressure=Number.isFinite(t.memoryAdjustedScreenSpaceError)&&t.memoryAdjustedScreenSpaceError>t.maximumScreenSpaceError*1.15;
                l.cachePressure=pressure||urbanPressure?(l.cachePressure??0)+1:0;
                if(l.cachePressure>=3&&t.cacheBytes/mb<cap){
                    l.adaptiveCacheMiB=Math.min(cap,Math.ceil(t.cacheBytes/mb*1.5));l.cachePressure=0;
                    // Growing only the cache does not change source identity or abort native bridge discovery.
                    t.cacheBytes=l.adaptiveCacheMiB*mb;if(key==='structures')bridgeSupports?.invalidateVisualPicking?.();scene.requestRender();
                }
            }
        }
        function visibility(key){
            const l=layers[key];if(!l.tileset)return false;
            const height=viewer.camera.positionCartographic.height;
            const show=l.requested&&height<(key==='vegetation'?12000:25000);
            if(key==='structures')bridgeSupports?.setEnabled?.(show);
            if(l.tileset.show===show)return false;
            l.tileset.show=show;
            return true;
        }
        function release(l){
            if(l===layers.structures){bridgeSupports?.setEnabled?.(false);bridgeSupports?.invalidateSource?.();}
            clearTimer(l.timer);l.timer=null;
            l.revision++;l.pending=null;l.budgetSample=null;if(mobile){resetMobileBuildingCache(l);l.cacheGrowths=0;l.cacheOccupancy=null;}l.churnPressure=0;l.cachePressure=0;l.rapidWindows=0;l.rapidReserveMiB=0;l.movingRequestCull=false;l.movingChurnWindows=0;l.cullQuietWindows=0;l.cullLowPressureWindows=0;for(const remove of l.removers)remove();l.removers=[];
            l.releaseVegetationModels?.();l.releaseVegetationModels=null;l.usesForestComposition=false;
            if(l.tileset){
                if(l.detailShader&&l.tileset.customShader===l.detailShader)l.tileset.customShader=undefined;
                if(l.detailShader){try{l.detailShader.destroy?.();}catch(_){}}
                l.detailShader=null;l.shaderMode=null;scene.primitives.remove(l.tileset);l.tileset=null;
            }
            l.appliedOpacity=null;l.rayResident=null;l.rayScopeOverflow=false;
        }
        function load(key){
            const l=layers[key];if(disposed||l.pending||l.tileset||!l.requested)return;
            if(cachedOnly||!isOnline()){l.phase='offline';publish(key);return;}
            const revision=++l.revision;l.phase='loading';l.failed=false;publish(key);
            const current=()=>!disposed&&revision===l.revision;
            let timedOut=false;
            const timer=l.timer=setTimer(()=>{
                if(!current())return;timedOut=true;l.revision++;l.pending=null;l.phase='failed';publish(key);
            },timeoutMs);
            const url=urls[key]??sources[key];
            const replaceTrees=key==='vegetation'&&url===sources.vegetation&&VegetationModels&&
                C.Cesium3DTileContentFactory?.i3dm&&globalThis.location?.href;
            let experiment=null;
            l.pending=Promise.resolve().then(async()=>{
                const experimental=key==='buildings'&&buildingDatumExperiment||key==='vegetation'&&vegetationDatumExperiment||key==='structures'&&structuresDatumExperiment;
                if(experimental&&url===sources[key]&&loadBuildingHeightGrid){
                    if(!tileLoader.status?.().supported)throw Error('Unsupported scene loader for vertical datum experiment');
                    const grid=await loadBuildingHeightGrid();
                    const create=({vegetation:Vertical.createVegetationExperiment,buildings:Vertical.createBuildingExperiment,structures:Vertical.createStructuresExperiment})[key];
                    experiment=create(C,grid,{nationwide:nationwideDatumExperiment,
                        desktopMeshReserve:key==='structures'&&!mobile&&Number.isFinite(deviceMemoryGiB)&&deviceMemoryGiB>=8,
                        meshCorrection:key==='structures'&&tileLoader.status?.().meshCorrectionSupported===true,buildingCpu:key==='buildings'&&tileLoader.status?.().meshCorrectionSupported===true});
                }
                const resource=replaceTrees?VegetationModels.sourceResource(C,url,experiment?json=>experiment.rewrite(json,C.Matrix4.IDENTITY,url):undefined):
                    experiment?experiment.rootResource(url):url;
                return Promise.all([
                tileLoader.load(resource,options(key),null,experiment?.rewrite,{maxHeaderNodes:stableSceneRendering&&!mobile&&key==='buildings'&&url===sources[key]?(wideSceneHeaders?16384:512):64,prepareMesh:experiment?.prepareMesh,prepareHeaderCpu:experiment?.prepareHeaderCpu,finishMesh:experiment?.finishMesh,processBudget:()=>nativeProcessBudget(key),visualSseScale:['buildings','structures'].includes(key)&&url===sources[key]?tile=>nativeDistantSseScale(key,tile):null,distantRequestLimit:['buildings','structures'].includes(key)&&url===sources[key]?tile=>nativeDistantRequestLimit(key,tile):null,cpuPilot:experiment&&nationwideDatumExperiment&&(key==='structures'||key==='buildings')?globalThis.FPVStructureCpuRegistry?.create({mobile,building:key==='buildings',reuseWorker:true,prioritized:true,maxPending:key==='buildings'?(mobile?4:8):(mobile?2:4),budgetBytes:cpuBudget().initial,maximumBudgetBytes:cpuBudget().maximum,deferredBudgetBytes:cpuBudget().deferredInitial,maximumDeferredBudgetBytes:cpuBudget().deferredMaximum,reloadCacheBytes:cpuBudget(key).reloadCacheBytes,headerGeometryLimit:cpuBudget(key).headerGeometryLimit,protectedTile:cpuTileProtected,interestedTile:nativeGeometryInterested,priority:tile=>{
                    const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,p=viewer.camera.positionWC,c=sphere?.center,d=viewer.camera.directionWC;
                    if(!p||!c||!Number.isFinite(sphere.radius))return Infinity;
                    const distance=Math.max(0,Math.hypot(p.x-c.x,p.y-c.y,p.z-c.z)-sphere.radius);
                    // Near-contact tiles remain first; look-ahead is a bounded
                    // tie-breaker, not a claim about actual aircraft velocity.
                    const ahead=d?Math.max(0,(c.x-p.x)*d.x+(c.y-p.y)*d.y+(c.z-p.z)*d.z):0;
                    const focusGap=Math.min(nativeFocusGap(sphere),flightFocus?segmentGap(sphere,flightFocus.current,flightFocus.ahead):Infinity);if(focusGap<=25)return Math.min(distance,focusGap+5);
                    if(flightFocus&&focusAdmissionEnabled()&&!nativeGeometryInterested(tile))return distance+10000;
                    return distance-Math.min(60,ahead*.15,distance*.25);
                }})??null:null}),
                replaceTrees&&forestComposition?.load(),
            ]);}).then(([tileset,forestAvailable])=>{
                if(!current()||timedOut){if(!tileset.isDestroyed())tileset.destroy();return;}
                if(replaceTrees){
                    l.releaseVegetationModels=VegetationModels.attach(C,tileset,{sample:forestComposition?.sample});
                    l.usesForestComposition=!!(l.releaseVegetationModels&&forestAvailable);
                    credits();
                }
                tileset.fpvVerticalReference=Vertical?.describe(url===sources[key]?({buildings:"swissBuildings",vegetation:"swissVegetation",structures:"swissStructures"})[key]:"custom");
                if(experiment){tileset.fpvVerticalExperiment=experiment.stats;tileset.fpvVerticalCoverageAt=experiment.coverageAt;tileset.fpvVerticalMeshScope=experiment.meshScope;tileset.fpvStructureMeshInventory=experiment.meshInventory;}
                l.residency={loads:0,unloads:0,renderableLoads:0,renderableUnloads:0,hierarchyLoads:0,hierarchyUnloads:0,unknownLoads:0,unknownUnloads:0,visibleEvents:0,reloads:0,rapidReloads:0,unidentifiedLoads:0,historyEvictions:0};l.reloadHistory=new Map();l.rayResident=tileset.tileLoad?.addEventListener&&tileset.tileUnload?.addEventListener?new Set():null;l.rayScopeOverflow=false;l.rayScopeChecks=0;l.rayScopeUnknown=0;l.rayScopeOverlaps=0;l.rayScopeClear=0;l.tileFailureCount=0;l.cacheGrowths=0;l.cacheReclaims=0;l.borrowedMiB=0;l.budgetSample=null;
                for(const [event,counter] of [['tileLoad','loads'],['tileUnload','unloads'],['tileVisible','visibleEvents']]){
                    // Avoid per-tile visible callbacks in the render hot path.
                    if(counter!=='visibleEvents'&&tileset[event]?.addEventListener)l.removers.push(tileset[event].addEventListener(tile=>{if(current()){l.residency[counter]++;const loading=event==='tileLoad',suffix=loading?'Loads':'Unloads';
                        const classification=tile?.hasRenderableContent===false&&!tile?._expiredContent?'hierarchy':tile?.hasRenderableContent===true?'renderable':'unknown';
                        l.residency[classification+suffix]++;
                        if(loading&&rayRenderable(tile)){l.rayResident?.add(tile);if(l.rayResident?.size>rayResidentLimit){l.rayResident=null;l.rayScopeOverflow=true;}}
                        else if(!loading)l.rayResident?.delete(tile);if(['buildings','structures'].includes(key)&&(urbanBuildingStreaming&&!mobile||mobile&&url===sources[key]))recordTileResidency(l,tile,event==='tileLoad');experiment?.meshResidency?.(tile,event==='tileLoad');}}));
                }
                l.tileset=tileset;observeTilesetUpdates(key,tileset);applyBudget(key);scene.primitives.add(tileset);if(key==='structures')applyStructureStyle();if(key==='buildings')applyBuildingDetail();visibility(key);
                if(key==='structures')applyModelShader(key);
                l.phase=isOnline()?(experiment?.stats.quarantined?'partial':'ready'):'offline';publish(key);
                l.removers.push(tileset.tileFailed.addEventListener(event=>{if(!current())return;experiment?.meshContentFailed?.(event);l.tileFailureCount++;l.failed=true;l.phase=isOnline()?'partial':'offline';publish(key);}));
                l.removers.push(tileset.loadProgress.addEventListener((pending,processing)=>{
                    if(!current()||l.failed)return;
                    if(diagnostics){const d=diagnostics[key]??={peak:0,events:0};d.pending=pending;d.processing=processing;d.peak=Math.max(d.peak,pending+processing);d.events++;const t=performance.now();if(pending+processing>0)d.since??=t;else if(d.since!=null){d.lastBusyMs=t-d.since;delete d.since;}}
                    l.phase=isOnline()?(pending+processing>0?'loading':experiment?.stats.quarantined?'partial':'ready'):'offline';publish(key);
                    if(key==='structures'&&pending+processing===0)bridgeSupports?.refresh?.();
                }));
                if(key==='structures')bridgeSupports?.refresh?.();
                scene.requestRender();
            }).catch(()=>{if(current()){l.phase='failed';publish(key);}}).finally(()=>{
                clearTimer(timer);if(current())l.pending=null;
            });
        }
        function applyTime(){
            const selected=overrides.get('flight')??overrides.get('route');
            const enabled=!!selected||lighting,utc=selected?.timeUtc??null;
            const identity=enabled?(utc??'now'):'daylight';if(identity===appliedTime)return;appliedTime=identity;
            scene.globe.enableLighting=enabled;
            // Cesium's planet-scale defaults otherwise illuminate close terrain
            // fully, even on the night side. Keep physical lighting near ground.
            scene.globe.lightingFadeOutDistance=enabled?0:original.lightingOut;
            scene.globe.lightingFadeInDistance=enabled?1:original.lightingIn;
            scene.globe.nightFadeOutDistance=enabled?0:original.nightOut;
            scene.globe.nightFadeInDistance=enabled?1:original.nightIn;
            scene.globe.vertexShadowDarkness=enabled ? .06 : original.ambient;
            scene.globe.dynamicAtmosphereLightingFromSun=enabled||original.atmosphere;
            scene.light=enabled?new C.SunLight():original.light;
            if(enabled){
                if(utc){clock.shouldAnimate=false;clock.currentTime=C.JulianDate.fromIso8601(utc);}
                else clock.clockStep=C.ClockStep.SYSTEM_CLOCK;
            }else{
                clock.currentTime=C.JulianDate.clone(original.time);clock.clockStep=original.step;clock.shouldAnimate=original.animate;
                scene.globe.enableLighting=original.lighting;
            }
            scene.skyAtmosphere?.setDynamicLighting?.(enabled,enabled);
            scene.requestRender();
        }
        function applyLayers(retry){
            let changed=false;
            for(const key of Object.keys(layers)){
                const l=layers[key];
                const requested=benchmarkLayers?.[key]??(navigating?(navigationLayers[key]??mapLayers[key]):mapLayers[key]);
                if(l.requested!==requested){l.requested=requested;changed=true;}
                if(retry===key || (key==='structures'&&!l.requested&&benchmarkLayers===null&&(l.tileset||l.pending))){
                    release(l);l.pending=null;changed=true;if(!l.requested)l.phase='hidden';
                }
                if(applyBudget(key))changed=true;
                if(l.requested&&!l.tileset&&!l.pending&&(l.phase!=='failed'||retry===key))load(key);
                if(visibility(key))changed=true;publish(key);
            }
            credits();if(changed)scene.requestRender();
        }
        const removeUpdate=scene.preUpdate.addEventListener(()=>{
            // Only crossing a camera-height threshold changes model visibility.
            // Do not repeatedly write `show` or request another frame.
            for(const key of Object.keys(layers)){visibility(key);tileLoader.pumpNativeCpu?.(layers[key].tileset);}
            // Select the terrain openings before publishing the matching
            // model masks and CPU/RF exclusions for this same scene update.
            beforePortalUpdate?.();
            adaptCache();refreshPortalShaders();
            updatePortalEyeOrigins();
        });
        const unavailable=reason=>({state:'unavailable',reason,hit:null,nodes:0,triangles:0,durationMs:0,completeCoverage:false});
        function nativeGeometryLayer(key,includeResidentLeaves=false){
            const l=layers[key],t=l.tileset;
            if(disposed||!nationwideDatumExperiment||t?.show!==true||!t.fpvVerticalExperiment||!tileLoader.nativeCpuForTile)return null;
            if(t.style||t.customShader&&t.customShader!==l.detailShader||l.detailShader&&l.shaderMode?.endsWith(':true')&&l.portalSignature!==portalSignature||t.clippingPolygons?.length&&t.clippingPolygons.enabled!==false||t.clippingPlanes?.length&&t.clippingPlanes.enabled!==false)return null;
            // Selected geometry only for benchmark/RF: never mix parent and
            // child LODs from a different render selection.
            const selected=new Set(t._selectedTiles??[]),tiles=[...selected].filter(tile=>tile.contentReady===true);
            if(includeResidentLeaves)for(const tile of tileLoader.nativeCpuResidentTiles?.(t)??[]){if(selected.has(tile)||tile.contentReady!==true||!Array.isArray(tile.children)||tile.children.length)continue;let parent=tile.parent,covered=false;while(parent){if(selected.has(parent)&&parent.contentReady){covered=true;break;}parent=parent.parent;}if(!covered)tiles.push(tile);}
            return {tiles,get:tile=>tileLoader.nativeCpuForTile(t,tile)};
        }
        const nativePoint=p=>C.Cartesian3.fromDegrees(p.longitude,p.latitude,p.height);
        let nativeBenchmarkFocus=null;
        function setNativeBenchmarkFocus(plan){
            nativeBenchmarkFocus=plan?.target&&plan?.standOff?[...(plan.corridor??[]),plan.standOff,plan.target].map(nativePoint):null;
        }
        function nativeFocusGap(sphere){
            const c=sphere.center;let best=Infinity;
            for(let i=1;i<(nativeBenchmarkFocus?.length??0);i++){
                const a=nativeBenchmarkFocus[i-1],b=nativeBenchmarkFocus[i],dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,l=dx*dx+dy*dy+dz*dz,t=l?Math.max(0,Math.min(1,((c.x-a.x)*dx+(c.y-a.y)*dy+(c.z-a.z)*dz)/l)):0;
                best=Math.min(best,Math.max(0,Math.hypot(c.x-a.x-t*dx,c.y-a.y-t*dy,c.z-a.z-t*dz)-sphere.radius));
            }return best;
        }
        function benchmarkNativeTargets(point,{kind=null,orientation="wall"}={}){
            const registry=globalThis.FPVStructureCpuRegistry,origin=nativePoint(point),targets=[];
            for(const key of ['buildings','structures']){if(kind&&kind!==(key==='buildings'?'building':'structure'))continue;const l=nativeGeometryLayer(key,true);if(!l||!registry?.targetCandidates)continue;
                for(const target of registry.targetCandidates(l.tiles,l.get,origin,{orientation,...(key==='structures'?{maxTiles:48,maxTrianglesPerTile:3072,maxFacesPerTile:24,maxDistance:800,diversify:true}: {})})){
                    const geo=C.Cartographic.fromCartesian(new C.Cartesian3(target.world.x,target.world.y,target.world.z));if(!geo)continue;
                    if(portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,target.world,target.world,.25))continue;
                    targets.push({...target,kind:key==='buildings'?'building':'structure',latitude:C.Math.toDegrees(geo.latitude),longitude:C.Math.toDegrees(geo.longitude),height:geo.height});
                }
            }
            return targets.sort((a,b)=>a.rank-b.rank||a.score-b.score||a.key.localeCompare(b.key)||a.triangle-b.triangle).slice(0,48);
        }
        function benchmarkNativeFirstSurface(from,to,target){
            const registry=globalThis.FPVStructureCpuRegistry,p=nativePoint(from),q=nativePoint(to);
            if(!registry?.firstSurface||portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,p,q,.25))return {state:'unavailable',contact:null};
            let best=null,partial=false;
            for(const key of ['buildings','structures']){
                if(layers[key].tileset?.show!==true)continue;
                const l=nativeGeometryLayer(key,true);if(!l){partial=true;continue;}
                const report=registry.firstSurface(l.tiles,l.get,p,q);
                if(report.state==='budget')return {state:'budget',contact:null};
                if(report.missing||report.unknownBounds)partial=true;
                if(report.contact&&(!best||report.fraction<best.fraction))best={...report.contact,kind:key==='buildings'?'building':'structure',fraction:report.fraction};
            }
            if(!best)return {state:partial?'partial':'unavailable',contact:null};
            const geo=C.Cartographic.fromCartesian(new C.Cartesian3(best.world.x,best.world.y,best.world.z));
            if(!geo)return {state:'unavailable',contact:null};
            return {state:partial?'partial':'sampled',contact:{...best,latitude:C.Math.toDegrees(geo.latitude),longitude:C.Math.toDegrees(geo.longitude),height:geo.height},completeCoverage:false};
        }
        // Planning may spend more work than a 120 Hz physics step. Reuse the
        // same resident/selected LOD contract but never interpret a missing
        // mesh or a traversal deadline as a verified empty corridor.
        // One synchronous straight corridor shares its LOD snapshot and a
        // conservative broad phase across all ten-metre subsegments. The scope
        // is newly allocated by the planner on every call, never across frames.
        const corridorScopes=new WeakMap();
        function corridorLayer(key,scope){
            if(!scope)return nativeGeometryLayer(key,true);
            let snapshot=corridorScopes.get(scope);
            if(!snapshot){snapshot={};corridorScopes.set(scope,snapshot);}
            if(Object.hasOwn(snapshot,key))return snapshot[key];
            const l=nativeGeometryLayer(key,true);
            if(!l)return snapshot[key]=null;
            const a=nativePoint(scope.from),b=nativePoint(scope.to);
            // The planner interpolates a geographic arc, not a pure ECEF
            // line. Include its conservative sagitta in the broad phase.
            const length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z),padding=1.5+length*length/(8*6000000);
            if(!Number.isFinite(padding))return snapshot[key]=l;
            return snapshot[key]={get:l.get,tiles:l.tiles.filter(tile=>{
                const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere,c=sphere?.center;
                return !c||![c.x,c.y,c.z,sphere.radius].every(Number.isFinite)||sphere.radius<0||segmentGap(sphere,a,b)<=padding;
            })};
        }
        function benchmarkNativeCorridorReport(from,to,scope=null){
            const registry=globalThis.FPVStructureCpuRegistry,p=nativePoint(from),q=nativePoint(to);
            let blocked=false,partial=false,budget=false,missing=0,tested=0;
            if(!registry?.firstSurface||portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,p,q,.75))return {blocked:false,partial:true,budget:false,missing:0,tested:0};
            for(const key of ['buildings','structures']){
                if(layers[key].tileset?.show!==true)continue;
                const l=corridorLayer(key,scope);if(!l){partial=true;continue;}
                const report=registry.firstSurface(l.tiles,l.get,p,q,{radius:.75,budgetMs:8,maxNodes:8192,maxTriangles:4096});
                blocked||=report.hit===true;budget||=report.state==='budget';
                missing+=report.missing??0;tested+=report.tested??0;
                partial||=report.state!=='sampled'||!!report.missing||!!report.unknownBounds;
                if(blocked)break;
            }
            return {blocked,partial,budget,missing,tested};
        }
        function benchmarkNativeContact(from,to,target,actual=null){
            const l=nativeGeometryLayer(target?.kind==='building'?'buildings':'structures',true),p=nativePoint(from),q=nativePoint(to);
            if(!l||portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,p,q,.25))return {verified:false};
            const registry=globalThis.FPVStructureCpuRegistry;
            const verified=registry?.targetContact(l.tiles,l.get,p,q,target)===true;
            const adjacentSurface=!!(verified&&actual?.key===target.key&&actual?.kind===target.kind&&registry?.adjacentSurfaceSignatures(target.signature,actual.signature)&&registry.targetContact(l.tiles,l.get,p,q,actual));
            return {verified,adjacentSurface,kind:target.kind,key:target.key,triangle:target.triangle};
        }
        function nativeRfShadow(from,to){
            const p=nativePoint(from),q=nativePoint(to),reports={};
            for(const key of ['buildings','structures']){const l=nativeGeometryLayer(key);
                reports[key]=!l||portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,p,q,0)?{complete:false,state:'unavailable',crossing:false}:globalThis.FPVStructureCpuRegistry?.rfShadow(l.tiles,l.get,p,q,{budgetMs:.5})??{complete:false,state:'unavailable',crossing:false};
            }return {complete:false,crossing:Object.values(reports).some(r=>r.crossing),...reports};
        }
        function nativeLayerCollisionSweep(key,from,to,radius,preferredTile=null){
            const layer=layers[key],t=layer.tileset,registry=globalThis.FPVStructureCpuRegistry;
            if(disposed||!nationwideDatumExperiment||t?.show!==true||!t.fpvVerticalExperiment||!registry?.shadowSweep||!tileLoader.nativeCpuForTile)return unavailable('layer');
            if(t.style||t.customShader&&t.customShader!==layer.detailShader||layer.detailShader&&layer.shaderMode?.endsWith(':true')&&layer.portalSignature!==portalSignature||t.clippingPolygons?.length&&t.clippingPolygons.enabled!==false||t.clippingPlanes?.length&&t.clippingPlanes.enabled!==false)return unavailable('visual');
            const p=C.Cartesian3.fromDegrees(from.longitude,from.latitude,from.height),q=C.Cartesian3.fromDegrees(to.longitude,to.latitude,to.height);
            if(portalApertures.length&&nativePortalSweepOverlaps(portalCollisionBounds,p,q,radius))return unavailable('portal');
            let shortlist=buildingCandidates[key];
            if(!shortlist||shortlist.owner!==t||!buildingCollisionFrame||C.Cartesian3.distance(p,shortlist.center)>10){
                const selected=new Set(t._selectedTiles??[]),scores=new Map(),distance=tile=>{
                    if(scores.has(tile))return scores.get(tile);
                    const sphere=tile?.boundingSphere??tile?.boundingVolume?.boundingSphere;
                    const score=sphere?.center&&Number.isFinite(sphere.radius)?Math.max(0,C.Cartesian3.distance(p,sphere.center)-sphere.radius):0;scores.set(tile,score);return score;
                };
                const near=tile=>distance(tile)<=30;
                const tiles=[...selected].filter(near);
                for(const tile of (tileLoader.nativeCpuNearTiles?.(t,p,30)??tileLoader.nativeCpuResidentTiles?.(t)??[])){
                    if(selected.has(tile)||!Array.isArray(tile.children)||tile.children.length||!near(tile))continue;
                    // Do not mix a resident off-camera leaf with its displayed parent.
                    let ancestor=tile.parent,covered=false;
                    while(ancestor){if(selected.has(ancestor)&&ancestor.contentReady){covered=true;break;}ancestor=ancestor.parent;}
                    if(!covered)tiles.push(tile);
                }
                tiles.sort((a,b)=>distance(a)-distance(b));
                shortlist=buildingCandidates[key]={owner:t,center:p,tiles};
            }
            const result=registry.shadowSweep(shortlist.tiles,tile=>tileLoader.nativeCpuForTile(t,tile),p,q,radius,
                {budgetMs:1,maxNodes:1024,maxTriangles:256,maxTiles:512,allowInitialEscape:true,positiveOnly:true,preferredTile});
            if(result.state==='unavailable')result.reason=result.candidates?'mesh':'noCandidate';
            return result;
        }

        return {
            hasPendingVisualTiles(){return Object.values(layers).some(l=>l.requested&&(l.pending||l.tileset?.show===true&&l.tileset.tilesLoaded===false));},
            baselineStructuresSse(){return benchmarkStructureTuning?.sse??structureBudgets[urbanBuildingPolicy('structures')?profile:navigating?'navigation':profile][0];},
            setAdaptiveSse(value){
                if(value!==null&&(!Number.isFinite(value)||value<1||value>128))throw Error('Invalid adaptive SSE');
                if(disposed||adaptiveSse===value)return;adaptiveSse=value;const t=layers.structures.tileset;
                const next=options('structures').maximumScreenSpaceError;
                if(t&&t.maximumScreenSpaceError!==next){t.maximumScreenSpaceError=next;bridgeSupports?.invalidateVisualPicking?.();scene.requestRender();}
            },
            hasVisibleModels(){return Object.values(layers).some(l=>l.tileset?.show===true);},
            // Selected tile/content identity, not merely ready-tile count. Fail
            // closed when Cesium cannot expose a complete bounded selection.
            collisionResidencySignature(point){
                const values=[];let relevant=0;
                for(const [key,l] of Object.entries(layers)){
                    if(l.tileset?.show!==true)continue;
                    const t=l.tileset;
                    // A quarantined infrastructure tile is not proof of free space.
                    if(key==='structures'){
                        const coverage=t.fpvVerticalCoverageAt?.(point);
                        if(coverage==='quarantined'||coverage==='not-resident'||coverage==='unknown'||t.fpvVerticalExperiment?.unsupported>0)return null;
                    }
                    const scope=collisionTileScope(C,t._selectedTiles,point,collisionId);
                    if(!scope)return null;
                    relevant+=scope.ids.length;
                    values.push(`${key}:${collisionId(t)}:${l.revision}:${scope.scoped?'local':'full'}:${scope.ids.join(',')}`);
                }
                return relevant?values.join('|'):null;
            },
            // Directional positive contacts are tied to the actual native
            // feature/content, not to an unrelated vegetation or terrain tile.
            hasNativeCollisionModels(){return ['buildings','structures'].some(k=>layers[k].tileset?.show===true);},
            nativeGeometryInterested,nativeDistantSseScale,nativeDistantRequestLimit,
            nativeCollisionRayMayHit(p,q){
                if(![p?.x,p?.y,p?.z,q?.x,q?.y,q?.z].every(Number.isFinite))return true;
                const seen=new Set();
                for(const key of ['buildings','structures']){
                    const l=layers[key],t=l.tileset;if(t?.show!==true)continue;
                    l.rayScopeChecks++;
                    if((urls[key]??sources[key])!==sources[key]||!l.rayResident||!Array.isArray(t._selectedTiles)||!l.rayResident.size){l.rayScopeUnknown++;return true;}
                    // Include all actual renderable resident leaves, even
                    // outside the camera, plus any selected content. External
                    // JSON/implicit hierarchy nodes without renderable or
                    // expired content cannot themselves produce a ray hit.
                    for(const tiles of [l.rayResident,t._selectedTiles])for(const tile of tiles){
                        if(!rayRenderable(tile)||seen.has(tile))continue;
                        seen.add(tile);if(seen.size>2*rayResidentLimit){l.rayScopeUnknown++;return true;}
                        try{if(nativeRayIntersects(tile,p,q)){l.rayScopeOverlaps++;return true;}}catch(_){l.rayScopeUnknown++;return true;}
                    }
                    l.rayScopeClear++;
                }
                // This only gates an optional positive native ray, never
                // declares an unloaded region collision-free.
                return seen.size===0;
            },
            // Optional depth broad phase. Every visible official native layer
            // participates, including vegetation. A negative result certifies
            // only the current resident/selected render envelope; it is not
            // clearance evidence for unloaded tiles or RF.
            nativeDepthScope(p){
                if(![p?.x,p?.y,p?.z].every(Number.isFinite))return 'unknown';
                let visited=0,visible=0;
                const deadline=performance.now()+(mobile?2.5:4);
                for(const key of ['buildings','structures','vegetation']){
                    const l=layers[key],t=l.tileset;if(t?.show!==true)continue;
                    visible++;
                    if((urls[key]??sources[key])!==sources[key]||!l.rayResident?.size||
                        !Array.isArray(t._selectedTiles)||l.rayScopeOverflow)return 'unknown';
                    const seen=new Set(),pad=key==='vegetation'?60:40;
                    for(const tiles of [l.rayResident,t._selectedTiles])for(const tile of tiles){
                        if(!rayRenderable(tile)||seen.has(tile))continue;
                        seen.add(tile);
                        if(++visited>rayResidentLimit||(visited%128===0&&performance.now()>deadline))return 'unknown';
                        const sphere=tile?.contentBoundingVolume?.boundingSphere??tile?.boundingSphere??tile?.boundingVolume?.boundingSphere;
                        if(!sphere?.center||![sphere.center.x,sphere.center.y,sphere.center.z,sphere.radius].every(Number.isFinite)||sphere.radius<0)return 'unknown';
                        try{
                            if(nativeRayIntersects(tile,p,p,pad))return 'overlap';
                        }catch(_){return 'unknown';}
                    }
                    if(!seen.size)return 'unknown';
                }
                return visible&&visited?'clear':'unknown';
            },
            nativeCollisionRayExclusions(){
                const allowed=new Set(['buildings','structures'].map(k=>layers[k].tileset).filter(t=>t?.show===true));
                const collection=scene.primitives,excluded=[];
                for(let i=0;i<(collection?.length??0);i++){const p=collection.get(i);if(!allowed.has(p))excluded.push(p);}
                return excluded;
            },
            nativeCollisionRaySource(feature,requireSelected=false){
                const content=feature?.content,tile=content?.tile,t=feature?.tileset??content?.tileset;
                if(disposed||feature?.show===false||!tile||!t||t.show!==true||tile.contentReady!==true||tile.content!==content||
                    !['buildings','structures'].some(k=>layers[k].tileset===t))return false;
                if(requireSelected&&(!Array.isArray(t._selectedTiles)||!t._selectedTiles.includes(tile)))return false;
                return ['buildings','structures'].find(k=>layers[k].tileset===t)??false;
            },
            prepareGraphics(){
                if(disposed||!Object.values(layers).some(l=>l.requested))return;
                // The first glTF material builds Cesium's shared BRDF lookup.
                // Do that while flight controls are still pending, even when
                // its model content has not finished streaming yet. This uses
                // Cesium's ordinary texture/shader and context-owned lifetime.
                const state=scene.frameState,generator=state?.brdfLutGenerator;
                if(!generator||generator.colorTexture||typeof generator.update!=='function')return;
                try{generator.update(state);}catch(_){/* ordinary model update remains the fallback */}
            },
            prepareVegetationShaders(signal){
                const layer=layers.vegetation;
                if(disposed||!layer.requested||(urls.vegetation??sources.vegetation)!==sources.vegetation)return [];
                return vegetationSeed?.prepare(layer.tileset,signal)??[];
            },
            set(command){
                if(disposed)return {};
                if(command.buildingAppearance!==undefined&&!buildingAppearances.has(command.buildingAppearance))throw Error('Invalid building appearance');
                for(const key of ['buildings','vegetation','lighting'])if(typeof command[key]!=='boolean')throw Error('Invalid scene preference');
                if(command.structures!==undefined&&typeof command.structures!=='boolean')throw Error('Invalid structures preference');
                if(command.structuresOpacity!==undefined&&(!Number.isFinite(command.structuresOpacity)||command.structuresOpacity<.2||command.structuresOpacity>1))throw Error('Invalid structures opacity');
                if(command.structuresOpacity!==undefined){
                    structuresOpacity=command.structuresOpacity;
                    if(applyStructureStyle())scene.requestRender();
                }
                if(command.retry!==undefined&&command.retry!==null&&!Object.hasOwn(layers,command.retry))throw Error('Invalid scene layer retry');
                if(command.buildingAppearance!==undefined&&buildingAppearance!==command.buildingAppearance){
                    buildingAppearance=command.buildingAppearance;applyBuildingDetail();
                }
                lighting=command.lighting;applyTime();
                for(const key of Object.keys(layers))mapLayers[key]=key==='structures'?(command.structures??mapLayers.structures):command[key];
                applyLayers(command.retry);return {};
            },
            benchmark(command,tuning=null,preserveCompatible=false,buildingCacheMode=null){
                if(disposed)return {};
                if(command!==null&&Object.keys(layers).some(key=>typeof command[key]!=='boolean'))throw Error('Invalid benchmark layers');
                if(buildingCacheMode!==null&&(!command||command.buildings!==true||!['fixed','adaptive'].includes(buildingCacheMode)))throw Error('Invalid benchmark mobile building cache mode');
                const next=validateStructureTuning(tuning);
                if(next&&(!command||!Object.keys(layers).every(key=>command[key]===true)))throw Error('Structure tuning requires all layers');
                // Each tuning case starts with its own tileset working set. The
                // normal layer A/B benchmark still retains its resident cache.
                // HTTP/browser caches are not flushed. Warmup follows this call.
                const compatible=preserveCompatible&&next&&benchmarkStructureTuning&&
                    JSON.stringify(next)===JSON.stringify(benchmarkStructureTuning)&&
                    Object.keys(layers).every(key=>command?.[key]===benchmarkLayers?.[key]);
                if(!compatible&&(next||benchmarkStructureTuning)){
                    release(layers.structures);layers.structures.phase='hidden';layers.structures.failed=false;
                }
                // Explicit matched controls each receive a fresh native
                // building owner. Keep ordinary A/B layer passes warm and
                // leave desktop/custom sources untouched.
                if(benchmarkBuildingCacheMode!==buildingCacheMode&&mobileBuildingPolicy('buildings')){
                    release(layers.buildings);layers.buildings.phase='hidden';layers.buildings.failed=false;
                }
                benchmarkBuildingCacheMode=buildingCacheMode;
                benchmarkLayers=command===null?null:{...command};
                benchmarkStructureTuning=next;
                bridgeSupports?.setBenchmarkMode?.(next?.bridgeMode??0);
                bridgeSupports?.setBenchmarkSuppressed?.(next?.bridgeSupports===false);
                applyLayers();return {};
            },
            beginBenchmarkMeasurement(){if(benchmarkStructureTuning?.bridgeMode===1)bridgeSupports?.beginBenchmarkMeasurement?.();},
            navigation(command){
                if(disposed)return {};
                for(const key of ['buildings','vegetation'])if(command[key]!==undefined&&command[key]!==null&&typeof command[key]!=='boolean')throw Error('Invalid navigation scene preference');
                if(command.active!==undefined&&typeof command.active!=='boolean')throw Error('Invalid navigation scene state');
                if(command.active!==undefined)navigating=command.active;
                bridgeSupports?.performance?.(navigating?'navigation':profile);
                Object.assign(navigationLayers,{buildings:command.buildings,vegetation:command.vegetation});
                applyLayers();return {};
            },
            navigationActive(active){
                if(disposed||navigating===active)return;
                navigating=active;applyLayers();
                bridgeSupports?.performance?.(navigating?'navigation':profile);
            },
            pick(feature){
                const structures=layers.structures;
                if(disposed||!structures?.requested||!structures.tileset||
                    !feature||feature.content?.tileset!==structures.tileset)return false;
                const rawIds=typeof feature.getPropertyIds==='function'?feature.getPropertyIds():[];
                const ids=Array.isArray(rawIds)?rawIds:[];
                const props={};
                for(const key of ids.slice(0,16)){
                    if(typeof key!=='string'||key.length>60)continue;
                    const value=feature.getProperty(key);
                    if(['string','number','boolean'].includes(typeof value))
                        props[key]=String(value).slice(0,160);
                }
                send('infrastructure-selected',{kind:'structure',datasetSource:Swiss.datasets.structures.datasetId,
                    attributes:props,mode:'official-3d-tiles',heightReference:'source-geometry'});
                return true;
            },
            networkChanged(){
                if(disposed)return;
                bridgeSupports?.refresh?.();
                for(const key of Object.keys(layers)){
                    const l=layers[key];if(!l.requested)continue;
                    if(cachedOnly||!isOnline()){l.phase='offline';publish(key);}
                    else if(l.phase==='offline'){
                        if(l.tileset){l.phase=l.failed?'partial':'ready';publish(key);}
                        else load(key);
                    }
                }
            },
            setTime({scope,enabled,timeUtc=null}){
                if(disposed)return {};
                if(!['route','flight'].includes(scope)||typeof enabled!=='boolean')throw Error('Invalid scene time scope');
                const parsed=time(timeUtc);
                if(enabled)overrides.set(scope,{timeUtc:parsed});else overrides.delete(scope);
                applyTime();return {};
            },
            flightSprint(value){
                if(flightSprint===value)return;
                flightSprint=value;
                if(!value)syncNativeFar(false);
                // Change request policy. Do not invalidate bridge LOD,
                // the selection, geometry or the CPU caches at a speed crossing.
                for(const key of ['buildings','structures']){
                    const t=layers[key]?.tileset;if(!t)continue;
                    const policy=options(key);
                    t.loadSiblings=policy.loadSiblings;
                    t.cullRequestsWhileMoving=policy.cullRequestsWhileMoving;
                    t.cullRequestsWhileMovingMultiplier=policy.cullRequestsWhileMovingMultiplier??60;
                }
            },
            performance(value='balanced'){
                if(!Object.hasOwn(budgets,value))throw Error('Unknown scene graphics profile');
                if(profile===value)return;
                profile=value;for(const l of Object.values(layers)){if(mobile)resetMobileBuildingCache(l);l.adaptiveCacheMiB=0;l.borrowedMiB=0;l.cachePressure=0;l.churnPressure=0;l.rapidWindows=0;l.rapidReserveMiB=0;l.movingRequestCull=false;l.movingChurnWindows=0;l.cullQuietWindows=0;l.cullLowPressureWindows=0;l.budgetSample=null;l.cacheOccupancy=null;l.loadRate=null;l.unloadRate=null;}applyBuildingDetail();
                bridgeSupports?.performance?.(navigating?'navigation':value);
                let changed=false;
                for(const key of Object.keys(layers)){
                    if(layers[key].tileset)tileLoader.configureNativeCpu?.(layers[key].tileset,cpuBudget(key));
                    if(applyBudget(key)||visibility(key))changed=true;
                }
                if(changed)scene.requestRender();
            },
            trimMobileMemory(){
                // Every native pressure notice starts a new recovery epoch.
                // Trim optional storage immediately, not live collision records.
                if(disposed||!mobile)return {applied:false,pressureActive:false,pressureEpoch:memoryPressureEpoch};
                memoryPressureEpoch++;memoryPressureSince=now();memoryRecoverySamples=0;lastRecoverySample=null;
                memoryRecoveryState='awaiting-headroom';memoryHeadroomAvailableMiB=null;memoryHeadroomRequiredMiB=null;
                const applied=!mobileMemoryPressure;
                mobileMemoryPressure=true;
                if(applied){
                    resetMobileBuildingCache(layers.buildings);
                    const t=layers.buildings.tileset;
                    if(t)tileLoader.configureNativeCpu?.(t,cpuBudget('buildings'));
                    if(applyBudget('buildings'))scene.requestRender();
                }
                return {applied,pressureActive:true,pressureEpoch:memoryPressureEpoch};
            },
            recoverMobileMemory(epoch,snapshot){
                const result=()=>({pressureActive:mobileMemoryPressure,pressureEpoch:memoryPressureEpoch,
                    recoverySamples:memoryRecoverySamples,recoveries:memoryRecoveries});
                // Only an Android-native, fresh, same-epoch memory snapshot
                // can contribute. Time alone never implies recovery.
                if(disposed||!mobile||!mobileMemoryPressure||epoch!==memoryPressureEpoch)return result();
                const instant=now(),mb=1048576;
                const a=snapshot?.availableBytes,t=snapshot?.totalBytes,limit=snapshot?.thresholdBytes;
                const sane=[a,t,limit].every(Number.isSafeInteger)&&a>=0&&t>0&&a<=t&&limit>0&&limit<t;
                // Keep generous system headroom in addition to Android's
                // own low-memory threshold; a single good reading is not enough.
                const required=sane?Math.max(1536*mb,t*.18,limit*2.5):null;
                memoryHeadroomAvailableMiB=sane?Math.floor(a/mb):null;
                memoryHeadroomRequiredMiB=sane?Math.ceil(required/mb):null;
                if(!sane||snapshot.lowMemory!==false||a<required){
                    memoryRecoveryState=!sane?'missing-or-invalid-headroom':snapshot.lowMemory!==false?'low-memory-or-unknown':'insufficient-headroom';
                    memoryRecoverySamples=0;lastRecoverySample=null;return result();
                }
                const fresh=lastRecoverySample===null||instant-lastRecoverySample>=10000;
                if(!fresh&&instant>=lastRecoverySample)return result();
                if(lastRecoverySample!==null&&(instant<lastRecoverySample||instant-lastRecoverySample>25000))
                    memoryRecoverySamples=0;
                lastRecoverySample=instant;
                memoryRecoverySamples=Math.min(3,memoryRecoverySamples+1);
                if(memoryRecoverySamples<3||instant-memoryPressureSince<45000){
                    memoryRecoveryState=memoryRecoverySamples<3?'awaiting-streak':'cooldown';return result();
                }
                mobileMemoryPressure=false;memoryRecoveries++;memoryRecoverySamples=0;lastRecoverySample=null;memoryRecoveryState='recovered';
                resetMobileBuildingCache(layers.buildings);
                const tileset=layers.buildings.tileset;
                // Re-arm the bounded exact CPU memo, and allow the visual
                // budget to grow only on subsequent measured churn. No reload.
                if(tileset)tileLoader.configureNativeCpu?.(tileset,cpuBudget('buildings'));
                if(applyBudget('buildings'))scene.requestRender();
                return result();
            },
            setDiagnosticsEnabled(enabled){if(enabled){diagnostics??={};}else diagnostics=null;bridgeSupports?.setDiagnosticsEnabled?.(enabled);},
            nativeRenderCounters(out={}){
                for(const key of nativeRenderKeys){
                    const t=layers[key].tileset,s=t?.statistics??t?._statistics,visible=t?.show===true;
                    const entry=out[key]??={};
                    entry.tiles=visible?nativeCount(s?.selected??s?.numberOfTilesSelected):0;
                    entry.commands=visible?nativeCount(s?.numberOfCommands):0;
                    entry.triangles=visible?nativeCount(s?.numberOfTrianglesSelected):0;
                }
                return out;
            },
            resourceStats(){
                let resident=0,visible=0,pending=0,estimatedTilesetBytes=0;
                for(const l of Object.values(layers)){
                    if(l.pending)pending++;
                    if(!l.tileset)continue;
                    resident++;
                    if(l.tileset.show)visible++;
                    const bytes=l.tileset.totalMemoryUsageInBytes;
                    if(Number.isFinite(bytes)&&bytes>=0)estimatedTilesetBytes+=bytes;
                }
                // Cesium's tileset estimate excludes terrain, imagery, weather,
                // application geometry and other GPU allocations.
                const layerStats=diagnostics?Object.fromEntries(Object.entries(layers).map(([key,l])=>{
                    const d=diagnostics[key]??{},t=l.tileset,s=t?.statistics??t?._statistics,experiment=t?.fpvVerticalExperiment;
                    // National qualification and current renderer residency are
                    // different. Keep bounded counters, not the manifest/URI inventory.
                    const eye=viewer.camera.positionCartographic;
                    const local=key==='structures'&&experiment&&eye&&t.fpvVerticalCoverageAt?
                        t.fpvVerticalCoverageAt({longitude:eye.longitude*180/Math.PI,latitude:eye.latitude*180/Math.PI}):null;
                    const verticalQualification=experiment?{...Object.fromEntries(
                        ['corrected','skipped','quarantined','meshCandidates','meshAttempts','meshDecoded','meshTransformed','meshAccepted','meshReady','meshResident','meshFailed','meshLargeTiles','meshMaxVertices','meshMaxOutputBytes','meshMaxBoundM','meshCacheHits','meshCacheBytes','meshCacheLimitBytes','meshCacheEntries','meshCacheReloadMisses','meshCacheEvictions','meshQueueRejected','meshJobReuses','meshQueueJobs','meshQueueBytes','meshQueuePeakJobs','meshQueuePeakBytes']
                            .map(name=>[name,Number.isFinite(experiment[name])?experiment[name]:null])),
                        cameraMeshScope:key==='structures'&&eye&&t.fpvVerticalMeshScope?
                            t.fpvVerticalMeshScope({longitude:eye.longitude*180/Math.PI,latitude:eye.latitude*180/Math.PI}):null,
                        cameraQuarantined:local?local==='quarantined':null,
                        cameraNotResident:local?local==='not-resident':null,
                        cameraCoverageUnknown:local?local==='unknown':null,
                        meshPending:[experiment.meshCandidates,experiment.meshAccepted,experiment.meshFailed].every(Number.isInteger)?experiment.meshCandidates-experiment.meshAccepted-experiment.meshFailed:null,
                        meshStageFailures:Object.fromEntries(['cesium-import','cesium-content','draco-decode','draco-init','draco-layout',
                            'mesh-budget','mesh-queue-budget','mesh-transform','source-revision-mismatch']
                            .filter(stage=>Number.isSafeInteger(experiment.meshStageFailures?.[stage]))
                            .map(stage=>[stage,experiment.meshStageFailures[stage]])),
                        failedManifestSamples:Array.isArray(experiment.failedManifests)?experiment.failedManifests.length:null}:null;
                    return [key,{state:l.phase,visible:t?.show===true,rootLoading:!!l.pending,cpuTilesetUpdate:updateTiming(d),cpuTilesetPrePassesUpdate:updateTiming(d,'prePasses'),
                        layerFailed:!!l.failed,verticalQualification,nativeSprintStrategy:flightSprint?(mobile?'stable-mobile':'distant-desktop'):'standard',nativeProcessBudgetMs:nativeProcessBudget(key),nativeDistantRequestPacing:nativeFar&&['buildings','structures'].includes(key)&&(urls[key]??sources[key])===sources[key],nativeDistantDetail:!mobile&&nativeFar&&['buildings','structures'].includes(key)&&(urls[key]??sources[key])===sources[key],partialReason:l.phase==='partial'?(l.failed?'tile-failure':experiment?.quarantined?'global-vertical-quarantine':'unknown'):null,tileFailureCount:l.tileFailureCount??0,
                        tileLoads:l.residency?.loads??0,tileUnloads:l.residency?.unloads??0,tileReloads:l.residency?.reloads??0,tileRapidReloads:l.residency?.rapidReloads??0,tileUnidentifiedLoads:l.residency?.unidentifiedLoads??0,tileHistoryEvictions:l.residency?.historyEvictions??0,sharedCacheBorrowedMiB:key==='structures'&&t&&urbanBuildingPolicy(key)?Math.max(0,t.cacheBytes/1048576-urbanBuildingPolicy(key).maximum):0,sharedCacheReclaims:l.cacheReclaims??0,
                        renderableLoads:l.residency?.renderableLoads??0,renderableUnloads:l.residency?.renderableUnloads??0,
                        hierarchyLoads:l.residency?.hierarchyLoads??0,hierarchyUnloads:l.residency?.hierarchyUnloads??0,
                        unknownLoads:l.residency?.unknownLoads??0,unknownUnloads:l.residency?.unknownUnloads??0,
                        rayScope: ['buildings','structures'].includes(key)?{resident:l.rayResident?.size??null,overflow:!!l.rayScopeOverflow,
                            checks:l.rayScopeChecks??0,unknown:l.rayScopeUnknown??0,overlaps:l.rayScopeOverlaps??0,clear:l.rayScopeClear??0}:null,
                        residencyGeneration:l.revision,siblingPrefetch:t?.loadSiblings??null,
                        rapidReserveMiB:l.rapidReserveMiB??0,rapidWindows:l.rapidWindows??0,cacheGrowths:l.cacheGrowths??0,cachePressure:l.cachePressure??0,churnPressure:l.churnPressure??0,movingRequestCull:l.movingRequestCull===true,movingCullChanges:l.movingCullChanges??0,movingChurnWindows:l.movingChurnWindows??0,cullQuietWindows:l.cullQuietWindows??0,cullLowPressureWindows:l.cullLowPressureWindows??0,
                        cacheOccupancy:l.cacheOccupancy??null,tileLoadRate:l.loadRate??null,tileUnloadRate:l.unloadRate??null,
                        mobileBuildingCache:mobileBuildingObservation(key),
                        urbanBuildingCacheCapMiB:key==='buildings'?urbanBuildingPolicy(key)?.maximum??null:null,urbanStructureCacheCapMiB:key==='structures'?urbanBuildingPolicy(key)?.maximum??null:null,urbanStructureEffectiveCapMiB:key==='structures'&&urbanBuildingPolicy(key)?urbanBuildingPolicy(key).maximum+structureSpareMiB():null,
                        pending:d.pending??null,processing:d.processing??null,peak:d.peak??0,progressEvents:d.events??0,
                        activeMs:d.since==null?null:performance.now()-d.since,lastBusyMs:d.lastBusyMs??null,
                        estimatedBytes:t?.totalMemoryUsageInBytes??null,
                        selectedTiles:t?.show===false?0:s?.selected??s?.numberOfTilesSelected??null,
                        selectedTriangles:t?.show===false?0:s?.numberOfTrianglesSelected??null,
                        commands:t?.show===false?0:s?.numberOfCommands??null,visitedTiles:t?.show===false?0:s?.visited??null,
                        readyTiles:s?.numberOfTilesWithContentReady??null,cacheBytes:t?.cacheBytes??null,
                        maximumScreenSpaceError:t?.maximumScreenSpaceError??null,
                        dynamicScreenSpaceErrorFactor:t?.dynamicScreenSpaceErrorFactor??null,
                        maximumCacheOverflowBytes:t?.maximumCacheOverflowBytes??null,
                        memoryAdjustedScreenSpaceError:t?.memoryAdjustedScreenSpaceError??null,
                        foveatedConeSize:t?.foveatedConeSize??null,
                        ...tileLoader.ownerStats?.(t)}];
                })):null;
                return {resident,visible,pending,estimatedTilesetBytes,layerStats,
                    verticalReferences:diagnostics?Object.fromEntries(Object.entries(layers).map(([key,l])=>[key,l.tileset?.fpvVerticalReference??null])):null,
                    streamedVerticalObservations:diagnostics?Object.fromEntries(Object.entries(layers).map(([key,l])=>[key,Vertical?.tilesetObservation(C,l.tileset)??null])):null,
                    buildingAppearance:{requested:buildingAppearance,shaderMode:layers.buildings.shaderMode??null,
                        active:!!layers.buildings.detailShader&&layers.buildings.tileset?.customShader===layers.buildings.detailShader&&layers.buildings.shaderMode?.startsWith("source:")===false,
                        closeDetail:buildingAppearance==='detail'&&profile==='quality'},
                    sceneTileLoading:diagnostics?tileLoader.status?.()??null:null,
                    bridgeSupports:diagnostics?bridgeSupports?.diagnostics?.()??null:null};
            },
            sceneStabilityObservation(){return {experimental:stableSceneRendering,mobile,profile,navigating,tileLoading:tileLoader.status?.()??null,layers:Object.fromEntries(Object.entries(layers).map(([key,l])=>{const t=l.tileset,s=t?.statistics??t?._statistics;return [key,{visible:t?.show===true,phase:l.phase,loads:l.residency?.loads??0,unloads:l.residency?.unloads??0,ready:s?.numberOfTilesWithContentReady??null,selected:t?._selectedTiles?.length??null,bytes:t?.totalMemoryUsageInBytes??null,cacheBytes:t?.cacheBytes??null,overflowBytes:t?.maximumCacheOverflowBytes??null,sse:t?.maximumScreenSpaceError??null,effectiveSse:t?.memoryAdjustedScreenSpaceError??null,quarantined:t?.fpvVerticalExperiment?.quarantined??0,cachePressure:l.cachePressure??0,churnPressure:l.churnPressure??0,...tileLoader.ownerStats?.(t)}];}))};},
            setNativeFlightFocus,
            setNativeFlightPaused(value){if(flightFocus)flightFocus.paused=!!value;if(value)syncNativeFar(false);},
            beginNativeBuildingCollisionFrame(){buildingCollisionFrame=true;buildingCandidates={};},
            endNativeBuildingCollisionFrame(){buildingCollisionFrame=false;buildingCandidates={};},
            benchmarkNativeTargets,benchmarkNativeContact,benchmarkNativeFirstSurface,benchmarkNativeCorridorReport,nativeRfShadow,setNativeBenchmarkFocus,
            nativeBuildingCollisionSweep(from,to,radius,preferredTile){return nativeLayerCollisionSweep('buildings',from,to,radius,preferredTile);},
            nativeStructureCollisionSweep(from,to,radius,preferredTile){return nativeLayerCollisionSweep('structures',from,to,radius,preferredTile);},
            nativeStructureShadowSweep(from,to,radius){
                const t=layers.structures.tileset;
                if(disposed||!nationwideDatumExperiment||t?.show!==true||!t.fpvVerticalExperiment||!tileLoader.nativeCpuForTile)return null;
                const registry=globalThis.FPVStructureCpuRegistry;
                if(!registry?.shadowSweep)return null;
                return registry.shadowSweep(t._selectedTiles,tile=>tileLoader.nativeCpuForTile(t,tile),
                    C.Cartesian3.fromDegrees(from.longitude,from.latitude,from.height),C.Cartesian3.fromDegrees(to.longitude,to.latitude,to.height),radius);
            },
            structureMeshInventory(){return layers.structures.tileset?.fpvStructureMeshInventory?.()??null;},
            verticalObservation(key){return Vertical?.tilesetObservation(C,layers[key]?.tileset)??null;},
            probeVerticalSurface(key,control){return Vertical.probeStreamedSurface(C,scene,layers[key]?.tileset,control);},
            observeVerticalSurface(key,control,options){return Vertical.observeStreamedSurface(C,scene,layers[key]?.tileset,control,options);},
            buildingsTileset(){return layers.buildings.tileset;},
            structuresObservation(){const l=layers.structures,t=l.tileset;return {requested:l.requested,phase:l.phase,failed:l.failed,visible:t?.show===true,cameraHeightM:viewer.camera.positionCartographic.height,readyContent:t?.statistics?.numberOfTilesWithContentReady??null,selectedTiles:t?._selectedTiles?.length??null,vertical:Vertical?.tilesetObservation(C,t)??null};},
            structuresTileset(){return layers.structures.requested?layers.structures.tileset:null;},
            loadingDiagnostics(){return tileLoader.status?.()??{supported:false};},
            dispose(){
                if(disposed)return;disposed=true;diagnostics=null;removeUpdate();
                bridgeSupports?.dispose?.();
                for(const l of Object.values(layers))release(l);
                vegetationSeed?.dispose();
                tileLoader.dispose();
                if(credited)creditApi.releaseStaticCredit(creditDisplay,credit);
                if(forestCredited)creditApi.releaseStaticCredit(creditDisplay,forestCredit);
            }
        };
    }
    function bindTimeControls(doc,changed){
        const mode=doc.getElementById('flight-time-mode'),value=doc.getElementById('flight-time-value');
        const fixed=doc.getElementById('flight-time-fixed'),error=doc.getElementById('flight-time-error');
        const localValue=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}T${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
        function update(next){
            mode.value=next.enabled?(next.timeUtc?'fixed':'now'):'map';fixed.hidden=mode.value!=='fixed';
            if(next.timeUtc)value.value=localValue(new Date(next.timeUtc));error.textContent='';
        }
        function change(){
            try{
                fixed.hidden=mode.value!=='fixed';
                if(mode.value==='fixed'&&!value.value)value.value=localValue(new Date());
                const date=mode.value==='fixed'?new Date(value.value):null;
                if(date&&localValue(date)!==value.value)throw Error('Ungültige oder nicht existierende lokale Uhrzeit.');
                const next={enabled:mode.value!=='map',timeUtc:date?time(date.toISOString()):null};
                changed(next);update(next);
            }catch(e){error.textContent=e.message;}
        }
        mode.addEventListener('change',change);value.addEventListener('change',change);
        update({enabled:false});return {update};
    }
    return {sources,budgets,time,create,bindTimeControls,modelPortalShaderOptions,collisionTileScope,enhancedBuildingShaderSource,nativePortalCollisionBounds,nativePortalSweepOverlaps};
});


/* Official swissTLM3D centerline discovery, schematic display only.
 * No tunnel volumes, portal dimensions or collision clearance are inferred. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports.FPVTunnelInfrastructure = api;
    else root.FPVTunnelInfrastructure = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const Swiss=typeof module==='object'&&module.exports?require('../../core/swiss_geospatial_sources.generated.js'):globalThis.FPVSwissSources;
    const Attributes=typeof module==='object'&&module.exports?require('../infrastructure/tunnel_offline_index.js'):globalThis.FPVTunnelOfflineIndex;
    const ENDPOINT = (Swiss.services.api+'/rest/services/ech/MapServer/identify');
    const OSM_ENDPOINT = 'https://overpass.private.coffee/api/interpreter';
    const OSM_BACKUP_ENDPOINT = 'https://overpass-api.de/api/interpreter';
    const LAYERS = Object.freeze({
        road: Swiss.datasets.roads.datasetId,
        railway: Swiss.datasets.railways.datasetId
    });
    const MAX_FEATURES = 160, MAX_VERTICES = 4096, MAX_RESPONSE = 2 * 1024 * 1024;
    const BOUNDS = Object.freeze({west: 5.8, east: 10.7, south: 45.6, north: 47.9});
    const label = value => String(value ?? '').trim().slice(0, 120);
    function category(value, transport = 'road') {
        const code = Number(value);
        // swissTLM3D 'in/auf Gebaeude': road 1400, rail 1000.
        if ((transport === 'road' && code === 1400) || (transport === 'railway' && code === 1000)) return null;
        if (transport === 'road') {
            if (code === 1000) return 'tunnel';
            if (code === 1100 || code === 1200) return 'underpass';
        }
        // swissTLM3D 2.4, February 2026, p.29: rail-specific codes.
        if(transport==='railway'){if(code===800)return 'tunnel';if(code===900)return 'underpass';}
        const normalized = label(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (/^(?:in\/auf |tunnel in |underpass in |unterfuhrung in )(?:gebaude|gebaeude|building)/.test(normalized)) return null;
        if (/^tunnel(?:\b|_)/.test(normalized)) return 'tunnel';
        if (/^unterf(?:u|ue)hrung/.test(normalized) || /^underpass/.test(normalized)) return 'underpass';
        return null;
    }
    function bounds(lon, lat, radius = 600) {
        if (![lon, lat, radius].every(Number.isFinite) || radius < 150 || radius > 1500 ||
            lon < BOUNDS.west || lon > BOUNDS.east || lat < BOUNDS.south || lat > BOUNDS.north)
            throw Error('Choose a supported Swiss map position and a search radius of 150–1500 m.');
        const dx = radius / (111320 * Math.max(.5, Math.cos(lat * Math.PI / 180)));
        const dy = radius / 111320;
        return [lon - dx, lat - dy, lon + dx, lat + dy];
    }
    function urlFor(box, transport) {
        if (!LAYERS[transport]) throw Error('Unsupported swissTLM3D transport layer');
        const p = new URLSearchParams({
            limit: '200', geometryType: 'esriGeometryEnvelope', geometry: box.join(','),
            mapExtent: box.join(','), imageDisplay: '512,512,96',
            tolerance: '0', sr: '4326', geometryFormat: 'geojson',
            returnGeometry: 'true', layers: `all:${LAYERS[transport]}`,
        });
        return `${ENDPOINT}?${p}`;
    }
    // Explicit OSM tunnel/covered tags are queried server-side; official
    // swissTLM3D identify remains available as a fallback.
    // A tightly bounded Overpass query is the preferred automatic search;
    // the GeoAdmin identify endpoint can truncate road features before tunnel
    // filtering. No search happens unless tunnel discovery is enabled.
    function osmUrlFor(box, endpoint = OSM_ENDPOINT) {
        if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite))
            throw Error('Invalid OpenStreetMap search bounds');
        const [west,south,east,north] = box;
        const bbox = `${south},${west},${north},${east}`;
        const query = `[out:json][timeout:12][maxsize:67108864];(`+
            `way["highway"]["tunnel"~"^(yes|true|1|avalanche_protector)$"](${bbox});`+
            `way["railway"]["tunnel"~"^(yes|true|1|avalanche_protector)$"](${bbox});`+
            `way["highway"]["covered"="yes"]["tunnel"!="building_passage"](${bbox});`+
            `way["railway"]["covered"="yes"]["tunnel"!="building_passage"](${bbox});`+
            `);out geom;`;
        if(![OSM_ENDPOINT,OSM_BACKUP_ENDPOINT].includes(endpoint))throw Error('Unknown OSM service');
        return `${endpoint}?data=${encodeURIComponent(query)}`;
    }
    function parseOsm(json) {
        if (!json || !Array.isArray(json.elements)) throw Error('Invalid OpenStreetMap tunnel response');
        const routes=[], seen=new Set();let vertexCount=0;
        let incomplete=json.elements.length>200;
        for(const element of json.elements.slice(0,201)){
            if(routes.length>=MAX_FEATURES){incomplete=true;break;}
            if(element?.type!=='way'||!Number.isSafeInteger(element.id)||!element.tags ||
                (!element.tags.highway&&!element.tags.railway))continue;
            const tags=element.tags;
            const metadata=Attributes.routeMetadata(tags);
            if(!metadata)continue;
            const {kind,transport}=metadata;
            if(!Array.isArray(element.geometry)||element.geometry.length>MAX_VERTICES){incomplete=true;continue;}
            const coordinates=element.geometry.map(point=>(
                Number.isFinite(point?.lon)&&Number.isFinite(point?.lat)&&
                point.lon>=BOUNDS.west&&point.lon<=BOUNDS.east&&
                point.lat>=BOUNDS.south&&point.lat<=BOUNDS.north?
                    [point.lon,point.lat]:null));
            if(coordinates.length<2||!coordinates.every(Boolean)){incomplete=true;continue;}
            if(vertexCount+coordinates.length>MAX_VERTICES){incomplete=true;break;}
            const id=`osm:${element.id}:0`;if(seen.has(id))continue;
            seen.add(id);vertexCount+=coordinates.length;
            routes.push({id,name:label(tags.name)||`${transport==='road'?'Road':'Railway'} ${kind}`,
                ...metadata,coordinates,endpointsVerified:false,heightReference:'unavailable',
                source:'OpenStreetMap (Overpass fallback)',sourceId:`way/${element.id}`});
        }
        return {routes,incomplete};
    }
    function vertices(geometry) {
        if (!geometry || typeof geometry !== 'object') return [];
        const chains = geometry.type === 'LineString' ? [geometry.coordinates] :
            geometry.type === 'MultiLineString' ? geometry.coordinates : [];
        if (!Array.isArray(chains) || chains.length > 32) return [];
        return chains.flatMap(chain => {
            if (!Array.isArray(chain) || chain.length > MAX_VERTICES) return [];
            const parsed = chain.map(point => Array.isArray(point) && point.length >= 2 &&
                Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
                point[0] >= BOUNDS.west && point[0] <= BOUNDS.east &&
                point[1] >= BOUNDS.south && point[1] <= BOUNDS.north ?
                [point[0], point[1]] : null);
            return parsed.every(Boolean) && parsed.length >= 2 ? [parsed] : [];
        });
    }
    function officialDimensions(properties,transport,kind){
        // swissTLM3D 2.4 object catalogue pp.20–21. Road class is a
        // carriageway width range, not the measured tunnel wall spacing.
        const raw=properties.OBJEKTART??properties.objektart??properties.objektart_lookup;
        const classes={9:7.205,10:5.205,11:3.505,15:2.305,20:9.205};
        const labels={'6m strasse':9,'4m strasse':10,'3m strasse':11,'2m weg':15,'8m strasse':20,'1m weg':16};
        const key=labels[String(raw??'').trim().toLowerCase()]??Number(raw);
        const classification={nonMotorized:transport==='road'&&[15,16,17,18].includes(key)};
        const result=Attributes.dimensions({},transport,classification,transport==='road'?classes[key]??null:null);
        if(kind==='underpass'){result.profile='rectangular';result.dimensionSources.profile='underpass-type-estimate';}
        return {...classification,...result,generationAllowed:true,explicitlySubsurface:kind==='tunnel'};
    }
    function parseIdentify(json, transport = 'road') {
        if (!json || !Array.isArray(json.results) || json.results.length > 200)
            throw Error('Swiss feature response invalid or truncated.');
        const result = [], seen = new Set();
        let vertexCount = 0, incomplete = json.results.length >= 200;
        for (const feature of json.results) {
            if (result.length >= MAX_FEATURES) { incomplete = true; break; }
            const properties = feature?.properties ?? feature?.attributes ?? {};
            if (!properties || typeof properties !== 'object') continue;
            const kind = category(properties.KUNSTBAUTE ?? properties.kunstbaute ??
                properties.Kunstbaute ?? properties.kunstbaute_lookup, transport);
            if (!kind) continue;
            const routes = vertices(feature.geometry);
            if (!routes.length) { incomplete = true; continue; }
            const rawId = label(feature.featureId ?? feature.id);
            if (!rawId) { incomplete = true; continue; }
            for (let part = 0; part < routes.length; part++) {
                const coordinates = routes[part];
                if (vertexCount + coordinates.length > MAX_VERTICES) { incomplete = true; break; }
                const id = `${transport}:${rawId}:${part}`;
                if (seen.has(id)) continue;
                seen.add(id); vertexCount += coordinates.length;
                result.push({id, name: label(properties.STRASSENNAME ?? properties.NAME ??
                    properties.name ?? properties.label) || `${transport === 'road' ? 'Road' : 'Railway'} ${kind}`,
                    kind, transport, coordinates,...officialDimensions(properties,transport,kind),
                    // Identified centerline end is NOT an independently surveyed tunnel portal.
                    endpointsVerified: false, heightReference: 'unavailable',
                    source: LAYERS[transport], sourceId: rawId});
            }
        }
        return {routes: result, incomplete};
    }
    async function limitedJson(response, signal) {
        if (!response?.ok) throw Error(`Tunnel data request failed (${response?.status ?? 'network'}).`);
        if (Number(response.headers?.get?.('content-length') ?? 0) > MAX_RESPONSE)
            throw Error('Official feature response exceeds memory budget.');
        if (response.body?.getReader) {
            const reader = response.body.getReader(); let total = 0;
            const chunks = [];
            try {
                for (;;) {
                    if (signal?.aborted) throw Error('Infrastructure request cancelled');
                    const {done, value} = await reader.read();
                    if (done) break;
                    total += value.length;
                    if (total > MAX_RESPONSE) throw Error('Official feature response exceeds memory budget.');
                    chunks.push(value);
                }
            } finally { reader.releaseLock(); }
            const bytes = new Uint8Array(total); let pos = 0;
            for (const chunk of chunks) { bytes.set(chunk, pos); pos += chunk.length; }
            return JSON.parse(new TextDecoder().decode(bytes));
        }
        const text = await response.text();
        if (text.length > MAX_RESPONSE) throw Error('Official feature response exceeds memory budget.');
        return JSON.parse(text);
    }
    function create(C, viewer, emit = () => {}, {fetcher = (...args) => fetch(...args),
        onRoutes = () => {}, now = () => performance.now(), isOnline = () => globalThis.navigator?.onLine !== false,
        isTerrainReady = () => true, isSimulating = () => false,
        setTimer = setTimeout, clearTimer = clearTimeout,
        osmFallback = true, requestTimeoutMs = 7000,
        offlineIndex = globalThis.FPVTunnelOfflineIndex?.create?.() ?? null} = {}) {
        let disposed = false, visible = false, manualVisible = false, automatic = false, allowed = false, items = [], active = null, opacity = .85;
        let catalogueAvailable=false,itemsCenter=null;
        let requestController = null, revision = 0, lastRequestAt = -Infinity, lastOsmAt = -Infinity;
        let osmFailures=0,osmRetryAt=-Infinity;
        let dataSource = null, removeFrame = null, pending = false;
        let autoTimer = null, lastAutoAt = -Infinity, lastAutoCenter = null;
        let autoState = 'hidden', autoCount = 0, autoIncomplete = true, autoMessage = null;
        const scene = viewer.scene, camera = viewer.camera;
        const AUTO_INTERVAL = 15000, AUTO_RADIUS = 900, AUTO_CAMERA_LIMIT = 8000;
        const SCAN_CACHE_MS = 5 * 60 * 1000, EMPTY_CACHE_MS = 25000, SCAN_CACHE_LIMIT = 12;
        // Per-provider budgets: one stalled Overpass request must not cancel
        // all fallback services. Overall cancellation is reserved for dispose.
        const SOURCE_TIMEOUT_MS = Number.isInteger(requestTimeoutMs) &&
            requestTimeoutMs >= 10 && requestTimeoutMs <= 30000 ? requestTimeoutMs : 7000;
        let rescanAfterPending = false, scanMetrics=null;
        function setDiagnosticsEnabled(value){if(value)scanMetrics??={scans:0,scanWallMs:0,cacheHits:0,scanFailures:0,flightQueries:0,flightQueryWallMs:0};else scanMetrics=null;}
        async function scan(options,signal){
            const d=scanMetrics,start=d?now():0;if(d)d.scans++;
            try{const result=await scanInternal(options,signal);if(d&&result.fromCache)d.cacheHits++;return result;}
            catch(error){if(d)d.scanFailures++;throw error;}
            finally{if(d)d.scanWallMs+=Math.max(0,now()-start);}
        }
        const scanCache = new Map();
        const cachedScanKey = (box, preferTagged) =>
            `${preferTagged?'tagged':'official'}:${box.map(v=>Math.round(v*250)/250).join(',')}`;
        const cachedRoutes = key => {
            const cached=scanCache.get(key);
            if(!cached)return null;
            const ttl=cached.data.items?.length ? SCAN_CACHE_MS : EMPTY_CACHE_MS;
            if(now()-cached.time>ttl){if(now()-cached.time>30*60*1000)scanCache.delete(key);return null;}
            // Make the ordering LRU, so revisiting an area does not cause extra traffic.
            scanCache.delete(key);scanCache.set(key,cached);return cached;
        };
        const storeRoutes = (key,data) => {
            scanCache.delete(key);scanCache.set(key,{time:now(),data});
            while(scanCache.size>SCAN_CACHE_LIMIT)scanCache.delete(scanCache.keys().next().value);
        };
        const cancelAutoTimer = () => { if (autoTimer !== null) { clearTimer(autoTimer); autoTimer = null; } };
        const removeMoveEnd = camera.moveEnd?.addEventListener?.(() => scheduleAutomaticScan());
        function clearData() {
            if (!dataSource) return;
            viewer.dataSources.remove(dataSource, true);
            dataSource = null;
            scene.requestRender?.();
        }
        function draw() {
            clearData();
            // Tunnel routes must remain discoverable for automatic 3D tubes
            // when the independent centerline overlay is switched OFF.
            // "automatic" controls discovery, never line visibility.
            if (!manualVisible || !items.length) return;
            const source = dataSource = new C.CustomDataSource('FPVManager swissTLM3D tunnel centerlines (schematic surface trace)');
            for (const route of items) {
                source.entities.add({ id:`fpv-tunnel-${route.id}`, name:route.name,
                    description:`Schematic surface projection only. ${route.source} / ${route.sourceId}. No tunnel interior or verified portals.`,
                    polyline:{ positions:C.Cartesian3.fromDegreesArray(route.coordinates.flat()),
                        clampToGround:true, width:3,
                        material:new C.PolylineDashMaterialProperty({color:C.Color.ORANGE?.withAlpha?.(opacity) ?? C.Color.ORANGE}),
                    },
                });
                // Schematic centerline endpoints: do NOT assert these are portals.
                for(const [index,coordinate] of [route.coordinates[0],route.coordinates.at(-1)].entries()){
                    source.entities.add({id:`fpv-tunnel-end-${route.id}:${index}`,
                        name:`Centerline ${index?'end':'start'} (NOT verified portal)`,
                        description:`Unverified endpoint of ${route.source} / ${route.sourceId}. No clearance data.`,
                        position:C.Cartesian3.fromDegrees(coordinate[0],coordinate[1]),
                        point:{pixelSize:6,color:C.Color.ORANGE?.withAlpha?.(opacity) ?? C.Color.ORANGE,
                            heightReference:C.HeightReference?.CLAMP_TO_GROUND}});
                }
            }
            viewer.dataSources.add(source);
            scene.requestRender?.();
        }
        function stop(restore = true, message = null) {
            if (!active) return;
            const previous = active;
            active = null;
            removeFrame?.(); removeFrame = null;
            if (restore && !disposed) camera.setView({destination:previous.position,
                orientation:previous.orientation});
            emit('infrastructure-exploration-status', {active:false, message});
            scene.requestRender?.();
        }
        function clear() { revision++;requestController?.abort();requestController = null;pending = false;rescanAfterPending=false;stop();items = [];catalogueAvailable=false;itemsCenter=null;onRoutes([],null);clearData(); }
        // The official service publishes axes, NOT surveyed tubes or portals.
        // Discover nearby schematic routes only when the 3D structures layer is enabled.
        // A viewport scan is bounded, deferred until camera idle, and rate-limited.
        function automaticCenter() {
            if (!automatic || disposed || !camera.getPickRay ||
                !C.Cartesian2 || !C.Cartographic?.fromCartesian || !C.Math?.toDegrees ||
                !viewer.canvas || camera.positionCartographic?.height > AUTO_CAMERA_LIMIT) return null;
            const canvas = viewer.canvas;
            if (!canvas.clientWidth || !canvas.clientHeight) return null;
            if (C.SceneMode && scene.mode !== C.SceneMode.SCENE3D) return null;
            const target = new C.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
            const ray = camera.getPickRay(target);
            // Ellipsoid fallback only chooses a search region; it does NOT
            // manufacture a tunnel portal, elevation or clearance.
            const hit = (ray && scene.globe.pick?.(ray, scene)) ?? camera.pickEllipsoid?.(target);
            if (!hit) return null;
            const center = C.Cartographic.fromCartesian(hit);
            const longitude = C.Math.toDegrees(center.longitude), latitude = C.Math.toDegrees(center.latitude);
            let box=bounds(longitude, latitude, AUTO_RADIUS);
            // Query the actually visible area at close zoom, not only a fixed
            // circle around its middle. Cap each axis to a 1.5-km half-span to
            // protect public providers and the mobile 3D renderer.
            const rectangle=camera.computeViewRectangle?.(scene.globe.ellipsoid);
            if(rectangle&&[rectangle.west,rectangle.south,rectangle.east,rectangle.north].every(Number.isFinite)){
                const west=C.Math.toDegrees(rectangle.west), east=C.Math.toDegrees(rectangle.east);
                const south=C.Math.toDegrees(rectangle.south), north=C.Math.toDegrees(rectangle.north);
                if(west<east&&south<north){
                    const envelope=bounds(longitude,latitude,1500);
                    box=[Math.max(envelope[0],west),Math.max(envelope[1],south),
                        Math.min(envelope[2],east),Math.min(envelope[3],north)];
                    if(box[0]>=box[2]||box[1]>=box[3])box=envelope;
                }
            }
            return {longitude, latitude, box};
        }
        function publishAutomatic(state,count=autoCount,incomplete=autoIncomplete,message=null){
            const detail=typeof message==='string'?message.slice(0,160):null;
            if(state===autoState&&count===autoCount&&incomplete===autoIncomplete&&detail===autoMessage)return;
            autoState=state;autoCount=count;autoIncomplete=incomplete;autoMessage=detail;
            emit('tunnel-auto-status',{state,count,incomplete,message:detail});
        }
        function scheduleAutomaticScan() {
            cancelAutoTimer();
            if (!automatic || disposed || isSimulating()) return;
            autoTimer = setTimer(() => {
                autoTimer = null;
                if(isSimulating())return; // active flight owns corridor selection
                const center = automaticCenter(), stamp = now();
                if (!center) {publishAutomatic('outside');return;}
                if (pending) {rescanAfterPending = true;return;}
                if (stamp - lastAutoAt < AUTO_INTERVAL) return;
                if (lastAutoCenter &&
                    cachedScanKey(center.box,true)===cachedScanKey(lastAutoCenter.box,true) &&
                    cachedRoutes(cachedScanKey(center.box,true)))return;
                lastAutoAt = stamp;
                publishAutomatic('loading');
                scan({...center, radiusMeters:AUTO_RADIUS, preferTagged:true, viewportBox:center.box}).then(result => {
                    if (!automatic || disposed) return;
                    lastAutoCenter = center;
                    publishAutomatic(result.incomplete?'partial':'ready',result.count,result.incomplete,
                        result.localIndex ? `Lokaler OSM-Tunnelindex (Stand: ${String(result.snapshotDateUtc).slice(0,10)}; © OpenStreetMap contributors)` :
                        result.failedLayers?.length ? result.failedLayers.join('; ') : null);
                }).catch(error => {
                    // Keep existing routes on transient failure, never claim
                    // that a failed source query proves no tunnels exist.
                    if (automatic && !disposed) publishAutomatic('failed',
                        autoCount,true,String(error.message||error));
                });
            }, 650);
        }
        function updateVisibility() {
            const next = manualVisible || automatic;
            if (!next) { if (visible) clear(); visible = false; }
            else if (!visible) { visible = true; draw(); }
        }
        // A continuous simulated flight must not depend on Cesium's moveEnd:
        // mobile camera motion may never become idle inside a long tunnel.
        // Query the *bundled* index separately from visible line layers, and
        // push the full source way to the bounded mesh window renderer.
        let flightQuery=null,flightCell=null,flightQueryAt=-Infinity;
        async function prefetchFlight(center){
            if(!automatic||disposed||!offlineIndex||
                ![center?.longitude,center?.latitude].every(Number.isFinite))return false;
            const cell=`${Math.round(center.longitude*1800)}:${Math.round(center.latitude*1800)}`;
            const stamp=now();
            if(flightQuery || (cell===flightCell&&stamp-flightQueryAt<4000))return false;
            flightCell=cell;flightQueryAt=stamp;
            flightQuery=(async()=>{
                const data=await offlineIndex.query(bounds(center.longitude,center.latitude,900));
                if(disposed||!automatic)return false;
                // Do not clear the camera's own tunnel-centerline overlay.
                onRoutes(data.routes,center);
                return true;
            })();
            const d=scanMetrics,start=d?now():0;if(d)d.flightQueries++;
            try{return await flightQuery;}finally{flightQuery=null;if(d)d.flightQueryWallMs+=Math.max(0,now()-start);}
        }
        function setAutomatic(enabled, refresh = false) {
            if (typeof enabled !== 'boolean' || typeof refresh !== 'boolean')
                throw Error('Invalid automatic tunnel setting');
            if (disposed) return {automatic, visible};
            if (enabled === automatic) {
                if (enabled && refresh && !pending) {
                    lastAutoCenter = null;lastAutoAt = -Infinity;
                    scheduleAutomaticScan();
                }
                return {automatic, visible};
            }
            automatic = enabled; if (!automatic) {cancelAutoTimer();publishAutomatic('hidden',0,true);}
            updateVisibility();
            if (automatic) {lastAutoCenter=null;lastAutoAt=-Infinity;publishAutomatic('waiting',0,true);scheduleAutomaticScan();}
            return {automatic, visible};
        }
        function set({routesVisible, explorationAllowed, opacity:nextOpacity = opacity} = {}) {
            if (typeof routesVisible !== 'boolean' || typeof explorationAllowed !== 'boolean')
                throw Error('Invalid tunnel settings');
            if(!Number.isFinite(nextOpacity)||nextOpacity<.2||nextOpacity>1)throw Error('Invalid tunnel opacity');
            if (disposed) return {};
            if (!routesVisible || !explorationAllowed) stop();
            manualVisible = routesVisible; allowed = explorationAllowed; opacity = nextOpacity;
            updateVisibility();
            draw();return {visible, automatic, explorationAllowed:allowed, count:items.length};
        }
        async function scanInternal({longitude,latitude,radiusMeters = 600,preferTagged = false,viewportBox = null,catalogueOnly=false} = {},signal) {
            if (disposed || (!visible&&!catalogueOnly)) throw Error('Enable tunnel routes first.');
            if (!isOnline() && !offlineIndex) throw Error('No bundled tunnel index and no online tunnel source.');
            const area = bounds(longitude, latitude, radiusMeters);
            const box = Array.isArray(viewportBox)&&viewportBox.length===4&&
                viewportBox.every(Number.isFinite)&&viewportBox[0]<viewportBox[2]&&
                viewportBox[1]<viewportBox[3]&&
                viewportBox[0]>=bounds(longitude,latitude,1500)[0]&&
                viewportBox[1]>=bounds(longitude,latitude,1500)[1]&&
                viewportBox[2]<=bounds(longitude,latitude,1500)[2]&&
                viewportBox[3]<=bounds(longitude,latitude,1500)[3] ? viewportBox : area;
            if (pending) throw Error('Tunnel request already running.');
            const cacheKey=cachedScanKey(box,preferTagged);
            const previous=cachedRoutes(cacheKey);
            if(previous){
                const cached=previous.data;
                items=cached.items;catalogueAvailable=catalogueOnly;itemsCenter={longitude,latitude};draw();onRoutes(items,{longitude,latitude});
                emit('infrastructure-scan-status',{count:items.length,incomplete:cached.incomplete});
                emit('tunnel-routes-loaded',{routes:cached.routes,incomplete:cached.incomplete});
                return {...cached.data,bbox:box,fromCache:true};
            }
            if (now() - lastRequestAt < 1500) throw Error('Please wait before requesting another area.');
            lastRequestAt = now(); pending = true;
            stop();
            const token = ++revision;
            requestController?.abort();
            const local = new AbortController(); requestController = local;
            const abort = () => local.abort();signal?.addEventListener('abort',abort,{once:true});
            // Timeouts MUST belong to individual requests. A single 12s
            // AbortController previously poisoned the backup endpoint and the
            // official fallback after the first slow Overpass request.
            async function fetchSource(url) {
                if(local.signal.aborted)throw Error('Tunnel request cancelled.');
                const child=new AbortController();let timedOut=false;
                const cancel=()=>child.abort();
                local.signal.addEventListener('abort',cancel,{once:true});
                const timer=setTimeout(()=>{timedOut=true;child.abort();},SOURCE_TIMEOUT_MS);
                try{
                    const response=await fetcher(url,{signal:child.signal});
                    return await limitedJson(response,child.signal);
                }catch(error){
                    if(local.signal.aborted)throw Error('Tunnel request cancelled.');
                    if(timedOut)throw Error(`Timeout after ${SOURCE_TIMEOUT_MS} ms`);
                    throw error;
                }finally{
                    clearTimeout(timer);
                    local.signal.removeEventListener('abort',cancel);
                }
            }
            try {
                const routes=[],sources=[],failed=[];
                let incomplete=false,localIndexReady=false,localSnapshot=null;
                // The prepared Swiss dataset is authoritative for local
                // discovery: do not contact Overpass/GeoAdmin on every camera
                // move. An empty local match is a legitimate empty viewport.
                if(offlineIndex){
                    try{
                        const localData=await offlineIndex.query(box);
                        if(token!==revision || disposed || local.signal.aborted)
                            throw Error('Tunnel request superseded.');
                        routes.push(...localData.routes);
                        sources.push(localData.source);
                        incomplete=localData.incomplete;
                        localIndexReady=true;
                        localSnapshot=localData.snapshotDateUtc;
                    }catch(error){
                        if(local.signal.aborted)throw Error('Tunnel request cancelled.');
                        failed.push(`Bundled offline index: ${String(error.message||error).slice(0,130)}`);
                        if(!isOnline())throw Error(`Offline tunnel catalogue unavailable: ${String(error.message||error)}`);
                    }
                }
                const requestOsm=async()=>{
                    if(!osmFallback)return;
                    if(now()<osmRetryAt){failed.push('Overpass backoff active');return;}
                    // Prefer directly filtered tagged ways for automatic viewport scans:
                    // GeoAdmin identify has a 200-feature ceiling before filtering.
                    for(const endpoint of [OSM_ENDPOINT,OSM_BACKUP_ENDPOINT]){
                        if(local.signal.aborted)throw Error('Tunnel request cancelled.');
                        try{
                            const decoded=parseOsm(await fetchSource(osmUrlFor(box,endpoint)));
                            routes.push(...decoded.routes);sources.push('OpenStreetMap (Overpass fallback)');
                            incomplete ||= decoded.incomplete;
                            osmFailures=0;osmRetryAt=-Infinity;return;
                        }catch(error){
                            if(local.signal.aborted)throw error;
                            failed.push(`${new URL(endpoint).host}: ${String(error.message||error).slice(0,100)}`);
                        }
                    }
                    osmRetryAt=now()+Math.min(300000,30000*2**Math.min(osmFailures++,4));
                };
                const requestOfficial=async()=>{
                    for(const transport of Object.keys(LAYERS)){
                        if(local.signal.aborted)throw Error('Tunnel request cancelled.');
                        try{
                            const decoded=parseIdentify(await fetchSource(urlFor(box,transport)),transport);
                            routes.push(...decoded.routes);sources.push(LAYERS[transport]);
                            incomplete ||= decoded.incomplete;
                        }catch(error){
                            if(local.signal.aborted)throw error;
                            failed.push(`${transport}: ${String(error.message||error).slice(0,100)}`);
                        }
                    }
                };
                if(!localIndexReady){
                    if(preferTagged){
                        await requestOsm();
                        if(!routes.length)await requestOfficial();
                    }else{
                        await requestOfficial();
                        if(!routes.length)await requestOsm();
                    }
                }
                if (token !== revision || disposed || local.signal.aborted) throw Error('Tunnel request superseded.');
                const stale=scanCache.get(cacheKey);
                if(!routes.length&&failed.length&&stale?.data.items?.length&&now()-stale.time<=30*60*1000){
                    items=stale.data.items;catalogueAvailable=catalogueOnly;itemsCenter={longitude,latitude};draw();onRoutes(items,{longitude,latitude});
                    emit('infrastructure-scan-status',{count:items.length,incomplete:true});
                    emit('tunnel-routes-loaded',{routes:stale.data.routes,incomplete:true});
                    return {...stale.data.data,bbox:box,incomplete:true,fromCache:true,stale:true,failedLayers:failed};
                }
                if (!sources.length) throw Error('Tunnel sources unavailable: '+
                    (failed.length ? failed.join('; ').slice(0,220) : 'no source responded'));
                incomplete ||= (!localIndexReady && failed.length > 0) ||
                    routes.length > MAX_FEATURES || (!localIndexReady && !routes.length);
                // Exact duplicate IDs are common when a provider retries. Never
                // render two meshes for the same way / axis segment.
                const ids=new Set();
                items=routes.filter(route=>{if(ids.has(route.id))return false;ids.add(route.id);return true;})
                    .slice(0,MAX_FEATURES);catalogueAvailable=catalogueOnly;itemsCenter={longitude,latitude};draw();
                onRoutes(items,{longitude,latitude});
                const data = {count:items.length, incomplete, queriedAtUtc:new Date().toISOString(),
                    sourceLayers:sources, failedLayers:localIndexReady?[]:failed, bbox:box,
                    localIndex:localIndexReady, snapshotDateUtc:localSnapshot,
                    routes:items.map(({coordinates,...details})=>({...details, vertexCount:coordinates.length}))};
                emit('infrastructure-scan-status',{count:items.length,incomplete});
                emit('tunnel-routes-loaded',{routes:data.routes,incomplete});
                storeRoutes(cacheKey,{items,routes:data.routes,incomplete,data});
                return data;
            } finally {
                signal?.removeEventListener('abort',abort);
                if (token === revision){
                    pending = false;requestController = null;
                    // A camera move during an active request should not leave
                    // the newly visible area permanently undiscovered.
                    if(rescanAfterPending){rescanAfterPending=false;lastAutoAt=-Infinity;scheduleAutomaticScan();}
                }
            }
        }
        function routeById(routeId) {
            if (typeof routeId !== 'string' || routeId.length > 150) throw Error('Invalid route selection');
            const found = items.find(r => r.id === routeId);
            if (!found || (!visible&&!catalogueAvailable)) throw Error('Selected tunnel route is not available in the current area.');
            return found;
        }
        function groundAt(lon,lat) {
            if (!isTerrainReady()) throw Error('Detailed terrain is unavailable for schematic exploration.');
            const height = scene.globe.getHeight(C.Cartographic.fromDegrees(lon,lat));
            if (!Number.isFinite(height)) throw Error('Terrain elevation missing at the selected route.');
            return height;
        }
        function viewPoint(position, next) {
            const lon = position[0], lat = position[1];
            const terrain = groundAt(lon,lat);
            const heading = Math.atan2((next[0]-lon)*Math.cos(lat*Math.PI/180),next[1]-lat);
            camera.setView({destination:C.Cartesian3.fromDegrees(lon,lat,terrain+6),
                orientation:{heading,pitch:0,roll:0}});
            scene.requestRender?.();
        }
        function focus({routeId, end = false}={}) {
            if (typeof end !== 'boolean') throw Error('Invalid endpoint');
            const route = routeById(routeId);
            stop();
            const position = end?route.coordinates.at(-1):route.coordinates[0];
            const target = end?route.coordinates.at(-2):route.coordinates[1];
            viewPoint(position,target);
            return {routeId:route.id, mode:'schematic-surface', portalVerified:false};
        }
        function explore({routeId} = {}) {
            if (!allowed) throw Error('Enable schematic tunnel exploration first.');
            const route = routeById(routeId);
            if (route.coordinates.length < 2 || route.coordinates.length > 512) throw Error('Unsupported route geometry.');
            stop();
            // Verify a terrain solution BEFORE switching camera modes.
            for (const point of [route.coordinates[0],route.coordinates.at(-1)]) groundAt(...point);
            const position = C.Cartesian3.clone(camera.position);
            const orientation = {heading:camera.heading,pitch:camera.pitch,roll:camera.roll};
            active = {position,orientation,start:now(),points:route.coordinates};
            emit('infrastructure-exploration-status',{active:true,
                message:'Schematic SURFACE trace only – NOT a traversable tunnel or surveyed portal.'});
            function update() {
                if (disposed || !active) return;
                const p=active,progress=Math.min(1,(now()-p.start)/15000),offset=progress*(p.points.length-1);
                const i=Math.min(p.points.length-2,Math.floor(offset)),t=offset-i;
                const a=p.points[i],b=p.points[i+1];
                const current=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
                try {viewPoint(current,b);}catch(err){stop(true,err.message);return;}
                if(progress>=1)stop();
            }
            removeFrame = scene.preRender.addEventListener(update);
            update();
            return {active:true,mode:'schematic-surface',durationSeconds:15};
        }
        function pick(entity) {
            if (!entity || typeof entity.id !== 'string' || !entity.id.startsWith('fpv-tunnel-')) return false;
            const route=items.find(r=>`fpv-tunnel-${r.id}`===entity.id);
            if(!route)return false;
            emit('infrastructure-selected',{id:route.id,name:route.name,kind:route.kind,transport:route.transport,
                datasetSource:route.source,sourceId:route.sourceId,portalsVerified:false,heightReference:'unavailable',
                generationAllowed:route.generationAllowed??true,widthMeters:route.widthMeters,heightMeters:route.heightMeters,profile:route.profile,
                attributes:route.dimensionSources??{}});
            return true;
        }
        return {set,setAutomatic,prefetchFlight,scan,focus,explore,stop,pick,setDiagnosticsEnabled,
            performanceDiagnostics:()=>scanMetrics?{...scanMetrics,loadedRoutes:items.length,cacheEntries:scanCache.size,pending:Number(pending)+Number(!!flightQuery)}:null,
            snapshot(){return {routes:items.map(r=>({...r,coordinates:r.coordinates.map(p=>[...p])})),
                center:itemsCenter && {...itemsCenter}};},
            geometry(routeId){const r=routeById(routeId);return {...r,
                coordinates:r.coordinates.map(pair=>[...pair])};},
            dispose(){if(disposed)return;cancelAutoTimer();removeMoveEnd?.();clear();disposed=true;},
            status(){return {visible,automatic,autoState,allowed,pending,count:items.length,exploring:!!active};}};
    }
    return {ENDPOINT,OSM_ENDPOINT,OSM_BACKUP_ENDPOINT,LAYERS,BOUNDS,category,bounds,urlFor,osmUrlFor,parseIdentify,parseOsm,create};
});
/* Bounded, explicitly SIMULATION-ONLY tunnel geometry. This is not
 * a surveyed tunnel, a clearance certificate, or permission to enter a site.
 * Kept in scene_environment.js to use the existing registered Flutter asset. */
(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports) module.exports.FPVTunnelFlythrough=api;
    else root.FPVTunnelFlythrough=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const R=6378137,DEG=Math.PI/180,MAX_SECTIONS=96,MAX_LENGTH=2200;
    const finite=Number.isFinite;
    const PROFILES=Object.freeze(['rectangular','vaulted','circular']);
    const GALLERY_PROFILES=Object.freeze(['gallery-left','gallery-right']);
    const isGallery=model=>GALLERY_PROFILES.includes(model?.profile);
    // Round bore with a flat road invert at one quarter of the full diameter.
    // Width is the full bore width; height is road-to-crown clearance. Equal
    // radii (height = .75 * width) yield a circle, otherwise an ellipse.
    // Sixteen arc facets include both spring points and the crown exactly.
    // Local positive lateral is LEFT along the ordered section axis.
    function circularSection(half,height,bottom=0){
        const radiusY=(height-bottom)/1.5,center=bottom+radiusY*.5;
        const arc=j=>{const theta=-Math.PI/6+j*Math.PI/12;
            return [half*Math.cos(theta),center+radiusY*Math.sin(theta)];};
        const right=arc(0),left=arc(16);
        right[1]=left[1]=bottom;
        return [left,right,...Array.from({length:15},(_,j)=>arc(j+1))];
    }
    function inConvexSection(vertices,side,up,margin=0,ignoreFloor=false){
        return vertices.every((a,i)=>{
            if(ignoreFloor&&i===0)return true;
            const b=vertices[(i+1)%vertices.length],dx=b[0]-a[0],dy=b[1]-a[1];
            return dx*(up-a[1])-dy*(side-a[0])>=margin*Math.hypot(dx,dy)-1e-8;
        });
    }
    function circularContains(half,height,side,up,margin=0,ignoreFloor=false){
        return inConvexSection(circularSection(half,height),side,up,margin,ignoreFloor);
    }
    // Shared draw/physics face selection. A gallery side is defined relative
    // to the explicit ordered axis, never guessed from terrain or OSM tags.
    const hasFace=(model,face)=>!(model.profile==='gallery-left'&&face===1||model.profile==='gallery-right'&&face===3);
    const clipShape=model=>model.profile==='circular'?'circular':model.profile==='vaulted'?'vaulted':'rectangular';
    const xy=(point,origin)=>({x:(point.longitude-origin.longitude)*DEG*R*Math.cos(origin.latitude*DEG),
        y:(point.latitude-origin.latitude)*DEG*R});
    function length(a,b){const p=xy(b,a);return Math.hypot(p.x,p.y);}
    // A mapped tunnel is often split into ways at a change of lining or
    // covered-gallery tag. Fit one road grade through a continuous source path;
    // fitting each way independently would turn their shared node into two
    // elevated portals. Only exact, unambiguous endpoint connections qualify.
    function joinConnectedRoutes(entries){
        const ordered=entries.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        const generic=name=>!name||/^(?:road|railway|rail) (?:tunnel|underpass)$/i.test(name);
        const point=p=>({longitude:p[0],latitude:p[1]});
        const ends=[];
        for(let i=0;i<ordered.length;i++){
            const route=ordered[i].route,coordinates=route?.coordinates;
            if(!Array.isArray(coordinates)||coordinates.length<2||!coordinates.every(p=>
                Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(finite)))continue;
            for(const end of [0,1]){
                const p=end?coordinates.at(-1):coordinates[0];
                let inward=null;
                for(let j=1;j<coordinates.length;j++){
                    const q=coordinates[end?coordinates.length-1-j:j];
                    const delta=xy(point(q),point(p));
                    if(Math.hypot(delta.x,delta.y)>.5){inward=delta;break;}
                }
                if(inward)ends.push({i,end,p,inward,route,key:`${i}:${end}`,neighbors:[]});
            }
        }
        // Inspect all coincident endpoints before checking names/directions so
        // a fork never acquires an arbitrary connection based on input order.
        for(let i=0;i<ends.length;i++)for(let j=i+1;j<ends.length;j++){
            const a=ends[i],b=ends[j];
            if(a.i!==b.i&&length(point(a.p),point(b.p))<=.15){
                a.neighbors.push(b);b.neighbors.push(a);
            }
        }
        const links=new Map();
        // At a true T node the two unambiguously straight-through source ways
        // are still one receiving bore. A duplicate/parallel fork has two
        // equally plausible continuations and deliberately remains unjoined.
        const cosine=(a,b)=>(a.inward.x*b.inward.x+a.inward.y*b.inward.y)/
            (Math.hypot(a.inward.x,a.inward.y)*Math.hypot(b.inward.x,b.inward.y));
        const throughNeighbor=a=>{
            if(a.neighbors.length===1)return a.neighbors[0];
            const sorted=a.neighbors.slice().sort((b,c)=>cosine(a,b)-cosine(a,c));
            return sorted.length>1&&cosine(a,sorted[0])<-.965&&cosine(a,sorted[1])>-.85?sorted[0]:null;
        };
        for(const a of ends){
            const b=throughNeighbor(a);
            if(!b)continue;
            const ar=a.route,br=b.route;
            if(throughNeighbor(b)!==a||ar.transport!==br.transport||
                !['tunnel','underpass'].includes(ar.kind)||!['tunnel','underpass'].includes(br.kind)||
                (ar.profile&&br.profile&&ar.profile!==br.profile)||
                ar.nonMotorized!==br.nonMotorized||
                (ar.source&&br.source&&ar.source!==br.source)||
                (!generic(ar.name)&&!generic(br.name)&&ar.name!==br.name)||
                ar.roadApproaches?.[a.end]||br.roadApproaches?.[b.end])continue;
            if(['layer','level'].some(key=>ar[key]!==undefined&&br[key]!==undefined&&ar[key]!==br[key]))continue;
            if(finite(a.p[2])&&finite(b.p[2])&&Math.abs(a.p[2]-b.p[2])>1)continue;
            if(cosine(a,b)>-.7)continue; // opposite inward tangents, within 45 degrees
            links.set(a.key,b);
        }
        const used=new Set(),result=[];let joined=0;
        for(const start of ends){
            if(used.has(start.i)||links.has(start.key))continue;
            const chain=[];let current=start;
            while(current&&!used.has(current.i)){
                used.add(current.i);chain.push(current);
                current=links.get(`${current.i}:${1-current.end}`);
            }
            if(chain.length===1){result.push(ordered[start.i]);continue;}
            const coordinates=[],coveredIntervals=[],dimensionIntervals=[];let distance=0;
            for(const end of chain){
                const route=ordered[end.i].route;
                const path=end.end?route.coordinates.slice().reverse():route.coordinates;
                const begin=distance;
                for(let i=0;i<path.length;i++){
                    if(i===0&&coordinates.length)continue;
                    if(coordinates.length)distance+=length(point(coordinates.at(-1)),point(path[i]));
                    // Retain an explicitly supplied vertical separation for
                    // subsequent branch topology checks; joining two source
                    // fragments must not turn known heights into missing data.
                    coordinates.push(path[i].slice(0,3));
                }
                dimensionIntervals.push({start:begin,end:distance,widthMeters:route.widthMeters??6,
                    heightMeters:route.heightMeters??5,dimensionSources:route.dimensionSources??null});
                const previous=coveredIntervals.at(-1);
                if(previous?.kind===route.kind)previous.end=distance;
                else coveredIntervals.push({start:begin,end:distance,kind:route.kind});
            }
            const first=chain[0],last=chain.at(-1),firstRoute=ordered[first.i].route,
                lastRoute=ordered[last.i].route,lastEnd=1-last.end;
            const ids=chain.flatMap(end=>ordered[end.i].route.mergedRouteIds||[ordered[end.i].id]).sort();
            const identity=`joined:${ids.join('+')}`;
            const route={...firstRoute,id:identity,coordinates,coveredIntervals,
                kind:chain.some(end=>end.route.kind==='tunnel')?'tunnel':'underpass',
                name:chain.map(end=>end.route.name).find(name=>!generic(name))||firstRoute.name,
                sourceId:chain.map(end=>end.route.sourceId||ordered[end.i].id).join('|'),
                mergedRouteIds:ids,
                widthMeters:Math.max(...chain.map(end=>end.route.widthMeters||6)),
                heightMeters:Math.max(...chain.map(end=>end.route.heightMeters||5)),
                dimensionIntervals:chain.some(end=>end.route.dimensionSources)?dimensionIntervals:undefined,
                nonMotorized:chain.every(end=>end.route.nonMotorized===true),
                explicitlySubsurface:chain.every(end=>end.route.explicitlySubsurface===true),
                legacyAttributesMissing:chain.some(end=>end.route.legacyAttributesMissing===true),
                roadApproaches:[firstRoute.roadApproaches?.[first.end]||null,
                    lastRoute.roadApproaches?.[lastEnd]||null],
                roadApproachKinds:[firstRoute.roadApproachKinds?.[first.end]||null,
                    lastRoute.roadApproachKinds?.[lastEnd]||null]};
            result.push({id:identity,key:identity,route,
                sourceRoutes:chain.flatMap(end=>ordered[end.i].sourceRoutes||[ordered[end.i].route])});
            joined+=chain.length-1;
        }
        // Closed loops and invalid inputs are retained independently; no
        // unsupported portal location is invented to break a cycle.
        for(let i=0;i<ordered.length;i++)if(!used.has(i))result.push(ordered[i]);
        return {entries:result,joined};
    }
    // An underground branch can terminate on the INTERIOR of another way.
    // It is a topological node, not a surface portal. Keep the receiving way's
    // independent road grade: a short branch must not raise a whole tunnel to
    // the terrain elevation above this shared node.
    function connectTunnelJunctions(entries){
        const point=p=>({longitude:p[0],latitude:p[1]});
        const valid=route=>Array.isArray(route?.coordinates)&&route.coordinates.length>=2&&
            route.coordinates.every(p=>Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(finite));
        const copies=entries.map(entry=>({...entry,route:{...entry.route,
            portalEnds:[0,1].map(end=>entry.route.junctionEndpoints?.[end]?true:entry.route.portalEnds?.[end]!==false),
            junctionEndpoints:[null,null],junctions:[]}}));
        const compatible=(a,b)=>a.transport===b.transport&&
            ['tunnel','underpass'].includes(a.kind)&&['tunnel','underpass'].includes(b.kind)&&
            !(a.source&&b.source&&a.source!==b.source)&&
            !['layer','level'].some(key=>a[key]!=null&&b[key]!=null&&String(a[key])!==String(b[key]));
        let connected=0;
        for(const branch of copies){
            if(!valid(branch.route))continue;
            const path=branch.route.coordinates;
            for(const end of [0,1]){
                if(branch.route.roadApproaches?.[end]||branch.route.portalEnds[end]===false)continue;
                const p=path[end?path.length-1:0],next=path[end?path.length-2:1];
                const inward=xy(point(next),point(p)),norm=Math.hypot(inward.x,inward.y);
                if(norm<.5)continue;
                const matches=[];
                for(const receiver of copies){
                    if(receiver===branch||!valid(receiver.route)||!compatible(branch.route,receiver.route))continue;
                    const axis=receiver.route.coordinates;
                    let travelled=0,best=null;
                    for(let i=1;i<axis.length;i++){
                        const a=xy(point(axis[i-1]),point(p)),b=xy(point(axis[i]),point(p));
                        const dx=b.x-a.x,dy=b.y-a.y,span=Math.hypot(dx,dy);
                        if(span<.001)continue;
                        const t=-(a.x*dx+a.y*dy)/(span*span),at=travelled+t*span;
                        const gap=Math.hypot(a.x+t*dx,a.y+t*dy);
                        const z=finite(axis[i-1][2])&&finite(axis[i][2])?
                            axis[i-1][2]+t*(axis[i][2]-axis[i-1][2]):null;
                        // A 15 cm map-node tolerance cannot absorb a neighbouring
                        // bore or an open-road gap. Parallel overlapping ways do
                        // not establish an underground turn into another bore.
                        if(t>=-1e-7&&t<=1+1e-7&&gap<=.15&&
                            Math.abs((inward.x*dy-inward.y*dx)/(norm*span))>.12&&
                            !(finite(p[2])&&finite(z)&&Math.abs(p[2]-z)>1)&&
                            (!best||gap<best.gap))best={gap,distanceMeters:at};
                        travelled+=span;
                    }
                    if(best&&best.distanceMeters>.5&&best.distanceMeters<travelled-.5)
                        matches.push({receiver,...best});
                }
                // Multiple overlapping axes are ambiguous (e.g. stacked roads).
                // Do not pick a receiving level based on source ordering.
                if(matches.length!==1)continue;
                const {receiver,distanceMeters}=matches[0];
                const junction={longitude:p[0],latitude:p[1],distanceMeters,
                    branchRouteId:branch.id,branchEnd:end,widthMeters:branch.route.widthMeters||6,
                    branchDirection:{x:inward.x/norm,y:inward.y/norm}};
                branch.route.junctionEndpoints[end]={routeId:receiver.id,
                    longitude:p[0],latitude:p[1],distanceMeters};
                branch.route.portalEnds[end]=false;
                receiver.route.junctions.push(junction);connected++;
            }
        }
        // Receivers must be prepared before their dependent branches, including
        // when the branch is closer to the camera and terrain batches are small.
        const byId=new Map(copies.map(entry=>[entry.id,entry])),ordered=[],seen=new Set(),active=new Set();
        const visit=entry=>{
            if(seen.has(entry.id)||active.has(entry.id))return;
            active.add(entry.id);
            for(const node of entry.route.junctionEndpoints)if(node&&byId.has(node.routeId))visit(byId.get(node.routeId));
            active.delete(entry.id);seen.add(entry.id);ordered.push(entry);
        };
        copies.forEach(visit);
        return {entries:ordered,connected};
    }
    // Pair only nearly coextensive carriageways. OSM may represent each
    // direction by a separate way, but independent bores must stay separate.
    // This never modifies the original offline centreline source data.
    function mergeParallelRoutes(entries){
        // Stable ordering is important: the same two OSM carriageways must
        // retain the same mesh identity after a viewport/tile refresh.
        entries=entries.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        const used=new Set(),result=[];let merged=0;
        const cache=new WeakMap();
        const geometry=route=>{
            if(cache.has(route))return cache.get(route);
            const coordinates=route.coordinates;
            if(!Array.isArray(coordinates)||coordinates.length<2)return null;
            const cumulative=[0];
            for(let i=1;i<coordinates.length;i++){
                const a={longitude:coordinates[i-1][0],latitude:coordinates[i-1][1]},
                    b={longitude:coordinates[i][0],latitude:coordinates[i][1]};
                cumulative.push(cumulative.at(-1)+length(a,b));
            }
            if(cumulative.at(-1)<12)return null;
            const at=t=>{
                const distance=t*cumulative.at(-1);let i=0;
                while(i<cumulative.length-2&&cumulative[i+1]<distance)i++;
                const fraction=(distance-cumulative[i])/(cumulative[i+1]-cumulative[i]||1);
                return coordinates[i].map((v,k)=>v+(coordinates[i+1][k]-v)*fraction);
            };
            const result={length:cumulative.at(-1),at};cache.set(route,result);return result;
        };
        const metres=(p,q)=>xy({longitude:q[0],latitude:q[1]},
            {longitude:p[0],latitude:p[1]});
        const generic=name=>!name||/^(?:road|railway|rail) (?:tunnel|underpass)$/i.test(name);
        const validApproach=path=>Array.isArray(path)&&path.length===5&&path.every(p=>
            Array.isArray(p)&&p.length===2&&p.every(finite));
        const pair=(a,b)=>{
            // Do not replace actual tagged cross-sections by a guessed shared bore.
            if(a.route.dimensionSources||b.route.dimensionSources||a.route.dimensionIntervals||b.route.dimensionIntervals)return null;
            if(a.route.junctions?.length||b.route.junctions?.length||
                a.route.junctionEndpoints?.some(Boolean)||b.route.junctionEndpoints?.some(Boolean))return null;
            if(a.route.kind!==b.route.kind||a.route.transport!=='road'||b.route.transport!=='road')return null;
            const nameA=a.route.name,nameB=b.route.name;
            if(nameA&&nameB&&nameA!==nameB&&!(generic(nameA)&&generic(nameB)))return null;
            const ag=geometry(a.route),bg=geometry(b.route);
            if(!ag||!bg||Math.abs(ag.length-bg.length)>Math.max(20,Math.max(ag.length,bg.length)*.26))return null;
            const direction=metres(ag.at(0),ag.at(1)),norm=Math.hypot(direction.x,direction.y);
            if(norm<12)return null;
            const ab=metres(bg.at(0),bg.at(1)),bn=Math.hypot(ab.x,ab.y);
            if(bn<12||Math.abs((direction.x*ab.x+direction.y*ab.y)/(norm*bn))<.97)return null;
            const reversed=direction.x*ab.x+direction.y*ab.y<0;
            for(const end of [0,1]){
                const bEnd=reversed?1-end:end;
                const aRoad=a.route.roadApproaches?.[end],bRoad=b.route.roadApproaches?.[bEnd];
                if((aRoad!=null&&!validApproach(aRoad))||(bRoad!=null&&!validApproach(bRoad)))return null;
                // A bridge deck and a terrain road can be vertically separate
                // even when their 2D ways run alongside each other.
                if(aRoad&&bRoad&&(a.route.roadApproachKinds?.[end]||'road')!==
                    (b.route.roadApproachKinds?.[bEnd]||'road'))return null;
            }
            const offsets=[],alongOffsets=[];
            // OSM often starts the two directional ways several metres apart
            // along the road. Allow that displacement only when the actual
            // longitudinal overlap remains substantial (no merging at junctions).
            const maxAlong=Math.min(22,Math.min(ag.length,bg.length)*.24);
            for(const t of [0,.2,.4,.6,.8,1]){
                const delta=metres(ag.at(t),bg.at(reversed?1-t:t));
                const along=(delta.x*direction.x+delta.y*direction.y)/norm;
                const lateral=(direction.x*delta.y-direction.y*delta.x)/norm;
                if(Math.abs(along)>maxAlong||Math.abs(lateral)<1.2||Math.abs(lateral)>7.5)return null;
                offsets.push(lateral);alongOffsets.push(along);
            }
            if(Math.min(...offsets)*Math.max(...offsets)<=0||
                Math.max(...offsets)-Math.min(...offsets)>2.4||
                Math.abs(alongOffsets[0]-alongOffsets.at(-1))>maxAlong)return null;
            const separation=offsets.reduce((sum,v)=>sum+Math.abs(v),0)/offsets.length;
            return {ag,bg,reversed,separation};
        };
        for(let i=0;i<entries.length;i++){
            if(used.has(i))continue;
            let best=null;
            for(let j=i+1;j<entries.length;j++){
                if(used.has(j))continue;
                const found=pair(entries[i],entries[j]);
                if(found&&(!best||found.separation<best.details.separation))best={j,details:found};
            }
            if(!best){result.push(entries[i]);continue;}
            const a=entries[i],b=entries[best.j],{ag,bg,reversed,separation}=best.details;
            const count=Math.min(MAX_SECTIONS,Math.max(4,a.route.coordinates.length,b.route.coordinates.length));
            const coordinates=Array.from({length:count},(_,k)=>{
                const t=k/(count-1),p=ag.at(t),q=bg.at(reversed?1-t:t);
                return [(p[0]+q[0])/2,(p[1]+q[1])/2];
            });
            const identity=`merged:${a.id}+${b.id}`;
            const widthMeters=Math.min(15,Math.max(6,separation+6));
            const roadApproaches=[],roadApproachKinds=[];
            for(const end of [0,1]){
                const bEnd=reversed?1-end:end;
                const owner=validApproach(a.route.roadApproaches?.[end])?a.route:b.route;
                const ownerEnd=owner===a.route?end:bEnd;
                roadApproaches.push(owner.roadApproaches?.[ownerEnd]||null);
                roadApproachKinds.push(owner.roadApproachKinds?.[ownerEnd]||null);
            }
            const route={...a.route,id:identity,sourceId:`${a.route.sourceId}|${b.route.sourceId}`,
                coordinates,widthMeters,roadApproaches,roadApproachKinds,
                mergedRouteIds:[...(a.route.mergedRouteIds||[a.id]),
                    ...(b.route.mergedRouteIds||[b.id])],
                partial:Boolean(a.route.partial||b.route.partial)};
            result.push({id:identity,key:`${identity}:${count}:${coordinates[0].join(',')}:`+
                coordinates.at(-1).join(','),route,
                fullSourceRoute:a.fullSourceRoute,
                sourceRoutes:[...(a.sourceRoutes||[]),...(b.sourceRoutes||[])]});
            used.add(best.j);merged++;
        }
        return {entries:result,merged};
    }
    function validateSections(sections){
        if(!Array.isArray(sections)||sections.length<2||sections.length>MAX_SECTIONS)
            throw Error('Tunnel model requires 2–96 cross sections.');
        let distance=0;
        return sections.map((s,i)=>{
            if(!s||![s.longitude,s.latitude,s.floorMetersWgs84,s.widthMeters,s.heightMeters].every(finite)
                ||s.longitude<5.8||s.longitude>10.7||s.latitude<45.6||s.latitude>47.9
                ||s.floorMetersWgs84 < -500||s.floorMetersWgs84>9000
                ||s.widthMeters<1.5||s.widthMeters>15||s.heightMeters<1.5||s.heightMeters>12)
                throw Error('Invalid tunnel cross section, bounds or elevation reference.');
            if(i){const step=length(sections[i-1],s);if(step<.5||step>200)throw Error('Unusable tunnel segment length.');
                distance+=step;if(distance>MAX_LENGTH)throw Error('Tunnel exceeds bounded length.');}
            return {longitude:s.longitude,latitude:s.latitude,floorMetersWgs84:s.floorMetersWgs84,
                widthMeters:s.widthMeters,heightMeters:s.heightMeters};
        });
    }
    function procedural(route,groundHeights,{widthMeters=route?.widthMeters??6,heightMeters=route?.heightMeters??5,profile=route?.profile??'rectangular',
        portalApproachHeights=[],globalEndpointHeights=[],portalContextHeights=[],junctionEndpointHeights=[]}={}){
        if(route?.generationAllowed===false)throw Error(`Tunnel generation excluded: ${route.exclusionReason??'not a closed bore'}`);
        if(!PROFILES.includes(profile))throw Error('Unsupported tunnel cross-section profile.');
        if(!route||!Array.isArray(route.coordinates)||route.coordinates.length<2||
            route.coordinates.length>MAX_SECTIONS||!Array.isArray(groundHeights)||
            route.coordinates.length!==groundHeights.length)throw Error('Unsupported tunnel centerline or terrain profile.');
        if(![widthMeters,heightMeters].every(finite)||widthMeters<1.5||widthMeters>15||heightMeters<1.5||heightMeters>12)
            throw Error('Simulation dimensions must be within 1.5–15 m width and 1.5–12 m height.');
        const pts=route.coordinates.map((p,i)=>{
            if(!Array.isArray(p)||p.length<2||![p[0],p[1],groundHeights[i]].every(finite))
                throw Error('Terrain data missing – no simulated tunnel created.');
            return {longitude:p[0],latitude:p[1],terrain:groundHeights[i]};
        });
        const distances=[0];for(let i=1;i<pts.length;i++)distances.push(distances[i-1]+length(pts[i-1],pts[i]));
        const total=distances.at(-1);
        // Serial tunnel/gallery ways share one road grade, while their cover
        // requirements still follow the original source intervals. A gallery
        // may be exposed at the side; its roof must not force the adjoining
        // genuine tunnel above the ground (or be forced underground itself).
        const coveredIntervals=Array.isArray(route.coveredIntervals)?route.coveredIntervals.filter(interval=>
            interval&&finite(interval.start)&&finite(interval.end)&&interval.end>interval.start&&
            ['tunnel','underpass'].includes(interval.kind)):[];
        const sourceDistance=i=>distances[i]+(route.profileStartDistance||0);
        const dimensionIntervals=Array.isArray(route.dimensionIntervals)?route.dimensionIntervals:[];
        if(dimensionIntervals.length>160||dimensionIntervals.some(d=>!d||!finite(d.start)||!finite(d.end)||d.end<=d.start||
            !finite(d.widthMeters)||d.widthMeters<1.5||d.widthMeters>15||!finite(d.heightMeters)||d.heightMeters<1.5||d.heightMeters>12))
            throw Error('Invalid source cross-section intervals');
        const sizes=pts.map((_,i)=>{
            const d=sourceDistance(i),matches=dimensionIntervals.filter(v=>d>=v.start-.05&&d<=v.end+.05);
            // A boundary shared by two differently sized ways has a narrow
            // transition station; neighboring stations taper to/from it.
            return {widthMeters:matches.length?Math.min(...matches.map(v=>v.widthMeters)):widthMeters,
                heightMeters:matches.length?Math.min(...matches.map(v=>v.heightMeters)):heightMeters};
        });
        const heightAt=i=>sizes[i].heightMeters;
        const intervalAt=i=>coveredIntervals.find(interval=>interval.kind==='tunnel'&&
            sourceDistance(i)>=interval.start-.01&&sourceDistance(i)<=interval.end+.01)||
            coveredIntervals.find(interval=>sourceDistance(i)>=interval.start-.01&&
                sourceDistance(i)<=interval.end+.01);
        const kindAt=i=>intervalAt(i)?.kind||route.kind;
        const endDistanceAt=i=>{
            const interval=intervalAt(i);
            return interval?Math.max(0,Math.min(sourceDistance(i)-interval.start,
                interval.end-sourceDistance(i))):Math.min(distances[i],total-distances[i]);
        };
        // OSM tunnel axes carry no measured road level. Prefer the five
        // elevations 4, 8, 12, 16, 20 metres along a *connected approach road*
        // when the offline index provides that geometry. The robust line fit
        // extrapolates road grade to the actual portal, rejecting isolated
        // terrain-tile spikes. These are globe TERRAIN heights, not Cesium
        // scene.sampleHeight (which could sample a roof or 3D tileset).
        const approach=Array.isArray(portalApproachHeights)?portalApproachHeights:[];
        const fivePointRoadFit=samples=>{
            if(!Array.isArray(samples)||samples.length!==5)return null;
            const values=samples.map((height,i)=>({x:4*(i+1),height})).filter(p=>finite(p.height));
            if(values.length<3)return null;
            let best=null;const candidates=[];
            for(let i=0;i<values.length;i++)for(let j=i+1;j<values.length;j++){
                const slope=(values[j].height-values[i].height)/(values[j].x-values[i].x);
                if(Math.abs(slope)>.24)continue;
                const intercept=values[i].height-slope*values[i].x;
                const kept=values.filter(p=>Math.abs(p.height-(intercept+slope*p.x))<=1.1);
                const residual=kept.reduce((n,p)=>n+Math.abs(p.height-(intercept+slope*p.x)),0);
                if(kept.length>=2)candidates.push({kept,intercept});
                if(kept.length>=3&&(!best||kept.length>best.kept.length||
                    (kept.length===best.kept.length&&residual<best.residual)))
                    best={kept,residual,intercept};
            }
            if(!best)return null;
            // Two coherent levels can be a cliff cell over the road, not
            // random noise. Three near cliff samples must not outvote two
            // outer road samples and place a portal on top of the cliff.
            // Wait for consistent terrain instead of choosing either deck.
            if(best.kept.length===3&&candidates.some(candidate=>
                candidate.kept.length>=2&&candidate.kept.every(p=>!best.kept.includes(p))&&
                Math.abs(candidate.intercept-best.intercept)>4))return null;
            const points=best.kept,n=points.length,avgX=points.reduce((a,p)=>a+p.x,0)/n,
                avgH=points.reduce((a,p)=>a+p.height,0)/n;
            const den=points.reduce((a,p)=>a+(p.x-avgX)**2,0);
            const slope=den?points.reduce((a,p)=>a+(p.x-avgX)*(p.height-avgH),0)/den:0;
            if(Math.abs(slope)>.24)return null;
            const floor=avgH-slope*avgX;
            return finite(floor)?{floor,grade:slope===0?0:-slope,samples:points.map(p=>({
                distanceMeters:p.x,heightMetersWgs84:p.height}))}:null;
        };
        const legacyAnchor=(terrain,near,far)=>{
            if(finite(near)&&finite(far)&&Math.abs(near-far)<=2.5){
                const road=.75*near+.25*far;
                if(road<terrain-2&&terrain-road<=30)return road;
            }
            const candidates=[near,far].filter(h=>finite(h)&&Math.abs(h-terrain)<=6);
            if(!candidates.length)return terrain;
            if(candidates.length===1)return candidates[0];
            if(Math.abs(candidates[0]-candidates[1])>2)
                return candidates.reduce((best,h)=>Math.abs(h-terrain)<Math.abs(best-terrain)?h:best);
            return .7*candidates[0]+.3*candidates[1];
        };
        const group=(values,end)=>values.length>=10?values.slice(end*5,end*5+5):
            values.slice(end*2,end*2+2);
        const connectedRoad=end=>Array.isArray(route.roadApproaches?.[end])&&
            route.roadApproaches[end].length===5&&
            (route.roadApproachKinds?.[end]!=='bridge'||
                route.bridgeDeckSampled?.[end]===true);
        const anchor=(terrain,samples,connected,bridge=false)=>{
            const fit=fivePointRoadFit(samples),extrapolated=fit?.floor;
            // A straight tangent outside the tunnel is not evidence for the
            // actual road course. Its limited correction stays an estimate;
            // connected OSM road geometry establishes the actual approach.
            // A coherent connected road is better elevation evidence than
            // the raster cell at the mouth, which may describe either the
            // cliff above it or the ravine below it. An arbitrary height
            // difference limit must not silently restore that wrong cell.
            const plausible=connected||
                (extrapolated<=terrain+2&&terrain-extrapolated<=30);
            if(finite(extrapolated)&&plausible)
                return {floor:extrapolated,method:bridge?'connected-bridge-surface':
                    connected?'connected-road-grade':'tangent-grade-estimate',
                    approachProfile:connected?fit:null};
            if(samples.length===5){
                if(connected)throw Error('Connected approach road elevation is inconsistent; tunnel portal deferred.');
                // Never bypass a rejected five-point check with only its
                // first two samples: both can belong to the same cliff tile.
                return {floor:terrain,method:'terrain-fallback'};
            }
            return {floor:legacyAnchor(terrain,samples[0],samples[1]),method:'terrain-fallback'};
        };
        const portalInset=.1,cover=.65;
        const endpointAnchor=(terrain,samples,end,connected,bridge)=>{
            if(route.junctionEndpoints?.[end]){
                const floor=junctionEndpointHeights[end];
                if(!finite(floor))throw Error('Receiving tunnel elevation unavailable; underground junction deferred.');
                return {floor:floor+portalInset,method:'underground-junction'};
            }
            return anchor(terrain,samples,connected,bridge);
        };
        let firstAnchor=endpointAnchor(pts[0].terrain,group(approach,0),0,
            connectedRoad(0)&&route.portalEnds?.[0]!==false,
            route.roadApproachKinds?.[0]==='bridge'&&route.bridgeDeckSampled?.[0]===true);
        let lastAnchor=endpointAnchor(pts.at(-1).terrain,group(approach,1),1,
            connectedRoad(1)&&route.portalEnds?.[1]!==false,
            route.roadApproachKinds?.[1]==='bridge'&&route.bridgeDeckSampled?.[1]===true);
        let firstFloor=firstAnchor.floor-portalInset;
        let lastFloor=lastAnchor.floor-portalInset;
        // Viewport windows are NOT real tunnel portals. When a long OSM way
        // is cropped around the camera, anchor its grade at the ORIGINAL way
        // ends rather than draping synthetic cropped 'portals' on the mountaintop.
        if(route.partial&&route.profileTotalDistance>total){
            if(!Array.isArray(globalEndpointHeights)||globalEndpointHeights.length<2||
                !globalEndpointHeights.slice(0,2).every(finite))
                throw Error('Original tunnel endpoint elevations unavailable; cropped tunnel deferred.');
            const [rawStart,rawEnd]=globalEndpointHeights;
            const originalApproach=globalEndpointHeights.length>=12?
                globalEndpointHeights.slice(2,12):globalEndpointHeights.slice(2,6);
            const startAnchor=endpointAnchor(rawStart,group(originalApproach,0),0,connectedRoad(0),
                route.roadApproachKinds?.[0]==='bridge'&&route.bridgeDeckSampled?.[0]===true);
            const endAnchor=endpointAnchor(rawEnd,group(originalApproach,1),1,connectedRoad(1),
                route.roadApproachKinds?.[1]==='bridge'&&route.bridgeDeckSampled?.[1]===true);
            const start=startAnchor.floor,end=endAnchor.floor;
            firstAnchor=startAnchor;lastAnchor=endAnchor;
            const full=route.profileTotalDistance;
            const grade=(end-start)/full;
            if(Math.abs(grade)>.25)throw Error('Original tunnel way has implausible endpoint grade.');
            firstFloor=start+grade*route.profileStartDistance-portalInset;
            lastFloor=firstFloor+grade*total;
        }
        if(Math.abs(lastFloor-firstFloor)>Math.max(8,total*.25))
            throw Error('Tunnel endpoint elevations imply an implausible schematic grade.');
        const base=distances.map(d=>firstFloor+(lastFloor-firstFloor)*d/total);
        // A covered road/underpass is not an elevated viaduct. The published
        // 2D way alone cannot justify a floating slab many metres above the
        // sampled ground; avoid drawing one when there is no viable grade.
        if(pts.some((p,i)=>kindAt(i)==='underpass'&&i>0&&i<pts.length-1&&
            base[i]-p.terrain>4))
            throw Error('Covered route appears elevated above the terrain.');
        // A roof that protrudes through the ground is not an underground
        // tunnel. Limit inward corrections by an approximate road grade;
        // reject impossible hill/valley profiles instead of drawing sky tubes.
        const subsurfaceAt=i=>kindAt(i)==='tunnel'&&
            ((intervalAt(i)?intervalAt(i).end-intervalAt(i).start:total)>=45||route.transport==='railway');
        const subsurface=pts.some((_,i)=>subsurfaceAt(i));
        // Older offline indices discarded road type and covered tags. For a
        // short ambiguous legacy route, or a non-motorized way without explicit
        // subsurface evidence, require natural cover above the approach grade.
        // Do not create a building passage by artificially lowering its floor.
        if(route.kind==='tunnel'&&!route.explicitlySubsurface&&
            (route.nonMotorized||(route.legacyAttributesMissing||route.dimensionSources&&route.transport==='road')&&total<45)&&
            !pts.some((p,i)=>i>0&&i<pts.length-1&&p.terrain-base[i]>=heightAt(i)+.65))
            throw Error('Above-ground or unqualified passage excluded: no natural terrain cover');
        const terrainError=(message,indices)=>{
            const error=Error(message);
            error.code='TUNNEL_TERRAIN_ELEVATION_CONFLICT';
            // These exact source samples can be rechecked against the detailed
            // terrain provider. Do not silently substitute guessed elevations.
            error.suspects=indices.map(i=>({index:i,floor:base[i],widthMeters:sizes[i].widthMeters,heightMeters:sizes[i].heightMeters}));
            return error;
        };
        const coveredBeyondBridge=[0,1].map(end=>pts.some((p,j)=>j>0&&
            j<pts.length-1&&subsurfaceAt(j)&&
            (end===0?distances[j]:total-distances[j])>32&&
            p.terrain-base[j]>=heightAt(j)+cover+1));
        // Where a native bridge surface was actually sampled on the connected
        // approach, the first metres inside the portal may still lie over the
        // ravine beneath the deck. This is NOT evidence for a floating bore
        // farther into the mountain or at a synthetic viewport endpoint.
        const bridgeTransitionAt=i=>{
            if(i===0||i===pts.length-1||route.transport==='railway'||!subsurfaceAt(i))return false;
            const end=distances[i]<=total-distances[i]?0:1;
            const fromPortal=end===0?distances[i]:total-distances[i];
            if(fromPortal>32||route.portalEnds?.[end]===false||
                route.roadApproachKinds?.[end]!=='bridge'||route.bridgeDeckSampled?.[end]!==true||
                [firstAnchor,lastAnchor][end].method!=='connected-bridge-surface')return false;
            // The remaining centreline must visibly enter covered ground;
            // otherwise this is merely a 2D road line crossing a valley.
            return coveredBeyondBridge[end];
        };
        const bridgeTransitions=new Set(pts.map((p,i)=>base[i]-p.terrain>0&&bridgeTransitionAt(i)?i:-1)
            .filter(i=>i>=0));
        const depressed=pts.flatMap((p,i)=>i>0&&i<pts.length-1&&
            base[i]-p.terrain>40&&!bridgeTransitions.has(i)?[i]:[]);
        if(depressed.length)throw terrainError(
            'Tunnel terrain depression: inferred floor is above sampled ground outside a verified bridge transition; detailed terrain or surveyed elevations required.',
            depressed);
        if(subsurface&&!pts.slice(1,-1).some((p,i)=>subsurfaceAt(i+1)&&
            p.terrain-base[i+1]>=heightAt(i+1)+cover+1))
            throw Error('Tunnel roof cannot fit below terrain; no covered interval is established.');
        const raw=base.map((floor,i)=>{
            if(!subsurfaceAt(i)||i===0||i===pts.length-1)return floor;
            if(bridgeTransitions.has(i))return floor;
            const distanceToEnd=endDistanceAt(i);
            if(distanceToEnd<5)return floor;
            const roofCap=pts[i].terrain-heightAt(i)-cover;
            const constrained=Math.min(floor,roofCap);
            // In the first ~40 m the (unsurveyed) portal transitions from
            // exposed road to covered bore. Blending its height change avoids
            // rejecting an otherwise continuous kilometre-scale tunnel solely
            // because terrain tiles near the mouth still describe the road.
            const gradeLimit=Math.max(6,.16*distanceToEnd);
            if(floor-constrained>gradeLimit+1.5)
                throw terrainError('Tunnel roof cannot fit below terrain at a plausible road grade.',[i]);
            return floor-(floor-constrained)*Math.min(1,distanceToEnd/40);
        });
        const floors=raw.map((value,i)=>i===0?firstFloor:
            i===raw.length-1?lastFloor:
                .20*raw[i-1]+.60*value+.20*raw[i+1]);
        // Smoothing must never re-expose a previously buried roof.
        if(subsurface)for(let i=1;i<pts.length-1;i++){
            if(!subsurfaceAt(i)||endDistanceAt(i)<35)continue;
            const cap=pts[i].terrain-heightAt(i)-cover;
            if(floors[i]>cap){
                if(base[i]-cap> .16*endDistanceAt(i)+1.5)
                    throw terrainError('Schematic tunnel would emerge above the terrain.',[i]);
                floors[i]=cap;
            }
        }
        if(subsurface)for(let i=1;i<floors.length;i++){
            if(Math.abs(floors[i]-floors[i-1])>length(pts[i-1],pts[i])*.22+1)
                throw Error('Schematic tunnel grade changes too abruptly for the sampled terrain.');
        }
        // Cut only portal approaches with evidence of surrounding hillside.
        // Short covered streets/underpasses should not excavate the surface.
        const portalEnds=Array.isArray(route.portalEnds)?route.portalEnds.slice(0,2):
            route.partial?[false,false]:[true,true];
        const portalClipMask=[0,1].map(end=>{
            if(!portalEnds[end]||kindAt(end===0?0:pts.length-1)!=='tunnel'||total<20)return false;
            const near=end===0?1:pts.length-2;
            const d=end===0?distances[near]:total-distances[near];
            if(d>40||pts[near].terrain<floors[near]+heightAt(near)+.1)return false;
            // Cesium terrain clipping has NO vertical limit. An outline over
            // a ravine can cut a deep vertical column. Only create idle cuts
            // where the sampled ground is consistent across the portal width
            // and along the outside approach. Otherwise keep the terrain intact;
            // the active simulator still clips a short local flight corridor.
            const a=group(approach,end);
            const lateral=portalContextHeights.slice(end*2,end*2+2);
            // Automated clipping fails closed if any requested evidence is
            // missing; unlike an ordinary procedural unit fixture, production
            // sampling provides arrays containing null on unavailable tiles.
            if(approach.length>=4){
                if(a.length<2||!finite(a[0])||
                    (a.length===2&&(!finite(a[1])||Math.abs(a[0]-a[1])>2.1))||
                    (a.length===5&&fivePointRoadFit(a)===null)||
                    Math.abs(a[0]-pts[end===0?0:pts.length-1].terrain)>3.5)return false;
            }
            if(portalContextHeights.length>=4){
                if(lateral.length!==2||!lateral.every(finite))return false;
                const center=pts[end===0?0:pts.length-1].terrain;
                if(Math.abs(lateral[0]-lateral[1])>2.5||
                    lateral.some(h=>Math.abs(h-center)>4))return false;
            }
            // A road deck can end at a nearly vertical cliff face. Cesium's
            // terrain clipping polygon is extruded vertically, not bounded
            // by the tunnel opening height. Even a small 2D polygon can
            // remove the entire rock face above/below the portal. Do NOT
            // apply an idle preview cut at a bridge-to-tunnel transition;
            // active interior flight clipping is handled separately.
            if(route.roadApproachKinds?.[end]==='bridge')return false;
            return true;
        });
        // A rail tunnel cannot be represented as a hovering viaduct. OSM
        // centreline data has no surveyed rail elevations; fail closed when
        // the approximate grade cannot put its roof below sampled ground.
        if(route.transport==='railway'&&route.kind==='tunnel'){
            for(let i=0;i<pts.length;i++){
                // Ground at a rail tunnel mouth can correspond to the track
                // trench, but the inferred rail FLOOR must not float above it.
                // A surveyed bridge transition is the only explicit exception.
                const atRealPortal=(i===0&&portalEnds[0])||(i===pts.length-1&&portalEnds[1]);
                const end=i===0?0:1;
                const elevatedDeck=atRealPortal&&route.roadApproachKinds?.[end]==='bridge'&&
                    route.bridgeDeckSampled?.[end]===true;
                if(!elevatedDeck&&floors[i]>pts[i].terrain+.9)
                    throw Error('Rail tunnel elevation unverified: schematic floor floats above terrain.');
                const covered=subsurfaceAt(i)&&endDistanceAt(i)>=6;
                if(covered&&floors[i]+heightAt(i)>pts[i].terrain+.6)
                    throw Error('Rail tunnel elevation unverified: schematic roof above ground.');
            }
        }
        const sections=validateSections(pts.map((p,i)=>({longitude:p.longitude,latitude:p.latitude,
            floorMetersWgs84:floors[i],...sizes[i]})));
        return {version:1,identity:String(route.id||'local').slice(0,150),quality:'simulation-only',
            source:String(route.source||'').slice(0,160),sourceId:String(route.sourceId||'').slice(0,160),
            elevationReference:'WGS84_ELLIPSOID',portalsVerified:false,clearanceVerified:false,
            label:'SYNTHETIC TUNNEL · SIMULATION ONLY',profile,sections,dimensionSources:route.dimensionSources??null,dimensionIntervals:route.dimensionIntervals??null,portalClipMask,sectionTerrainM:pts.map(p=>p.terrain),
            portalFloorMethods:[firstAnchor.method,lastAnchor.method],
            // The approach road can be flat while the bore descends. Keep its
            // own measured grade instead of extending the first internal
            // tunnel section backwards onto a bridge or ordinary road.
            portalApproachProfiles:[firstAnchor,lastAnchor].map(anchor=>anchor.approachProfile?{
                ...anchor.approachProfile,floor:anchor.approachProfile.floor-portalInset,
                method:anchor.method}:null),
            portalRoadConnected:[connectedRoad(0),connectedRoad(1)],
            portalApproachKinds:[0,1].map(end=>
                route.roadApproachKinds?.[end]==='bridge'?'bridge':'road'),
            kind:route.kind==='underpass'?'covered-way':'tunnel',
            portalEnds,transport:route.transport==='railway'?'railway':'road',partial:!!route.partial,profileStartDistance:route.profileStartDistance??0,
            bridgeSupportedSections:[...bridgeTransitions],
            junctions:route.junctions?.map(node=>({...node})),
            junctionEndpoints:route.junctionEndpoints?.map(node=>node&&({...node})),
            junctionEndpointFloors:route.junctionEndpoints?.map((node,end)=>node?junctionEndpointHeights[end]:null),
            mergedRouteIds:Array.isArray(route.mergedRouteIds)?route.mergedRouteIds.slice():undefined};
    }
    // Externally supplied cross-section files are unverified until their
    // provenance has been checked independently. They cannot enable automatic
    // replay or assert that published clearance is established.
    function importSections(document){
        if(!document||document.version!==1||document.elevationReference!=='WGS84_ELLIPSOID'
            ||typeof document.source!=='string'||!document.source.trim()
            ||document.source.length>256)throw Error('Explicit WGS84 elevation and source required.');
        if(document.profile!==undefined&&!PROFILES.includes(document.profile)&&!isGallery(document))
            throw Error('Unsupported tunnel cross-section profile.');
        if(isGallery(document)&&document.kind!=='covered-way')
            throw Error('Explicit gallery requires kind covered-way and ordered sections.');
        return {version:1,kind:isGallery(document)?'covered-way':'tunnel',identity:String(document.identity||'imported').slice(0,150),
            source:document.source,sourceId:String(document.sourceId||'').slice(0,160),
            quality:'external-unverified',elevationReference:'WGS84_ELLIPSOID',
            portalsVerified:false,clearanceVerified:false,
            label:isGallery(document)?'EXTERNAL GALLERY · CLEARANCE NOT VERIFIED':'EXTERNAL GEOMETRY · CLEARANCE NOT VERIFIED',profile:document.profile??'rectangular',
            sections:validateSections(document.sections)};
    }
    /* Version 2 is an explicit, local, georeferenced triangle mesh interchange.
     * It does NOT parse arbitrary glTF/IFC, infer a datum, or certify accuracy.
     * WGS84 longitude/latitude/degrees + ellipsoid metres (EPSG:4979) only.
     * Separate render/collider meshes allow a conservative collision proxy. */
    const MAX_MESH_VERTICES=8192,MAX_MESH_TRIANGLES=12000;
    function validateTriMesh(raw,name){
        if(!raw||!Array.isArray(raw.vertices)||raw.vertices.length<3||
            raw.vertices.length>MAX_MESH_VERTICES||!Array.isArray(raw.triangles)||
            raw.triangles.length<1||raw.triangles.length>MAX_MESH_TRIANGLES)
            throw Error(`${name}: bounded vertices and triangles required.`);
        const vertices=raw.vertices.map(v=>{
            if(!Array.isArray(v)||v.length!==3||!v.every(finite)||
                v[0]<5.8||v[0]>10.7||v[1]<45.6||v[1]>47.9||v[2]<-500||v[2]>9000)
                throw Error(`${name}: EPSG:4979 [longitude, latitude, ellipsoid height] required.`);
            return v.slice();
        });
        const origin=vertices[0];
        for(const v of vertices){
            if(length({longitude:origin[0],latitude:origin[1]},
                {longitude:v[0],latitude:v[1]})>20000||Math.abs(v[2]-origin[2])>3000)
                throw Error(`${name}: vertex outside supported 20 km / 3 km local extent.`);
        }
        const xyz=vertices.map(v=>ecef(...v));
        const triangles=raw.triangles.map(t=>{
            if(!Array.isArray(t)||t.length!==3||t.some(i=>!Number.isInteger(i)||i<0||i>=vertices.length)||
                new Set(t).size!==3)throw Error(`${name}: invalid triangle index.`);
            const ab=sub(xyz[t[1]],xyz[t[0]]),ac=sub(xyz[t[2]],xyz[t[0]]);
            if(norm2(cross(ab,ac))<1e-12)throw Error(`${name}: degenerate triangle.`);
            return t.slice();
        });
        return {vertices,triangles};
    }
    function validateClips(value,origin,name){
        if(value===undefined)return [];
        if(!Array.isArray(value)||value.length>8)throw Error(`${name}: at most eight clipping polygons.`);
        return value.map(poly=>{
            if(!Array.isArray(poly)||poly.length<3||poly.length>24)throw Error(`${name}: polygon has invalid size.`);
            const vertices=poly.map(p=>{
                if(!Array.isArray(p)||p.length!==2||!p.every(finite)||p[0]<5.8||p[0]>10.7||
                    p[1]<45.6||p[1]>47.9||
                    length({longitude:origin[0],latitude:origin[1]},
                        {longitude:p[0],latitude:p[1]})>20000)
                    throw Error(`${name}: invalid WGS84 polygon vertex.`);
                return p.slice();
            });
            let twiceArea=0;for(let i=0;i<vertices.length;i++){
                const a=xy({longitude:vertices[i][0],latitude:vertices[i][1]},
                    {longitude:origin[0],latitude:origin[1]});
                const b=xy({longitude:vertices[(i+1)%vertices.length][0],
                    latitude:vertices[(i+1)%vertices.length][1]},
                    {longitude:origin[0],latitude:origin[1]});
                twiceArea+=a.x*b.y-b.x*a.y;
            }
            if(Math.abs(twiceArea)<1)throw Error(`${name}: degenerate clipping polygon.`);
            return vertices;
        });
    }
    function importGeoreferencedMesh(doc){
        if(!doc||doc.version!==2||doc.format!=='fpvmanager-georeferenced-trimesh'||
            doc.coordinateReference!=='EPSG:4979'||doc.elevationReference!=='WGS84_ELLIPSOID'||
            typeof doc.source!=='string'||!doc.source.trim()||doc.source.length>256)
            throw Error('Version 2 requires explicit EPSG:4979, ellipsoid height and source.');
        const visualMesh=validateTriMesh(doc.visualMesh,'Visual mesh');
        const collisionGeometry=validateTriMesh(doc.collisionMesh,'Collision mesh');
        // Collision proxies may be simpler but must occupy the same local area.
        const first=visualMesh.vertices[0];
        if(collisionGeometry.vertices.some(v=>length({longitude:first[0],latitude:first[1]},
            {longitude:v[0],latitude:v[1]})>20000||Math.abs(v[2]-first[2])>3000))
            throw Error('Collision mesh is not colocated with the visual model.');
        const clipping=doc.terrainClipPolygons;
        if(clipping!==undefined&&(!clipping||typeof clipping!=='object'||Array.isArray(clipping)))
            throw Error('Invalid terrain clipping document.');
        const previewClips=validateClips(clipping?.preview,first,'Preview terrain clipping');
        const flightClips=validateClips(clipping?.flight,first,'Flight terrain clipping');
        let entryPose=null;
        if(doc.entryPose!==undefined){
            const pose=doc.entryPose;
            if(!pose||![pose.longitude,pose.latitude,pose.height,pose.headingRadians].every(finite)||
                Math.abs(pose.headingRadians)>2*Math.PI||
                length({longitude:first[0],latitude:first[1]},pose)>20000||
                pose.height<-500||pose.height>9000)
                throw Error('Invalid explicit entry pose (EPSG:4979/metres/radians).');
            entryPose={longitude:pose.longitude,latitude:pose.latitude,
                height:pose.height,heading:pose.headingRadians,ground:pose.height};
        }
        let sections=null;
        if(doc.flightProfile!==undefined){
            if(!doc.flightProfile||!PROFILES.includes(doc.flightProfile.profile))throw Error('Invalid explicit flight profile.');
            sections=validateSections(doc.flightProfile.sections);
        }
        const canFly=!!entryPose&&!!sections&&flightClips.length>0;
        const imported={version:2,kind:'georeferenced-trimesh',
            identity:String(doc.identity||'local-mesh').slice(0,150),
            source:doc.source,sourceId:String(doc.sourceId||'').slice(0,160),
            quality:'external-mesh-unverified',label:'GEOREFERENCED MESH · SOURCE NOT VERIFIED',
            elevationReference:'WGS84_ELLIPSOID',coordinateReference:'EPSG:4979',
            portalsVerified:false,clearanceVerified:false,
            visualMesh,collisionGeometry,previewClips,flightClips,entryPose,sections,
            profile:doc.flightProfile?.profile??null,canFly};
        if(canFly){
            if(!inside(imported,entryPose,.25)||collision(imported,entryPose,entryPose,.25))
                throw Error('Flight entry pose intersects a wall or is outside the explicit tunnel profile.');
            entryPose.ground=closest(imported,entryPose).floor;
        }
        return imported;
    }
    function closest(model,point){
        if(!model?.sections||!point||![point.latitude,point.longitude,point.height].every(finite))return null;
        const s=model.sections,origin=s[0],p=xy(point,origin);
        let nearest=null;
        for(let i=0;i<s.length-1;i++){
            const a=xy(s[i],origin),b=xy(s[i+1],origin),dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
            const raw=((p.x-a.x)*dx+(p.y-a.y)*dy)/den,t=Math.max(0,Math.min(1,raw));
            const lateral=((p.x-a.x)*dy-(p.y-a.y)*dx)/Math.sqrt(den);
            const dist=Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
            if(nearest&&nearest.distance<=dist)continue;
            const interp=(key)=>s[i][key]+(s[i+1][key]-s[i][key])*t;
            nearest={distance:dist,lateral,segment:i,t,raw,
                floor:interp('floorMetersWgs84'),height:interp('heightMeters'),width:interp('widthMeters'),
                heading:Math.atan2(dx,dy)};
        }
        return nearest;
    }
    // Consecutive viewport windows of one OSM tunnel must share the SAME
    // elevation at their overlapping boundary. Terrain LOD changes or a new
    // local grade fit can otherwise create a vertical wall mid-flight.
    // Match an existing resident model in the overlap before installing the
    // replacement primitive. A non-overlap is never guessed or corrected.
    function alignContinuation(next,previous){
        if(!next?.partial||!previous?.partial||!Array.isArray(next.sections)||
            !Array.isArray(previous.sections))return {aligned:false,reason:'not-continuations'};
        const overlaps=[];
        for(let i=0;i<next.sections.length;i++){
            const section=next.sections[i];
            const sample={longitude:section.longitude,latitude:section.latitude,
                height:section.floorMetersWgs84+2};
            const old=closest(previous,sample);
            if(!old||old.distance>1.5||old.raw<-.001||old.raw>1.001)continue;
            overlaps.push({i,correction:old.floor-section.floorMetersWgs84});
        }
        if(overlaps.length<2)return {aligned:false,reason:'no-shared-geometry'};
        const corrections=overlaps.map(p=>p.correction).sort((a,b)=>a-b);
        const correction=corrections[Math.floor(corrections.length/2)];
        // A >12 m discontinuity indicates different/uncertain vertical source
        // data. Do not silently snap the aircraft to a fabricated road level.
        if(corrections.some(value=>!finite(value)||Math.abs(value)>12))return {
            aligned:false,reason:'elevation-conflict',differenceMeters:correction};
        // Terrain LOD can change the fitted grade as well as its offset. A
        // single median translation leaves a step where those grades meet.
        // Preserve the resident floor at every shared cross section and carry
        // only its boundary correction into newly loaded geometry.
        const first=overlaps[0],last=overlaps.at(-1),distance=[0];
        for(let i=1;i<next.sections.length;i++)distance.push(distance.at(-1)+
            length(next.sections[i-1],next.sections[i]));
        let edge=0;
        const floors=next.sections.map((section,i)=>{
            let delta;
            if(i<=first.i)delta=first.correction;
            else if(i>=last.i)delta=last.correction;
            else{
                while(edge<overlaps.length-2&&overlaps[edge+1].i<i)edge++;
                const a=overlaps[edge],b=overlaps[edge+1];
                const fraction=(distance[i]-distance[a.i])/(distance[b.i]-distance[a.i]||1);
                delta=a.correction+(b.correction-a.correction)*fraction;
            }
            return section.floorMetersWgs84+delta;
        });
        for(let i=1;i<floors.length;i++)if(Math.abs(floors[i]-floors[i-1])>
            length(next.sections[i-1],next.sections[i])*.24+1)return {
                aligned:false,reason:'elevation-conflict',differenceMeters:correction};
        for(let i=0;i<next.sections.length;i++)next.sections[i].floorMetersWgs84=floors[i];
        next.continuationAdjustmentMeters=correction;
        return {aligned:true,differenceMeters:correction,samples:overlaps.length};
    }
    function inside(model,point,radius=.25){
        if(!finite(radius)||radius<0||radius>1||isGallery(model))return false;
        const p=closest(model,point);if(!p||model.blockedSegments?.includes(p.segment))return false;
        const half=p.width/2;
        if(model.profile==='circular')return !(p.segment===0&&p.raw<0)&&
            !(p.segment===model.sections.length-2&&p.raw>1)&&
            circularContains(half,p.height,p.lateral,point.height-p.floor,radius);
        const roof=model.profile==='vaulted'
            ? p.height-Math.min(p.height*.45,half)+Math.min(p.height*.45,half)*
                Math.sqrt(Math.max(0,1-Math.pow(p.lateral/half,2)))
            : p.height;
        return p.distance<=half-radius && point.height>=p.floor+radius &&
            point.height<=p.floor+roof-radius &&
            !(p.segment===0&&p.raw<0) &&
            !(p.segment===model.sections.length-2&&p.raw>1);
    }
    // A visible portal notch can begin outside the mapped source endpoint.
    // Its physical entry corridor follows the SAME selected aperture and road
    // grade, with the narrower real bore dimensions and drone-body clearance.
    // Keep inside() source-bounded for ordinary geometry/clearance callers.
    function portalApproachFloor(model,point,end,spec,radius=.25,allowFloorContact=false){
        if(model?.kind!=='tunnel'||!model.sections||model.sections.length<2||
            (end!==0&&end!==1)||model.portalEnds?.[end]===false||model.blockedSegments?.includes(end===0?0:model.sections.length-2)||!spec||spec.interior===true||
            !point||!finite(point.longitude)||!finite(point.latitude)||!finite(point.height)||!finite(radius)||
            radius<0||radius>1||!spec.forward)return null;
        const section=end===0?model.sections[0]:model.sections.at(-1),
            adjacent=end===0?model.sections[1]:model.sections.at(-2);
        const longitudeScale=DEG*R*Math.cos(section.latitude*DEG);
        const dx=(adjacent.longitude-section.longitude)*longitudeScale,
            dy=(adjacent.latitude-section.latitude)*DEG*R,span=Math.hypot(dx,dy);
        const east=spec.forward.east,north=spec.forward.north,grade=spec.grade??0,
            approachGrade=spec.approachGrade??grade;
        if(span<.5||!finite(spec.longitude)||!finite(spec.latitude)||!finite(spec.floor)||!finite(spec.before)||
            !finite(spec.halfWidth)||!finite(spec.above)||!finite(east)||!finite(north)||!finite(grade)||!finite(approachGrade)||
            spec.before<=0||spec.before>28||
            Math.abs(grade)>.5||Math.abs(approachGrade)>.5||Math.abs((east*dx+north*dy)/span-1)>.00001||
            Math.hypot((spec.longitude-section.longitude)*longitudeScale,
                (spec.latitude-section.latitude)*DEG*R)>.03||
            Math.abs(spec.floor-section.floorMetersWgs84)>.02)return null;
        const x=(point.longitude-section.longitude)*longitudeScale,
            y=(point.latitude-section.latitude)*DEG*R;
        const along=x*east+y*north,across=-x*north+y*east;
        if(along < -spec.before-1e-6||along>1e-6)return null;
        const half=Math.min(section.widthMeters/2,spec.halfWidth),height=Math.min(section.heightMeters,spec.above);
        if(Math.abs(across)>half-radius)return null;
        const rise=model.profile==='vaulted'?Math.min(height*.45,section.widthMeters/2):0;
        const roof=height-rise+rise*Math.sqrt(Math.max(0,1-(across/half)**2));
        const floor=spec.floor+(along<0?approachGrade:grade)*along,up=point.height-floor;
        if(model.profile==='circular')return up>=(allowFloorContact?-radius:radius)&&
            circularContains(half,height,across,up,radius,allowFloorContact)?floor:null;
        return up>=(allowFloorContact?-radius:radius)&&up<=roof-radius?floor:null;
    }
    // Local-section advisory distance, not a survey or a replacement for the
    // exact ECEF swept-triangle collision. Keep the open side absent here too.
    function profileSurfaceDistance(model,point,near=closest(model,point)){
        if(!near||model.blockedSegments?.includes(near.segment)||
            (near.segment===0&&near.raw<0)||(near.segment===model.sections.length-2&&near.raw>1))return null;
        const half=near.width/2,height=near.height;
        const vertices=model.profile==='circular'?circularSection(half,height):
            isGallery(model)?[[-half,0],[half,0],[half,height],[-half,height]]:null;
        if(!vertices)return null;
        const side=-near.lateral,up=point.height-near.floor;
        let best=Infinity;
        for(let i=0;i<vertices.length;i++){
            if(!hasFace(model,i))continue;
            const a=vertices[i],b=vertices[(i+1)%vertices.length],dx=b[0]-a[0],dy=b[1]-a[1];
            const t=Math.max(0,Math.min(1,((side-a[0])*dx+(up-a[1])*dy)/(dx*dx+dy*dy)));
            best=Math.min(best,Math.hypot(side-a[0]-t*dx,up-a[1]-t*dy));
        }
        return finite(best)?best:null;
    }
    function ringAt(model,i){
        const sections=model.sections;
        const vaulted=model.profile==='vaulted';
        const s=sections[i];
        const prev=sections[Math.max(0,i-1)],next=sections[Math.min(sections.length-1,i+1)];
        const v=xy(next,prev),d=Math.hypot(v.x,v.y);
        if(d<1e-9)throw Error('Degenerate tunnel cross-section tangent.');
        const east=-v.y/d,north=v.x/d;
        const lonOffset=m=>m/(R*DEG*Math.cos(s.latitude*DEG)),latOffset=m=>m/(R*DEG);
        const point=(lateral,up)=>[s.longitude+lonOffset(east*lateral),
            s.latitude+latOffset(north*lateral),s.floorMetersWgs84+up];
        const half=s.widthMeters/2;
        if(model.profile==='circular')return circularSection(half,s.heightMeters).map(([side,up])=>point(side,up));
        if(!vaulted)return [point(-half,0),point(half,0),point(half,s.heightMeters),point(-half,s.heightMeters)];
        // Interior vaulted profile: flat floor, vertical sidewalls and a
        // tessellated elliptical arch. The roof is part of the actual
        // collision mesh, not a loose bounding box or inferred clearance.
        const rise=Math.min(s.heightMeters*.45,half),spring=s.heightMeters-rise;
        const ring=[point(-half,0),point(half,0),point(half,spring)];
        for(let j=1;j<=8;j++){
            const theta=Math.PI*j/8;
            ring.push(point(half*Math.cos(theta),spring+rise*Math.sin(theta)));
        }
        return ring;
    }
    function rings(model){
        return model.sections.map((_,i)=>ringAt(model,i));
    }
    // Subtract the other bore's convex interior from each lining polygon at a
    // real junction. The same fragments feed rendering AND collision, so a
    // visible branch opening cannot retain an invisible wall across its mouth.
    function junctionPolygons(model,polygon,floor=false){
        let polygons=[polygon];
        const clip=(vertices,plane,inside)=>{
            const result=[];
            for(let i=0;i<vertices.length;i++){
                const a=vertices[i],b=vertices[(i+1)%vertices.length];
                const da=plane(a)*(inside?1:-1),db=plane(b)*(inside?1:-1);
                if(da>=0)result.push(a);
                if((da>=0)!==(db>=0)){
                    const t=da/(da-db);
                    result.push(a.map((v,k)=>v+(b[k]-v)*t));
                }
            }
            return result;
        };
        for(const opening of model.junctionOpenings||[]){
            if(floor&&!opening.cutFloor)continue;
            const s=opening.sections;
            for(let i=1;i<s.length;i++){
                const a=s[i-1],b=s[i],delta=xy(b,a),span=Math.hypot(delta.x,delta.y);
                if(span<.01)continue;
                const half=Math.min(a.widthMeters,b.widthMeters)/2,height=Math.min(a.heightMeters,b.heightMeters);
                const local=p=>{
                    const q=xy({longitude:p[0],latitude:p[1]},a);
                    const along=(q.x*delta.x+q.y*delta.y)/span;
                    return {along,side:(-q.x*delta.y+q.y*delta.x)/span,
                        up:p[2]-a.floorMetersWgs84-(b.floorMetersWgs84-a.floorMetersWgs84)*along/span};
                };
                const planes=[p=>local(p).along+.003,p=>span-local(p).along+.003,
                    p=>half-local(p).side+.003,p=>half+local(p).side+.003,p=>local(p).up+.003];
                if(opening.profile==='circular'){
                    const ring=circularSection(half,height);
                    for(let j=1;j<ring.length;j++){
                        const [x0,y0]=ring[j],[x1,y1]=ring[(j+1)%ring.length];
                        const dx=x1-x0,dy=y1-y0;
                        planes.push(p=>{const q=local(p);return dx*(q.up-y0)-dy*(q.side-x0)+.003;});
                    }
                }else if(opening.profile==='vaulted'){
                    const rise=Math.min(height*.45,half),spring=height-rise;
                    for(let j=0;j<8;j++){
                        const t0=Math.PI*j/8,t1=Math.PI*(j+1)/8;
                        const x0=half*Math.cos(t0),y0=spring+rise*Math.sin(t0),
                            dx=half*Math.cos(t1)-x0,dy=spring+rise*Math.sin(t1)-y0;
                        planes.push(p=>{const q=local(p);return (dx*(q.up-y0)-dy*(q.side-x0))+.003;});
                    }
                }else planes.push(p=>height-local(p).up+.003);
                const remaining=[];
                for(const poly of polygons){
                    let interior=poly;
                    for(const plane of planes){
                        if(interior.length<3)break;
                        const outside=clip(interior,plane,false);
                        if(outside.length>=3)remaining.push(outside);
                        interior=clip(interior,plane,true);
                    }
                }
                polygons=remaining;
            }
        }
        return polygons;
    }
    function junctionTriangles(model,polygon,floor=false){
        return junctionPolygons(model,polygon,floor).flatMap(poly=>
            poly.slice(1,-1).map((p,i)=>[poly[0],p,poly[i+2]]));
    }
    function attachJunctionOpenings(entries){
        const byId=new Map(entries.map(entry=>[entry.id,entry]));
        const openings=new Map(entries.map(entry=>[entry.id,[]]));
        const nearby=(model,node)=>{
            const near=closest(model,{...node,height:0});
            // The nearest segment at a bend may project a few centimetres
            // past its internal endpoint even when the adjacent segment proves
            // this map node. The bounded 20 cm distance is the topology test;
            // no floor is extrapolated because closest() clamps its sample.
            if(!near||near.distance>.2)return null;
            // Keep only the small connected span around the source node.
            const sections=model.sections;
            let first=near.segment,last=near.segment+1;
            while(first>0&&length(sections[first],node)<14)first--;
            while(last<sections.length-1&&length(sections[last],node)<14)last++;
            return {profile:model.profile,sections:sections.slice(first,last+1).map(section=>({...section}))};
        };
        for(const entry of entries)for(const node of entry.model.junctionEndpoints||[]){
            if(!node)continue;
            const receiver=byId.get(node.routeId);
            if(!receiver)continue;
            const branchOpening=nearby(entry.model,node),receivingOpening=nearby(receiver.model,node);
            if(!branchOpening||!receivingOpening)continue;
            openings.get(receiver.id).push({...branchOpening,cutFloor:false});
            openings.get(entry.id).push({...receivingOpening,cutFloor:true});
        }
        const changed=[];
        for(const entry of entries){
            const next=openings.get(entry.id);
            if(JSON.stringify(entry.model.junctionOpenings||[])===JSON.stringify(next))continue;
            entry.model.junctionOpenings=next;collisionCache.delete(entry.model);changed.push(entry);
        }
        return changed;
    }
    function geometry(C,model){
        if(model.kind==='georeferenced-trimesh'){
            const coords=[];
            for(const p of model.visualMesh.vertices){
                const xyz=C.Cartesian3.fromDegrees(p[0],p[1],p[2]);
                coords.push(xyz.x,xyz.y,xyz.z);
            }
            const indices=model.visualMesh.triangles.flat();
            return new C.Geometry({attributes:{position:new C.GeometryAttribute({
                componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,
                values:new Float64Array(coords)})},indices:new Uint16Array(indices),
                primitiveType:C.PrimitiveType.TRIANGLES,
                boundingSphere:C.BoundingSphere.fromVertices(coords)});
        }
        const ring=rings(model),coords=[],indices=[];
        // Round profiles have more facets. Share their existing ring vertices
        // to retain the established 8k position budget at 96 sections.
        const shared=model.profile==='circular'?new Map():null;
        const put=p=>{
            if(shared?.has(p))return shared.get(p);
            const xyz=C.Cartesian3.fromDegrees(p[0],p[1],p[2]),index=coords.length/3;
            coords.push(xyz.x,xyz.y,xyz.z);shared?.set(p,index);return index;};
        // Open at both ends: no invisible blocking face across either portal.
        // Double-sided rendering matches the collision triangles exactly.
        for(let face=0;face<ring[0].length;face++)for(let i=0;i<ring.length-1;i++){
            if(model.blockedSegments?.includes(i)||!hasFace(model,face))continue;
            const quad=[ring[i][face],ring[i][(face+1)%ring[i].length],
                ring[i+1][(face+1)%ring[i+1].length],ring[i+1][face]];
            for(const triangle of junctionTriangles(model,quad,face===0))indices.push(...triangle.map(put));
        }
        if(coords.length/3>8000)throw Error('Tunnel mesh vertex budget exceeded.');
        return new C.Geometry({attributes:{position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,
            componentsPerAttribute:3,values:new Float64Array(coords)})},
            indices:coords.length/3<65536?new Uint16Array(indices):new Uint32Array(indices),
            primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(coords)});
    }
    // Visual-only face materials. The geometry used for collision remains
    // exactly the same ring triangulation. Decorative markings never collide.
    function surfaceGeometries(C,model){
        if(model.kind==='georeferenced-trimesh')return [{geometry:geometry(C,model),color:[75,120,133,255]}];
        const sections=rings(model),faces=sections[0].length;
        const groups=[[],[],[],[],[]]; // floor, walls, ceiling, centre stripe, safety stripe
        const sectionsDistance=[0];
        for(let i=1;i<model.sections.length;i++)sectionsDistance.push(sectionsDistance.at(-1)+
            length(model.sections[i-1],model.sections[i]));
        const point=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
        const addQuad=(group,a,b,c,d,floor=false)=>group.push(...junctionTriangles(model,[a,b,c,d],floor));
        for(let i=0;i<sections.length-1;i++){
            if(model.blockedSegments?.includes(i))continue;
            const a=sections[i],b=sections[i+1];
            for(let f=0;f<faces;f++){
                if(!hasFace(model,f))continue;
                const target=f===0?groups[0]:(f===1||f===faces-1)?groups[1]:groups[2];
                addQuad(target,a[f],a[(f+1)%faces],b[(f+1)%faces],b[f],f===0);
            }
            // Repeated short lane dashes: a procedural road pattern that
            // remains readable in a moving FPV camera without image textures.
            const span=length(model.sections[i],model.sections[i+1]);
            // Paint dashes at a stable 12 m pitch across all tessellation
            // boundaries. Previously each ~19 m cross-section restarted the
            // dash sequence; thin triangles then fought the asphalt depth
            // buffer on mobile. Raised visual-only decals are drawn in their
            // own opaque primitive for Balanced/Quality, never as collision.
            if(model.transport!=='railway'){
                const travelled=(model.profileStartDistance||0)+
                    sectionsDistance[i];
                const at=t=>{
                    const l=point(a[0],b[0],t),r=point(a[1],b[1],t);
                    const left=point(l,r,.483),right=point(l,r,.517);
                    left[2]+=.075;right[2]+=.075;
                    return [left,right];
                };
                for(let d=Math.max(0,12*Math.ceil((travelled-4)/12)-travelled);
                    d<span;d+=12){
                    const end=Math.min(span,d+4);
                    if(end-d<.18)continue;
                    const first=at(d/span),last=at(end/span);
                    addQuad(groups[3],first[0],first[1],last[1],last[0],true);
                }
            }
            // Wall-base bands make roll orientation obvious without a texture
            // image, network request, or changing the collision surface.
            for(const side of [1,faces-1]){
                if(!hasFace(model,side))continue;
                const low=side===1?1:0,up=side===1?2:faces-1;
                const lowA=a[low],lowB=b[low],highA=a[up],highB=b[up];
                const w0=point(lowA,highA,.13),w1=point(lowA,highA,.17);
                const w2=point(lowB,highB,.17),w3=point(lowB,highB,.13);
                // Shift the decorative band 2 cm into the open tunnel to
                // prevent z-fighting with the collidable wall surface.
                const shift=(p,section)=>{
                    const centre=point(section[0],section[1],.5);
                    p[0]+=(centre[0]-p[0])*.007;
                    p[1]+=(centre[1]-p[1])*.007;
                };
                shift(w0,a);shift(w1,a);shift(w2,b);shift(w3,b);
                addQuad(groups[4],w0,w1,w2,w3);
            }
        }
        const colors=[[48,54,60,255],[170,177,173,255],[103,113,119,255],
            [236,213,126,255],[233,219,160,255]];
        // Adjacent triangles share the same source ring/stripe points. Keep
        // their flat-shaded output vertices separate, but transform each
        // source point once instead of repeating Earth-coordinate trig for
        // every triangle corner. This preserves the exact draw arrays.
        const worldPoints=new Map();
        return groups.flatMap((triangles,i)=>{
            if(!triangles.length)return [];
            const values=[],indices=[];
            for(const tri of triangles){
                for(const p of tri){let xyz=worldPoints.get(p);
                    if(!xyz){xyz=C.Cartesian3.fromDegrees(p[0],p[1],p[2]);worldPoints.set(p,xyz);}
                    indices.push(values.length/3);values.push(xyz.x,xyz.y,xyz.z);}
            }
            const geom=new C.Geometry({attributes:{position:new C.GeometryAttribute({
                componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,
                values:new Float64Array(values)})},indices:new Uint16Array(indices),
                primitiveType:C.PrimitiveType.TRIANGLES,
                boundingSphere:C.BoundingSphere.fromVertices(values)});
            return [{geometry:geom,color:colors[i],kind:['road','walls','ceiling','marking','wall-band'][i]}];
        });
    }
    // Cesium MaterialAppearance needs per-vertex normals and texture
    // coordinates. Generate these from existing visual triangles; collision
    // remains based on the original rings and is never re-triangulated.
    // The encoded ST band selects floor / wall / roof / markings in ONE GPU
    // procedural material, avoiding network images and many draw calls.
    const TUNNEL_MATERIAL_SOURCE=`
        float fpvTextureNoise(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        czm_material czm_getMaterial(czm_materialInput materialInput){
            czm_material m=czm_getDefaultMaterial(materialInput);
            float materialId=floor((materialInput.st.t+32.0)/64.0);
            vec2 uv=vec2(materialInput.st.s,materialInput.st.t-materialId*64.0);
            float grain=fpvTextureNoise(floor(uv*9.0));
            float mottled=fpvTextureNoise(floor(uv*2.4));
            if(materialId<0.5){
                // Preserve the established dark asphalt road surface and
                // separate painted lane markings from the original renderer.
                // Only a restrained fine-grain variation is added; the new
                // concrete shader must never turn the driving surface pale.
                // Offline, tiled-looking asphalt grain without an image load.
                // The old variation was ~5%, effectively flat on a phone.
                float fine=fpvTextureNoise(floor(uv*24.0));
                float asphalt=(.82+.11*grain+.08*mottled+.06*fine);
                m.diffuse=vec3(48.0,54.0,60.0)/255.0*asphalt;
            }else if(materialId<1.5){
                // Concrete lining with subtle formwork joints and streaks.
                float joint=step(0.034,fract(uv.x*.23+floor(uv.y*.25)*.5));
                float concrete=.48+.105*mottled+.045*grain;
                m.diffuse=vec3(concrete*.95,concrete,concrete*.99)*(.86+.14*joint);
            }else if(materialId<2.5){
                float panel=step(.028,fract(uv.x*.31));
                float concrete=.38+.08*mottled+.045*grain;
                m.diffuse=vec3(concrete*.91,concrete*.96,concrete)*(.88+.12*panel);
            }else if(materialId<3.5){
                m.diffuse=vec3(.88,.75,.40); // centre markings
            }else{
                m.diffuse=vec3(.83,.78,.57); // side stripes
            }
            m.specular=.08;m.shininess=12.0;m.alpha=1.0;
            return m;
        }`;
    function texturedSurfaceGeometries(C,model){
        if(!C.MaterialAppearance||!C.Material||!C.ComponentDatatype?.FLOAT||
            !C.GeometryAttribute)return null;
        // Keep the portal aperture visually open. The orange endpoint
        // outlines are drawn separately by updateAutoPortals(); no front
        // annulus is part of the material or collision geometry.
        const ordinary=surfaceGeometries(C,model);
        const sections=model.sections,origin=C.Cartesian3.fromDegrees(sections[0].longitude,
            sections[0].latitude,sections[0].floorMetersWgs84);
        const lat=sections[0].latitude*DEG,lon=sections[0].longitude*DEG;
        const e=[-Math.sin(lon),Math.cos(lon),0],n=[-Math.sin(lat)*Math.cos(lon),
            -Math.sin(lat)*Math.sin(lon),Math.cos(lat)],up=[Math.cos(lat)*Math.cos(lon),
            Math.cos(lat)*Math.sin(lon),Math.sin(lat)];
        const delta=xy(sections[1],sections[0]),mag=Math.max(.01,Math.hypot(delta.x,delta.y));
        const forward=[delta.x/mag,delta.y/mag],side=[-forward[1],forward[0]];
        const dot3=(v,a)=>v[0]*a[0]+v[1]*a[1]+v[2]*a[2];
        return ordinary.map(surface=>{
            const values=surface.geometry.attributes.position.values;
            const kinds=['road','walls','ceiling','marking','wall-band'];
            const id=Math.max(0,kinds.indexOf(surface.kind));
            const st=new Float32Array(values.length/3*2),normal=new Float32Array(values.length);
            for(let i=0;i<values.length;i+=3){
                const v=[values[i]-origin.x,values[i+1]-origin.y,values[i+2]-origin.z];
                const east=dot3(v,e),north=dot3(v,n),height=dot3(v,up);
                st[i/3*2]=(east*forward[0]+north*forward[1])/3;
                st[i/3*2+1]=id*64+(id===0||id===2?
                    (east*side[0]+north*side[1])/2:height/2);
            }
            // Source surface geometry emits triangles without indexed sharing.
            for(let i=0;i<values.length;i+=9){
                const ax=values[i+3]-values[i],ay=values[i+4]-values[i+1],az=values[i+5]-values[i+2];
                const bx=values[i+6]-values[i],by=values[i+7]-values[i+1],bz=values[i+8]-values[i+2];
                let nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
                const d=Math.max(1e-8,Math.hypot(nx,ny,nz));nx/=d;ny/=d;nz/=d;
                for(let j=0;j<3;j++){
                    normal[i+j*3]=nx;normal[i+j*3+1]=ny;normal[i+j*3+2]=nz;
                }
            }
            const attributes={...surface.geometry.attributes,
                st:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,
                    componentsPerAttribute:2,values:st}),
                normal:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,
                    componentsPerAttribute:3,values:normal})};
            return {...surface,geometry:new C.Geometry({attributes,
                indices:surface.geometry.indices,primitiveType:C.PrimitiveType.TRIANGLES,
                boundingSphere:surface.geometry.boundingSphere})};
        });
    }
    // Match the local portal frame and road grade. Source endpoints may lie
    // several metres inside a rock face, so retain a short outside approach.
    function boundedClipSpec(model,end,{before=null,after=26}={}){
        if(!model?.sections||model.sections.length<2||
            model.portalEnds?.[end]===false||model.kind!=='tunnel')return null;
        if(end!==0&&end!==1)return null;
        if(model.blockedSegments?.length){
            let clear=0;
            for(let i=0;i<model.sections.length-1;i++){
                const index=end===0?i:model.sections.length-2-i;
                if(model.blockedSegments.includes(index)){after=Math.min(after,clear-.5);break;}
                clear+=length(model.sections[index],model.sections[index+1]);
            }
            if(after<1)return null;
        }
        const s=end===0?model.sections[0]:model.sections.at(-1);
        const adjacent=end===0?model.sections[1]:model.sections.at(-2);
        const d=xy(adjacent,s),m=Math.hypot(d.x,d.y);
        if(m<.5)return null;
        return {longitude:s.longitude,latitude:s.latitude,floor:s.floorMetersWgs84,
            forward:{east:d.x/m,north:d.y/m},halfWidth:s.widthMeters/2+.55,
            // The portal cut matches the shape used by the vaulted rings.
            shape:clipShape(model),
            roofRise:model.profile==='vaulted'?
                Math.min(s.heightMeters*.45,s.widthMeters/2):0,
            // Leave a short look-in corridor outside the real portal. The
            // cliff above and road/bridge below remain outside the aperture.
            before:before??(model.portalApproachKinds?.[end]==='bridge'?10:8),
            after,below:1.1,above:s.heightMeters+.75,
            grade:(adjacent.floorMetersWgs84-s.floorMetersWgs84)/m,
            approachGrade:finite(model.portalApproachProfiles?.[end]?.grade)?
                model.portalApproachProfiles[end].grade:(adjacent.floorMetersWgs84-s.floorMetersWgs84)/m};
    }
    // Six axial probes within the usable aperture; preserve any opening for
    // which even one probe is clear. Source endpoints are only synthetic.
    function portalConflictProbes(model,end){
        const spec=boundedClipSpec(model,end);
        if(!spec)return null;
        const section=end===0?model.sections[0]:model.sections.at(-1);
        if(Math.abs(section.latitude)>89.9)return null;
        const f=spec.forward,half=section.widthMeters/2;
        const point=(along,lateral,up)=>({longitude:((section.longitude+(f.east*along-f.north*lateral)/(R*DEG*Math.cos(section.latitude*DEG))+540)%360)-180,
            latitude:section.latitude+(f.north*along+f.east*lateral)/(R*DEG),height:section.floorMetersWgs84+up+(along<0?spec.approachGrade:spec.grade)*along});
        const probes=[];
        for(const lateral of [-half*.45,0,half*.45])for(const up of [section.heightMeters*.25,section.heightMeters*.55])
            probes.push({from:point(-3,lateral,up),to:point(3,lateral,up)});
        const terrain=model.sectionTerrainM?.[end===0?0:model.sections.length-1];
        const aboveGround=finite(terrain)&&section.floorMetersWgs84>=terrain-1.5;
        return {point:point(0,0,section.heightMeters*.4),probes,aboveGround,
            overhead:aboveGround?{from:point(1,0,section.heightMeters*.4),to:point(1,0,section.heightMeters+12)}:null};
    }
    // Independent axial samples cover a short segment. A single obstruction
    // or missing replacement collider never removes a synthetic segment.
    function segmentConflictProbes(model,index){
        if(!['tunnel','covered-way'].includes(model?.kind)||!model.sections?.[index+1])return null;
        const a=model.sections[index],b=model.sections[index+1],d=xy(b,a),span=Math.hypot(d.x,d.y);
        if(span<1||span>40||Math.abs(a.latitude)>89.9)return null;
        const east=d.x/span,north=d.y/span,count=Math.max(3,Math.ceil(span/4)),step=span/count;
        const scale=R*DEG*Math.cos(a.latitude*DEG);
        const point=(along,lateral,up)=>({longitude:a.longitude+(east*along-north*lateral)/scale,
            latitude:a.latitude+(north*along+east*lateral)/(R*DEG),
            height:a.floorMetersWgs84+(b.floorMetersWgs84-a.floorMetersWgs84)*along/span+up});
        return Array.from({length:count},(_,i)=>{
            const along=(i+.5)*step,t=along/span,half=(a.widthMeters+(b.widthMeters-a.widthMeters)*t)/2,
                height=a.heightMeters+(b.heightMeters-a.heightMeters)*t;
            const probes=[];
            for(const lateral of [-half*.45,0,half*.45])for(const up of [height*.25,height*.55])
                probes.push({from:point(along-step*.49,lateral,up),to:point(along+step*.49,lateral,up)});
            const ta=model.sectionTerrainM?.[index],tb=model.sectionTerrainM?.[index+1];
            const terrain=finite(ta)&&finite(tb)?ta+(tb-ta)*t:null;
            const aboveGround=finite(terrain)&&point(along,0,0).height>=terrain-1.5;
            return {point:point(along,0,height*.4),probes,aboveGround,
                overhead:aboveGround?{from:point(along,0,height*.4),to:point(along,0,height+12)}:null};
        });
    }
    function flightClipSpec(model,point){
        if(!model?.sections||!point||model.blockedSegments?.length||isGallery(model))return null;
        const near=closest(model,point);
        if(!near||near.distance>near.width/2+1.5||
            Math.abs(point.height-near.floor)>near.height+2)return null;
        // Before a real source portal the measured approach owns the opening.
        // A clamped interior mask would otherwise extend the bore's grade
        // backwards over a flat bridge and shadow that correct approach.
        if((near.segment===0&&near.raw<0&&model.portalEnds?.[0]!==false)||
            (near.segment===model.sections.length-2&&near.raw>1&&model.portalEnds?.[1]!==false))return null;
        const s=model.sections[near.segment],next=model.sections[near.segment+1];
        const east=s.longitude+(next.longitude-s.longitude)*near.t,
            north=s.latitude+(next.latitude-s.latitude)*near.t;
        return {longitude:east,latitude:north,floor:near.floor,interior:true,
            forward:{east:Math.sin(near.heading),north:Math.cos(near.heading)},
            halfWidth:near.width/2+.65,before:12,after:38,
            shape:clipShape(model),
            roofRise:model.profile==='vaulted'?Math.min(near.height*.45,near.width/2):0,
            below:1.1,above:near.height+.8,
            grade:(next.floorMetersWgs84-s.floorMetersWgs84)/Math.max(.5,length(s,next))};
    }
    function flightClipSpecs(model,point){
        const primary=flightClipSpec(model,point);
        if(!primary)return [];
        const near=closest(model,point),sections=model.sections,distances=[0];
        for(let i=1;i<sections.length;i++)distances.push(distances.at(-1)+length(sections[i-1],sections[i]));
        const progress=distances[near.segment]+near.t*(distances[near.segment+1]-distances[near.segment]);
        const reverse=finite(point.heading)&&Math.cos(point.heading-near.heading)<0;
        const start=Math.max(0,progress-(reverse?38:12)),end=Math.min(distances.at(-1),progress+(reverse?12:38));
        const at=distance=>{
            let index=0;
            while(index<sections.length-2&&distances[index+1]<distance)index++;
            const a=sections[index],b=sections[index+1],t=(distance-distances[index])/(distances[index+1]-distances[index]);
            return Object.fromEntries(['longitude','latitude','floorMetersWgs84','widthMeters','heightMeters']
                .map(key=>[key,a[key]+(b[key]-a[key])*t]));
        };
        const nodes=[at(start)];
        for(let i=1;i<sections.length-1;i++)if(distances[i]>start+.01&&distances[i]<end-.01)nodes.push(sections[i]);
        nodes.push(at(end));
        if(end-start<.5)return [primary];
        // Merge nearly straight samples. A curve or grade change starts a new
        // local frame instead of extending one tangent box through the rock.
        const groups=[];
        let group=[nodes[0],nodes[1]];
        const fits=points=>{
            const a=points[0],b=points.at(-1),delta=xy(b,a),span=Math.hypot(delta.x,delta.y);
            if(span<.5)return false;
            return points.slice(1,-1).every(p=>{
                const q=xy(p,a),along=(q.x*delta.x+q.y*delta.y)/span;
                return Math.abs(q.x*delta.y-q.y*delta.x)/span<=.3&&
                    Math.abs(p.floorMetersWgs84-a.floorMetersWgs84-(b.floorMetersWgs84-a.floorMetersWgs84)*along/span)<=.25;
            });
        };
        for(let i=2;i<nodes.length;i++){
            if(fits([...group,nodes[i]]))group.push(nodes[i]);
            else{groups.push(group);group=[group.at(-1),nodes[i]];}
        }
        groups.push(group);
        const specs=[];
        for(const points of groups){
            const a=points[0],b=points.at(-1),delta=xy(b,a),span=Math.hypot(delta.x,delta.y);
            if(span<.5)continue;
            const east=delta.x/span,north=delta.y/span,q=xy(point,a),projection=q.x*east+q.y*north;
            const width=Math.max(...points.map(p=>p.widthMeters)),height=Math.max(...points.map(p=>p.heightMeters));
            const overlap=Math.min(6,width/2+.8);
            const originAlong=Math.max(0,Math.min(span,28-overlap,Math.max(span-(45-overlap),projection)));
            const t=originAlong/span,grade=(b.floorMetersWgs84-a.floorMetersWgs84)/span;
            const spec={longitude:a.longitude+(b.longitude-a.longitude)*t,
                latitude:a.latitude+(b.latitude-a.latitude)*t,floor:a.floorMetersWgs84+grade*originAlong,
                interior:true,forward:{east,north},halfWidth:width/2+.65,
                before:Math.min(28,originAlong+overlap),after:Math.min(45,span-originAlong+overlap),
                below:1.1,above:height+.8,grade,shape:clipShape(model),
                roofRise:model.profile==='vaulted'?Math.min(height*.45,width/2):0};
            if(near.raw<0&&near.segment===0&&model.portalEnds?.[0]===false)spec.before=Math.max(spec.before,12);
            if(near.raw>1&&near.segment===sections.length-2&&model.portalEnds?.[1]===false)spec.after=Math.max(spec.after,12);
            const distance=Math.hypot(Math.max(0,-projection,projection-span),q.x*north-q.y*east);
            specs.push({spec,distance,ahead:projection<0?1:projection>span?-1:0});
        }
        const rank=entry=>entry.distance<.5?0:entry.ahead*(reverse?-1:1)>0?1:2;
        specs.sort((a,b)=>rank(a)-rank(b)||a.distance-b.distance);
        return specs.map(entry=>entry.spec);
    }
    function apertureContainsPoint(spec,point){
        const p=xy(point,spec),along=p.x*spec.forward.east+p.y*spec.forward.north,
            across=-p.x*spec.forward.north+p.y*spec.forward.east;
        const grade=along<0?(spec.approachGrade??spec.grade??0):(spec.grade??0);
        if(spec.shape==='circular')return along>-spec.before+.1&&along<spec.after-.1&&
            inConvexSection(circularSection(spec.halfWidth,spec.above,-spec.below),across,
                point.height-spec.floor-grade*along,.1);
        return Math.abs(across)<spec.halfWidth-.1&&along>-spec.before+.1&&along<spec.after-.1&&
            point.height>spec.floor+grade*along-spec.below&&point.height<spec.floor+grade*along+spec.above-.5;
    }
    function clippingVolume(C,spec){
        if(!spec||!C.ClippingPlane||!C.ClippingPlaneCollection||
            !C.Transforms?.eastNorthUpToFixedFrame||!C.Cartesian3?.fromDegrees)return null;
        const {east,north}=spec.forward,side={east:-north,north:east},grade=spec.grade??0,
            approachGrade=spec.approachGrade??grade;
        if(![spec.longitude,spec.latitude,spec.floor,spec.halfWidth,spec.before,
            spec.after,spec.below,spec.above,east,north,grade,approachGrade].every(finite)||
            Math.abs(grade)>.5||Math.abs(approachGrade)>.5||
            Math.abs(Math.hypot(east,north)-1)>.005||spec.halfWidth<1||
            spec.halfWidth>9||spec.before<0||spec.before>28||
            spec.after<1||spec.after>45||spec.above<2||spec.above>18||
            spec.below<0||spec.below>3)return null;
        const limits=[
            [[-side.east,-side.north,0],spec.halfWidth],
            [[side.east,side.north,0],spec.halfWidth],
            [[-east,-north,0],spec.before],
            [[east,north,0],spec.after],
            [[grade*east/Math.hypot(grade,1),grade*north/Math.hypot(grade,1),-1/Math.hypot(grade,1)],
                spec.below/Math.hypot(grade,1)],
        ];
        if(spec.shape==='circular'){
            // Same polygon as the shader; the flat floor is already in limits.
            const ring=circularSection(spec.halfWidth,spec.above,-spec.below);
            for(let j=1;j<ring.length;j++){
                const [x0,y0]=ring[j],[x1,y1]=ring[(j+1)%ring.length];
                const dx=x1-x0,dy=y1-y0;
                const normal=[dy*side.east+dx*grade*east,dy*side.north+dx*grade*north,-dx];
                const norm=Math.hypot(...normal);
                limits.push([normal.map(v=>v/norm),(dy*x0-dx*y0)/norm]);
            }
        }else if(spec.shape==='vaulted'){
            const rise=spec.roofRise;
            if(!finite(rise)||rise<=.1||rise>spec.above-.7||rise>spec.halfWidth)
                return null;
            // Intersect sloped roof halfspaces to form an arch-shaped portal
            // aperture rather than a square excavation. Every plane includes
            // the floor and excludes rock above its piece of the arched roof.
            const roof=[];
            for(let i=0;i<=6;i++){
                const x=spec.halfWidth*(2*i/6-1);
                const y=spec.above-rise+rise*Math.sqrt(Math.max(0,1-(x/spec.halfWidth)**2));
                roof.push({x,y});
            }
            for(let i=0;i<roof.length-1;i++){
                const a=roof[i],b=roof[i+1],slope=(b.y-a.y)/(b.x-a.x);
                const intercept=a.y-slope*a.x;
                const inv=1/Math.hypot(slope,grade,1);
                limits.push([[(-slope*side.east-grade*east)*inv,(-slope*side.north-grade*north)*inv,inv],
                    intercept*inv]);
            }
        }else{
            const inv=1/Math.hypot(grade,1);
            limits.push([[-grade*east*inv,-grade*north*inv,inv],spec.above*inv]);
        }
        return new C.ClippingPlaneCollection({
            modelMatrix:C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(
                spec.longitude,spec.latitude,spec.floor)),
            planes:limits.map(([normal,edge])=>new C.ClippingPlane(
                new C.Cartesian3(...normal),-edge)),
            unionClippingRegions:false,edgeWidth:0,
        });
    }
    // Globe clipping planes/polygons discard by position alone, including
    // roads inside the opening. Classify the actual rendered triangle instead
    // of interpolated terrain normals (which can smooth a cliff into a road).
    // A transparent material leaves the existing imagery and lighting intact.
    const MAX_PORTAL_APERTURES=8;
    const PORTAL_APERTURE_BUDGETS=Object.freeze({quality:8,balanced:6,performance:3,compatibility:2,navigation:4});
    // Cesium detects normal-dependent Globe materials by scanning the entire
    // emitted GLSL, including comments, for /slope/ or "normalEC". Avoid these
    // tokens here: this geometric derivative mask requires no vertex normals.
    function portalClipShaderSource({uniformPrefix='aperture',count=1,declareUniforms=true,originInEyeCoordinates=false,axesInEyeCoordinates=false}={}){
        if(!Number.isInteger(count)||count<1||count>MAX_PORTAL_APERTURES||
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(uniformPrefix))throw Error('Invalid portal shader budget or uniform prefix');
        const fields={OriginHigh:'vec3',OriginLow:'vec3',East:'vec3',North:'vec3',Up:'vec3',Bounds:'vec4',Roof:'vec4'};
        const name=(field,i)=>`${uniformPrefix}${field}${i||''}`;
        const declarations=declareUniforms?Array.from({length:count},(_,i)=>Object.entries(fields)
            .map(([field,type])=>`uniform ${type} ${name(field,i)};`).join('\n')).join('\n'):'';
        const calls=Array.from({length:count},(_,i)=>`fpvPortalContains(positionEC, face, ${
            Object.keys(fields).map(field=>name(field,i)).join(', ')})`).join(' ||\n                ');
        return `${declarations}
        bool fpvPortalContains(vec3 positionEC, vec3 face, vec3 originHigh,
            vec3 originLow, vec3 east, vec3 north, vec3 up, vec4 bounds, vec4 apertureRoof) {
            if (bounds.x < 0.5) return false;
            vec3 originEC = ${originInEyeCoordinates?'originHigh':'czm_viewRotation * czm_translateRelativeToEye(originHigh, originLow).xyz'};
            vec3 relativeEC = positionEC - originEC;
            // Valid slots extend at most 45 m along, 9 m across and
            // 18 + 0.5 * 45 m vertically. Leave ample precision margin.
            if (dot(relativeEC, relativeEC) > 6400.0) return false;
            float along = dot(relativeEC, ${axesInEyeCoordinates?'north':'czm_viewRotation * north'});
            if (!(along > -bounds.y && along < bounds.z)) return false;
            float across = dot(relativeEC, ${axesInEyeCoordinates?'east':'czm_viewRotation * east'});
            vec3 upEC = ${axesInEyeCoordinates?'up':'czm_viewRotation * up'};
            float roadGrade = along < 0.0 ? bounds.w : apertureRoof.w;
            float roadRelativeHeight = dot(relativeEC, upEC) - roadGrade * along;
            float roof = apertureRoof.y;
            // These are necessary terms of both final predicates. Reject
            // remote fragments before the six/sixteen facet loop, without
            // changing the strict aperture boundaries or normal test.
            if (!(roadRelativeHeight > -apertureRoof.x)) return false;
            if (apertureRoof.z >= 0.0 && !(abs(across) < bounds.x && roadRelativeHeight < apertureRoof.y)) return false;
            // Only nearby fragments need the normal-length calculation.
            float normalLength = length(face);
            bool steep = normalLength > 0.0000001 &&
                abs(dot(face, upEC)) < 0.422618262 * normalLength;
            if (!steep) return false;
            // A negative shape marker selects the same sixteen-sided round
            // profile as the CPU aperture. Do not remove the lower corners.
            if (apertureRoof.z < 0.0) {
                float ry = (apertureRoof.y + apertureRoof.x) / 1.5;
                float cy = -apertureRoof.x + ry * 0.5;
                vec2 q = vec2(across, roadRelativeHeight);
                for (int i = 0; i < 16; ++i) {
                    float t0 = -0.5235987755982988 + float(i) * 0.2617993877991494;
                    float t1 = t0 + 0.2617993877991494;
                    vec2 a = vec2(bounds.x * cos(t0), cy + ry * sin(t0));
                    vec2 b = vec2(bounds.x * cos(t1), cy + ry * sin(t1));
                    vec2 d = b - a;
                    if (d.x * (q.y-a.y) - d.y * (q.x-a.x) < 0.0) return false;
                }
                return along > -bounds.y && along < bounds.z && roadRelativeHeight > -apertureRoof.x;
            }
            // Match the six roof facets of the vaulted tunnel aperture.
            if (apertureRoof.z > 0.0) {
                for (int i = 0; i < 6; ++i) {
                    float x0 = bounds.x * (float(i) / 3.0 - 1.0);
                    float x1 = bounds.x * (float(i + 1) / 3.0 - 1.0);
                    float r0 = x0 / bounds.x;
                    float r1 = x1 / bounds.x;
                    float h0 = apertureRoof.y - apertureRoof.z + apertureRoof.z *
                        sqrt(max(0.0, 1.0 - r0 * r0));
                    float h1 = apertureRoof.y - apertureRoof.z + apertureRoof.z *
                        sqrt(max(0.0, 1.0 - r1 * r1));
                    roof = min(roof, h0 + (h1 - h0) * (across - x0) / (x1 - x0));
                }
            }
            return abs(across) < bounds.x &&
                along > -bounds.y && along < bounds.z &&
                roadRelativeHeight > -apertureRoof.x && roadRelativeHeight < roof;
        }
        bool fpvPortalClips(vec3 positionEC, vec3 face) {
            // The active slots are packed from zero. Skip the entire set
            // when the prepared flight material has no active opening.
            if (${name('Bounds',0)}.x < 0.5) return false;
            return ${calls};
        }
        `;
    }
    function slopeClipSource(count=1,originInEyeCoordinates=false){return `${portalClipShaderSource({count,originInEyeCoordinates})}
        czm_material czm_getMaterial(czm_materialInput materialInput) {
            vec3 positionEC = -materialInput.positionToEyeEC;
            if (apertureBounds.x >= 0.5) {
                vec3 face = cross(dFdx(positionEC), dFdy(positionEC));
                if (fpvPortalClips(positionEC, face)) discard;
            }
            czm_material material = czm_getDefaultMaterial(materialInput);
            material.alpha = 0.0;
            return material;
        }
    `;}
    const SLOPE_CLIP_MATERIAL_SOURCE=slopeClipSource();
    function validApertureSpec(spec){
        if(!spec?.forward)return false;
        const {east,north}=spec.forward,grade=spec.grade??0,approach=spec.approachGrade??grade;
        if(![spec.longitude,spec.latitude,spec.floor,spec.halfWidth,spec.before,spec.after,
            spec.below,spec.above,east,north,grade,approach].every(finite)||
            Math.abs(grade)>.5||Math.abs(approach)>.5||Math.abs(Math.hypot(east,north)-1)>.005||
            spec.halfWidth<1||spec.halfWidth>9||spec.before<0||spec.before>28||
            spec.after<1||spec.after>45||spec.above<2||spec.above>18||spec.below<0||spec.below>3)return false;
        return spec.shape!=='vaulted'||finite(spec.roofRise)&&spec.roofRise>.1&&
            spec.roofRise<=spec.above-.7&&spec.roofRise<=spec.halfWidth;
    }
    function apertureUniforms(C,spec,index=0,{uniformPrefix='aperture'}={}){
        const name=field=>`${uniformPrefix}${field}${index||''}`;
        if(!spec)return Object.fromEntries(['OriginHigh','OriginLow','East','North','Up','Bounds','Roof']
            .map(field=>[name(field),field==='Bounds'||field==='Roof'?new C.Cartesian4():new C.Cartesian3()]));
        // Material updates need numeric validation only. Constructing native
        // clipping collections here allocated planes and textures on each move.
        if(!validApertureSpec(spec))return null;
        const origin=C.Cartesian3.fromDegrees(spec.longitude,spec.latitude,spec.floor);
        const encoded=C.EncodedCartesian3.fromCartesian(origin);
        const lon=spec.longitude*DEG,lat=spec.latitude*DEG;
        const east=[-Math.sin(lon),Math.cos(lon),0];
        const north=[-Math.sin(lat)*Math.cos(lon),-Math.sin(lat)*Math.sin(lon),Math.cos(lat)];
        const up=new C.Cartesian3(Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat));
        const forward=new C.Cartesian3(...east.map((v,i)=>v*spec.forward.east+north[i]*spec.forward.north));
        const side=new C.Cartesian3(...east.map((v,i)=>-v*spec.forward.north+north[i]*spec.forward.east));
        return {[name('OriginHigh')]:encoded.high,[name('OriginLow')]:encoded.low,
            [name('East')]:side,[name('North')]:forward,[name('Up')]:up,
            [name('Bounds')]:new C.Cartesian4(spec.halfWidth,spec.before,spec.after,spec.approachGrade??spec.grade??0),
            [name('Roof')]:new C.Cartesian4(spec.below,spec.above,spec.shape==='circular'?-1:spec.shape==='vaulted'?spec.roofRise:0,spec.grade??0)};
    }
    const slopeClipMaterials=new WeakMap();
    function updateSlopeClipMaterial(C,material,viewMatrix){
        const state=slopeClipMaterials.get(material);
        if(!state?.eyeOrigins||!viewMatrix||!C.Matrix4?.multiplyByPoint)return false;
        for(let i=0;i<state.count;i++){
            const suffix=i||'';
            C.Matrix4.multiplyByPoint(viewMatrix,state.origins[i],material.uniforms[`apertureOriginHigh${suffix}`]);
        }
        return true;
    }
    function updateSlopeClipSpecs(C,material,spec,viewMatrix=null){
        const state=slopeClipMaterials.get(material),specs=Array.isArray(spec)?spec:[spec];
        if(!state||specs.length>state.capacity||state.eyeOrigins&&!viewMatrix)return false;
        const entries=[];
        for(let i=0;i<state.capacity;i++){
            const entry=apertureUniforms(C,specs[i]||null,i);
            if(!entry)return false;entries.push(entry);
        }
        for(let i=0;i<entries.length;i++){
            const suffix=i||'',entry=entries[i];
            for(const [name,value] of Object.entries(entry))Object.assign(material.uniforms[name],value);
            C.Cartesian3.add(entry[`apertureOriginHigh${suffix}`],entry[`apertureOriginLow${suffix}`],state.origins[i]);
            if(state.eyeOrigins)Object.assign(material.uniforms[`apertureOriginLow${suffix}`],{x:0,y:0,z:0});
        }
        state.count=specs.length;
        if(state.eyeOrigins)updateSlopeClipMaterial(C,material,viewMatrix);
        return true;
    }
    function slopeClipMaterial(C,spec,viewMatrix=null,{capacity=null}={}){
        if(!C.Material||!C.EncodedCartesian3||!C.Cartesian4)return null;
        const specs=Array.isArray(spec)?spec:[spec];
        capacity=capacity??specs.length;
        if(!Number.isInteger(capacity)||capacity<1||specs.length>capacity||capacity>MAX_PORTAL_APERTURES)return null;
        const uniforms={};
        for(let i=0;i<capacity;i++){
            const entry=apertureUniforms(C,specs[i]||null,i);
            if(!entry)return null;Object.assign(uniforms,entry);
        }
        const eyeOrigins=!!viewMatrix&&!!C.Matrix4?.multiplyByPoint;
        const origins=Array.from({length:capacity},(_,i)=>{
            const suffix=i||'';
            const origin=C.Cartesian3.add(uniforms[`apertureOriginHigh${suffix}`],
                uniforms[`apertureOriginLow${suffix}`],new C.Cartesian3());
            if(eyeOrigins)uniforms[`apertureOriginLow${suffix}`]=new C.Cartesian3();
            return origin;
        });
        // Keep the aperture independent of a draw command's model frame.
        // Transform small eye-space origins on the CPU in double precision,
        // matching the origin convention used by loaded model apertures.
        const material=new C.Material({fabric:{type:`FPVTunnelSteepAperture${capacity===1?'':capacity}${eyeOrigins?'Eye':''}`,
            uniforms,source:slopeClipSource(capacity,eyeOrigins)},translucent:false});
        slopeClipMaterials.set(material,{capacity,count:specs.length,eyeOrigins,origins});
        if(eyeOrigins)updateSlopeClipMaterial(C,material,viewMatrix);
        return material;
    }
    // Collision and rendering consume the SAME rings. Every segment carries
    // an axis-aligned broad-phase box and explicit collision triangles.
    const collisionCache=new WeakMap();
    function ecef(lon,lat,h){
        const phi=lat*DEG,lambda=lon*DEG,sp=Math.sin(phi),cp=Math.cos(phi);
        const n=R/Math.sqrt(1-(1/298.257223563)*(2-1/298.257223563)*sp*sp);
        return [(n+h)*cp*Math.cos(lambda),(n+h)*cp*Math.sin(lambda),
            (n*(1-(1/298.257223563)*(2-1/298.257223563))+h)*sp];
    }
    const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
    const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
    const scale=(a,t)=>[a[0]*t,a[1]*t,a[2]*t];
    const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const norm2=a=>dot(a,a);
    const clamp01=t=>Math.max(0,Math.min(1,t));
    function pointTriangleDelta(p,a,b,c){
        // Christer Ericson, Real-Time Collision Detection, closest-point regions.
        const ab=sub(b,a),ac=sub(c,a),ap=sub(p,a),d1=dot(ab,ap),d2=dot(ac,ap);
        if(d1<=0&&d2<=0)return ap;
        const bp=sub(p,b),d3=dot(ab,bp),d4=dot(ac,bp);
        if(d3>=0&&d4<=d3)return bp;
        const vc=d1*d4-d3*d2;
        if(vc<=0&&d1>=0&&d3<=0){const v=d1/(d1-d3);return sub(p,add(a,scale(ab,v)));}
        const cp=sub(p,c),d5=dot(ab,cp),d6=dot(ac,cp);
        if(d6>=0&&d5<=d6)return cp;
        const vb=d5*d2-d1*d6;
        if(vb<=0&&d2>=0&&d6<=0){const w=d2/(d2-d6);return sub(p,add(a,scale(ac,w)));}
        const va=d3*d6-d5*d4;
        if(va<=0&&(d4-d3)>=0&&(d5-d6)>=0){const w=(d4-d3)/((d4-d3)+(d5-d6));
            return sub(p,add(b,scale(sub(c,b),w)));}
        const denominator=va+vb+vc;
        if(Math.abs(denominator)<1e-16)return [ap,bp,cp].reduce((best,v)=>norm2(v)<norm2(best)?v:best);
        const v=vb/denominator,w=vc/denominator;
        return sub(p,add(a,add(scale(ab,v),scale(ac,w))));
    }
    function pointTriangleDistance2(p,a,b,c){return norm2(pointTriangleDelta(p,a,b,c));}
    function segmentSegmentDistance2(p1,q1,p2,q2){
        const d1=sub(q1,p1),d2=sub(q2,p2),r=sub(p1,p2),a=norm2(d1),e=norm2(d2);
        const f=dot(d2,r);let s=0,t=0;
        if(a<=1e-14&&e<=1e-14)return norm2(r);
        if(a<=1e-14)t=clamp01(f/e);
        else {const c=dot(d1,r);
            if(e<=1e-14)s=clamp01(-c/a);
            else {const b=dot(d1,d2),denom=a*e-b*b;
                if(Math.abs(denom)>1e-14)s=clamp01((b*f-c*e)/denom);
                t=(b*s+f)/e;
                if(t<0){t=0;s=clamp01(-c/a);}
                else if(t>1){t=1;s=clamp01((b-c)/a);}
            }
        }
        return norm2(sub(add(p1,scale(d1,s)),add(p2,scale(d2,t))));
    }
    function segmentHitsTriangle(p,q,a,b,c){
        const dir=sub(q,p),edge1=sub(b,a),edge2=sub(c,a),h=cross(dir,edge2);
        const det=dot(edge1,h);
        if(Math.abs(det)<1e-12)return false;
        const inv=1/det,s=sub(p,a),u=dot(s,h)*inv;
        if(u < -1e-9||u>1+1e-9)return false;
        const v=dot(dir,cross(s,edge1))*inv;
        if(v < -1e-9||u+v>1+1e-9)return false;
        const t=dot(edge2,cross(s,edge1))*inv;
        return t>=-1e-9&&t<=1+1e-9;
    }
    function sweptSphereHitsTriangle(p,q,tri,r2){
        const [a,b,c]=tri;
        if(segmentHitsTriangle(p,q,a,b,c))return true;
        if(pointTriangleDistance2(p,a,b,c)<=r2||pointTriangleDistance2(q,a,b,c)<=r2)return true;
        return segmentSegmentDistance2(p,q,a,b)<=r2||
            segmentSegmentDistance2(p,q,b,c)<=r2||segmentSegmentDistance2(p,q,c,a)<=r2;
    }
    function collisionLayer(min,max,triangles){
        const triangleBounds=new Float64Array(triangles.length*6);
        for(let i=0;i<triangles.length;i++){
            const [a,b,c]=triangles[i],offset=i*6;
            for(let k=0;k<3;k++){
                triangleBounds[offset+k]=Math.min(a[k],b[k],c[k]);
                triangleBounds[offset+3+k]=Math.max(a[k],b[k],c[k]);
            }
        }
        return {min,max,triangles,triangleBounds};
    }
    function collisionMesh(model,metrics=null){
        const cached=collisionCache.get(model);
        if(cached){if(metrics)metrics.meshCacheHits++;return cached;}
        const start=metrics?performance.now():0;
        try{const mesh=buildCollisionMesh(model);if(metrics){metrics.meshBuilds++;metrics.meshTrianglesBuilt+=mesh.triangleCount;}return mesh;}
        finally{if(metrics)metrics.meshBuildMs+=Math.max(0,performance.now()-start);}
    }
    function buildCollisionMesh(model){
        let mesh=collisionCache.get(model);
        if(mesh)return mesh;
        if(model.kind==='georeferenced-trimesh'){
            const {vertices,triangles}=model.collisionGeometry;
            const origin=ecef(...vertices[0]);
            const local=vertices.map(v=>sub(ecef(...v),origin));
            const layers=[];
            // Triangle AABBs are grouped to keep collision work bounded.
            for(let i=0;i<triangles.length;i+=64){
                const batch=triangles.slice(i,i+64).map(indices=>indices.map(j=>local[j]));
                const all=batch.flat();
                const min=[0,1,2].map(k=>Math.min(...all.map(p=>p[k])));
                const max=[0,1,2].map(k=>Math.max(...all.map(p=>p[k])));
                layers.push(collisionLayer(min,max,batch));
            }
            const min=[0,1,2].map(k=>Math.min(...layers.map(l=>l.min[k])));
            const max=[0,1,2].map(k=>Math.max(...layers.map(l=>l.max[k])));
            mesh={origin,layers,min,max,triangleCount:triangles.length};
            collisionCache.set(model,mesh);return mesh;
        }
        const outlines=rings(model);
        const origin=ecef(model.sections[0].longitude,model.sections[0].latitude,
            model.sections[0].floorMetersWgs84);
        const vertices=outlines.map(r=>r.map(p=>sub(ecef(p[0],p[1],p[2]),origin)));
        const hasOpenings=!!model.junctionOpenings?.length;
        const layers=[];
        for(let i=0;i<vertices.length-1;i++){
            if(model.blockedSegments?.includes(i))continue;
            const a=vertices[i],b=vertices[i+1];
            const all=a.concat(b),min=[0,1,2].map(k=>Math.min(...all.map(p=>p[k]))),
                max=[0,1,2].map(k=>Math.max(...all.map(p=>p[k]))),triangles=[];
            for(let j=0;j<a.length;j++){
                if(!hasFace(model,j))continue;
                const k=(j+1)%a.length;
                if(!hasOpenings){
                    // These are the same ring triangles as rendering. Share
                    // the already converted vertices rather than recomputing
                    // six Earth-coordinate transforms for every face.
                    triangles.push([a[j],a[k],b[k]],[a[j],b[k],b[j]]);
                    continue;
                }
                const quad=[outlines[i][j],outlines[i][k],outlines[i+1][k],outlines[i+1][j]];
                for(const triangle of junctionTriangles(model,quad,j===0))
                    triangles.push(triangle.map(p=>sub(ecef(p[0],p[1],p[2]),origin)));
            }
            layers.push(collisionLayer(min,max,triangles));
        }
        const min=[0,1,2].map(k=>Math.min(...layers.map(l=>l.min[k])));
        const max=[0,1,2].map(k=>Math.max(...layers.map(l=>l.max[k])));
        mesh={origin,layers,min,max,triangleCount:layers.reduce((n,l)=>n+l.triangles.length,0)};
        collisionCache.set(model,mesh);
        return mesh;
    }
    function collision(model,a,b,radius=.25,metrics=null){
        if(!model||!a||!b||!finite(radius)||radius<0||radius>1||
            ![a.longitude,a.latitude,a.height,b.longitude,b.latitude,b.height].every(finite))return false;
        const dist=Math.hypot(length(a,b),b.height-a.height);
        const mesh=collisionMesh(model,metrics),p=sub(ecef(a.longitude,a.latitude,a.height),mesh.origin),
            q=sub(ecef(b.longitude,b.latitude,b.height),mesh.origin),r2=radius*radius+1e-10;
        const padding=radius+1e-6,
            minX=Math.min(p[0],q[0])-padding,maxX=Math.max(p[0],q[0])+padding,
            minY=Math.min(p[1],q[1])-padding,maxY=Math.max(p[1],q[1])+padding,
            minZ=Math.min(p[2],q[2])-padding,maxZ=Math.max(p[2],q[2])+padding;
        // A long jump is blocked only if its swept AABB approaches THIS model;
        // unrelated models must not stop replay elsewhere on the globe.
        if(maxX<mesh.min[0]||minX>mesh.max[0]||maxY<mesh.min[1]||minY>mesh.max[1]||
            maxZ<mesh.min[2]||minZ>mesh.max[2])return false;
        if(dist>100)return true;
        for(const layer of mesh.layers){
            if(maxX<layer.min[0]||minX>layer.max[0]||maxY<layer.min[1]||minY>layer.max[1]||
                maxZ<layer.min[2]||minZ>layer.max[2])continue;
            const bounds=layer.triangleBounds;
            for(let i=0;i<layer.triangles.length;i++){
                const offset=i*6;
                if(maxX<bounds[offset]||minX>bounds[offset+3]||
                    maxY<bounds[offset+1]||minY>bounds[offset+4]||
                    maxZ<bounds[offset+2]||minZ>bounds[offset+5])continue;
                if(sweptSphereHitsTriangle(p,q,layer.triangles[i],r2))return true;
            }
        }
        return false;
    }
    function yieldSceneFrame(){
        return new Promise(resolve=>{
            if(typeof globalThis.requestAnimationFrame!=='function'){setTimeout(resolve,0);return;}
            let completed=false,frame=null;
            const finish=()=>{
                if(completed)return;completed=true;clearTimeout(fallback);
                if(frame!==null)globalThis.cancelAnimationFrame?.(frame);
                resolve();
            };
            // The extra task runs after the browser's render callbacks, so
            // Cesium and input get an actual frame between geometry builds.
            // A background/hidden WebView must still finish or cancel work.
            const fallback=setTimeout(finish,50);
            frame=globalThis.requestAnimationFrame(()=>setTimeout(finish,0));
        });
    }
    function create(C,viewer,emit=()=>{}, {sampleTerrain=async()=>[],ready=()=>true,
        isSimulating=()=>false,getDeckTileset=null,now=()=>Date.now(),yieldToFrame=yieldSceneFrame,terrainSampleOwner=()=>null,
        externalPortalUpdate=false,canReserveApertures=()=>true,sceneryPortalConflict=null,scenerySegmentConflict=null,sceneryHasBuildingReplacement=()=>true,sceneryReplacementRevision=()=>0}={}){
        let model=null,primitive=null,clipping=null,oldClipping=null,flight=false,collisionEnabled=false,revision=0,disposed=false,pending=false;
        const scene=viewer.scene;
        // Display budgets govern only *resident* geometry, not discovery.  The
        // complete viewport candidates can contain routes without valid terrain.
        // Never truncate candidates before validating them.
        const AUTO_BUDGETS=Object.freeze({quality:96,balanced:56,performance:16,compatibility:10,navigation:28});
        const AUTO_BATCH=3;
        let autoProfile='balanced',autoEnabled=false,autoRevision=0,autoModels=[];
        let lastClipCheck=-Infinity;
        let flightApertures=false,materialInstalls=0,materialReleases=0;
        let autoApertureMaterial=null,autoMaterialPrevious=null,autoMaterialIdentity=null,activeApertureSpecs=[],apertureRevision=0;
        let lastAutoSignature=null,autoInFlightSignature=null,autoCompletedAt=-Infinity;
        let autoPortals=null,lastRequestedRoutes=null,lastRequestedCenter=null;
        let autoDiagnostics={considered:0,skipped:0,reason:null,clipped:0}, perf=null;
        const geometryStats=new WeakMap();
        function children(p){return C.PrimitiveCollection&&p instanceof C.PrimitiveCollection&&typeof p.get==='function'?
            Array.from({length:p.length},(_,i)=>p.get(i)):[p];}
        function setDiagnosticsEnabled(value){if(value)perf??={builds:0,buildMs:0,disposals:0,disposeMs:0,
            routeUpdates:0,routeUpdateWallMs:0,reusedUpdates:0,replacedWindows:0,reusedWindows:0,newWindows:0,
            meshBuilds:0,meshBuildMs:0,meshTrianglesBuilt:0,meshCacheHits:0,collisionQueries:0,collisionQueryMs:0};else perf=null;}
        function removePrimitive(p){const d=perf,start=d?performance.now():0;const result=scene.primitives.remove(p);
            if(d&&result!==false){d.disposals++;d.disposeMs+=Math.max(0,performance.now()-start);}return result;}
        function performanceDiagnostics(){
            if(!perf)return null;
            const entries=autoModels.map(e=>e.primitive);if(primitive)entries.push(primitive);
            let primitives=0,instances=0,vertices=0,triangles=0,bytes=0,unknown=false,admitted=0,readyCount=0;
            const owners=new Set();
            for(const p of entries){const members=children(p);for(const member of members)owners.add(member);
                primitives+=members.length;if(p.show!==false)admitted++;if(members.length&&members.every(x=>x.ready===true))readyCount++;
                const g=geometryStats.get(p);if(!g||g.unknown){unknown=true;continue;}
                instances+=g.instances;vertices+=g.vertices;triangles+=g.triangles;bytes+=g.bytes;
            }
            const list=scene.frameState?.commandList;
            const commands=Array.isArray(list)&&list.length<=8192?list.filter(c=>owners.has(c.owner)).length:null;
            const residentModels=autoModels.map(e=>e.model);if(model)residentModels.push(model);
            let cachedMeshes=0,cachedTriangles=0;for(const m of residentModels){const mesh=collisionCache.get(m);if(mesh){cachedMeshes++;cachedTriangles+=mesh.triangleCount;}}
            return {visual:{builds:perf.builds,buildMs:perf.buildMs,disposals:perf.disposals,disposeMs:perf.disposeMs,
                routeUpdates:perf.routeUpdates,routeUpdateWallMs:perf.routeUpdateWallMs,reusedUpdates:perf.reusedUpdates,
                replacedWindows:perf.replacedWindows,reusedWindows:perf.reusedWindows,newWindows:perf.newWindows,
                candidates:autoDiagnostics.candidateCount??0,skipped:autoDiagnostics.skipped,
                emptyWindowQueries:perf.emptyWindowQueries??0,
                terrainBatchHits:perf.terrainBatchHits??0,terrainPointsReused:perf.terrainPointsReused??0,
                terrainBatchRequests:perf.terrainBatchRequests??0,
                rejectionCounts:{...autoDiagnostics.rejectionCounts},
                geometryFailures:{...autoDiagnostics.geometryFailures},
                terrainBatches:autoDiagnostics.terrainBatches??0,
                terrainRoutes:autoDiagnostics.terrainRoutes??0,
                sampleFailed:autoDiagnostics.sampleFailed??0,retryableTerrain:!!autoDiagnostics.retryableTerrain,
                refinedCenterline:!!autoDiagnostics.refinedCenterline,
                loadedRoutes:lastRequestedRoutes?.length??0,admitted,ready:readyCount,pending:!!autoInFlightSignature||pending,
                spatialChunks:entries.length,primitives,instances:unknown?null:instances,vertices:unknown?null:vertices,
                triangles:unknown?null:triangles,estimatedBytes:unknown?null:bytes,rendered:null,culled:null,commands,gpuMs:null,
                apertureCount:activeApertureSpecs.length,apertureCapacity:apertureCapacity(),materialInstalls,materialReleases},collision:{meshBuilds:perf.meshBuilds,meshBuildMs:perf.meshBuildMs,
                meshTrianglesBuilt:perf.meshTrianglesBuilt,meshCacheHits:perf.meshCacheHits,queries:perf.collisionQueries,queryMs:perf.collisionQueryMs,
                cachedMeshes,cachedTriangles,enabled:collisionEnabled,automaticEnabled:autoEnabled}};
        }
        const attributionApi=(typeof module==='object'&&module.exports?require('../map/map_providers.js'):globalThis.FPVMapProviders)??{
            retainStaticCredit:(display,credit)=>display?.addStaticCredit?.(credit),
            releaseStaticCredit:(display,credit)=>display?.removeStaticCredit?.(credit)};
        const creditDisplay=viewer.cesiumWidget?.creditDisplay;
        const osmCredit=C.Credit?new C.Credit('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a>',true):null;
        let osmCredited=false;
        function syncTunnelCredits(){
            const usesOsm=value=>/OpenStreetMap|\bOSM\b/i.test(String(value?.source||''));
            const needed=!!osmCredit&&(usesOsm(model)||(autoEnabled&&autoModels.some(entry=>
                usesOsm(entry.model)||usesOsm(entry.fullSourceRoute))));
            if(needed===osmCredited)return;
            osmCredited=needed;
            if(needed)attributionApi?.retainStaticCredit(creditDisplay,osmCredit);
            else attributionApi?.releaseStaticCredit(creditDisplay,osmCredit);
        }
        const currentBudget=()=>AUTO_BUDGETS[autoProfile];
        function publishAutomatic(error=null){
            syncTunnelCredits();
            emit('tunnel-auto-mesh-status',{count:autoModels.length,active:autoEnabled,
                quality:'simulation-only',budget:currentBudget(),considered:autoDiagnostics.considered,
                skipped:autoDiagnostics.skipped,clipped:autoDiagnostics.clipped,
                error:error??autoDiagnostics.reason});
        }
        function createPrimitive(next){
            const d=perf,start=d?performance.now():0;
            const p=buildPrimitive(next);
            // Capture source-buffer sizes before Cesium releases geometryInstances.
            const g={instances:0,vertices:0,triangles:0,bytes:0,unknown:false};
            for(const child of children(p)){
                if(!child.geometryInstances){g.unknown=true;continue;}
                for(const instance of [].concat(child.geometryInstances)){
                    const geom=instance.geometry;if(!geom?.attributes?.position?.values||!geom.indices){g.unknown=true;continue;}
                    g.instances++;g.vertices+=geom.attributes.position.values.length/3;
                    g.triangles+=geom.indices.length/3;g.bytes+=geom.indices.byteLength;
                    for(const attribute of Object.values(geom.attributes))g.bytes+=attribute?.values?.byteLength??0;
                }
            }
            geometryStats.set(p,g);if(d){d.builds++;d.buildMs+=Math.max(0,performance.now()-start);}return p;
        }
        function buildPrimitive(next){
            if(next.blockedSegments?.length===next.sections?.length-1&&C.PrimitiveCollection)return new C.PrimitiveCollection();
            // Keep the collision triangle mesh unchanged. Draw the synthetic
            // tunnel with separate face materials and built-in road markings;
            // a single Cesium primitive batches all instances on mobile.
            const detailed=autoProfile!=='performance'&&autoProfile!=='compatibility'&&
                next.kind!=='georeferenced-trimesh'&&C.MaterialAppearance&&C.Material&&
                C.ComponentDatatype?.FLOAT;
            const detailedSurfaces=detailed?texturedSurfaceGeometries(C,next):null;
            const surfaces=detailedSurfaces??(next.kind==='georeferenced-trimesh'
                ? [{geometry:geometry(C,next),color:[75,120,133,255]}]
                : surfaceGeometries(C,next));
            let appearance=null;
            if(detailedSurfaces){
                try{appearance=new C.MaterialAppearance({material:new C.Material({fabric:{
                    type:'FPVProceduralTunnelSurface',source:TUNNEL_MATERIAL_SOURCE},
                    // MaterialAppearance consults the Material's translucency
                    // before its own flag. The custom Material defaults to
                    // translucent and otherwise disables depth writes even
                    // when its shader returns alpha=1 and depthMask is true.
                    translucent:false}),
                    translucent:false,closed:false,faceForward:true,
                    // Tunnel surfaces are solid, two-sided visual geometry.
                    // Explicitly write depth even with a custom material so
                    // distant terrain cannot show through a pale-looking wall.
                    renderState:{depthTest:{enabled:true},depthMask:true,
                        blending:{enabled:false},cull:{enabled:false}}});}
                catch(_){appearance=null;}
            }
            if(appearance&&C.PrimitiveCollection&&C.PerInstanceColorAppearance&&
                detailedSurfaces.some(surface=>surface.kind==='marking')){
                // The material shader previously processed paint with the
                // same st-band encoding as the walls. On real mobile GPUs
                // that could make lane lines disappear. Draw paint in an
                // independent opaque decal pass, 7.5 cm over the asphalt.
                // Bundle both primitives into one collection so the existing
                // cache, eviction and scene cleanup remain atomic.
                const collection=new C.PrimitiveCollection({destroyPrimitives:true});
                const base=detailedSurfaces.filter(surface=>surface.kind!=='marking');
                // UV preparation already produced the exact paint positions,
                // indices and colours. Reuse that geometry for this colour
                // pass instead of rebuilding every road, wall and roof merely
                // to discard all surfaces except the centre markings.
                const painted=detailedSurfaces.filter(surface=>surface.kind==='marking');
                collection.add(new C.Primitive({geometryInstances:base.map(surface=>
                    new C.GeometryInstance({geometry:surface.geometry})),
                    appearance,asynchronous:false,allowPicking:false}));
                collection.add(new C.Primitive({geometryInstances:painted.map(surface=>
                    new C.GeometryInstance({geometry:surface.geometry,attributes:{
                        color:C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromBytes(...surface.color))}})),
                    appearance:new C.PerInstanceColorAppearance({flat:true,
                        translucent:false,closed:false,renderState:{depthTest:{enabled:true},
                        depthMask:true,blending:{enabled:false},cull:{enabled:false}}}),
                    asynchronous:false,allowPicking:false}));
                return collection;
            }
            // The low-end mode intentionally retains lightweight solid colors.
            if(!appearance){
                return new C.Primitive({geometryInstances:surfaces.map(surface=>new C.GeometryInstance({
                    geometry:surface.geometry,attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(
                        C.Color.fromBytes(...surface.color))}})),
                    appearance:new C.PerInstanceColorAppearance({flat:true,translucent:false,closed:false,
                        renderState:{depthTest:{enabled:true},depthMask:true,
                            blending:{enabled:false},cull:{enabled:false}}}),
                    asynchronous:false,allowPicking:false});
            }
            return new C.Primitive({geometryInstances:surfaces.map(surface=>new C.GeometryInstance({
                geometry:surface.geometry,attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(
                    C.Color.fromBytes(...surface.color))}})),appearance,asynchronous:false,allowPicking:false});
        }
        function apertureCapacity(){
            return autoApertureMaterial&&scene.globe.material===autoApertureMaterial?
                slopeClipMaterials.get(autoApertureMaterial)?.capacity??0:0;
        }
        // Prepare the actual Globe material before the renderer primes shader
        // variants. Never install a dummy portal or take another layer's slot.
        function setFlightApertures(enabled){
            if(disposed||flightApertures===enabled)return;
            flightApertures=enabled;
            if(autoEnabled&&!model)updateAutoClipping();
        }
        function releaseAutoAperture(){
            const owned=autoApertureMaterial;
            if(owned)materialReleases++;
            if(owned&&scene.globe.material===owned)
                scene.globe.material=autoMaterialPrevious;
            if(activeApertureSpecs.length)apertureRevision++;
            autoApertureMaterial=null;autoMaterialPrevious=null;autoMaterialIdentity=null;activeApertureSpecs=[];
            autoDiagnostics.clipped=0;
            if(owned?.destroy){
                try{if(!owned.isDestroyed?.())owned.destroy();}catch(_){/* detached */}
            }
        }
        function installAutoAperture(spec,identity){
            const specs=(Array.isArray(spec)?spec:[spec]).filter(Boolean).slice(0,MAX_PORTAL_APERTURES);
            if((!specs.length&&!(flightApertures&&autoEnabled&&!model&&canReserveApertures()))||!C.Material||scene.context?.webgl2===false){
                releaseAutoAperture();return false;
            }
            const capacity=PORTAL_APERTURE_BUDGETS[autoProfile];
            if(autoApertureMaterial&&scene.globe.material===autoApertureMaterial&&
                slopeClipMaterials.get(autoApertureMaterial)?.capacity===capacity&&
                !scene.globe.clippingPlanes?.length&&!scene.globe.clippingPolygons?.length){
                if(autoMaterialIdentity===identity){autoDiagnostics.clipped=activeApertureSpecs.length;return true;}
                // Moving a cut, changing grade or adding a nearby bend changes
                // uniforms only. Reassigning Globe.material dirties every tile
                // shader, even when the replacement GLSL is identical.
                if(updateSlopeClipSpecs(C,autoApertureMaterial,specs,viewer.camera?.viewMatrix)){
                    autoMaterialIdentity=identity;
                    activeApertureSpecs=specs.map(value=>({...value,forward:{...value.forward}}));
                    apertureRevision++;
                    autoDiagnostics.clipped=specs.length;scene.requestRender?.();return true;
                }
            }
            releaseAutoAperture();
            // Other terrain layers keep their own material and clipping state.
            if(scene.globe.material||scene.globe.clippingPlanes?.length>0||
                scene.globe.clippingPolygons?.length>0)return false;
            try{
                const aperture=slopeClipMaterial(C,specs,viewer.camera?.viewMatrix,{capacity});
                if(!aperture)return false;
                autoMaterialPrevious=scene.globe.material;
                autoApertureMaterial=aperture;autoMaterialIdentity=identity;
                activeApertureSpecs=specs.map(value=>({...value,forward:{...value.forward}}));
                apertureRevision++;
                scene.globe.material=aperture;materialInstalls++;
                autoDiagnostics.clipped=specs.length;
                scene.requestRender?.();return true;
            }catch(error){
                releaseAutoAperture();
                autoDiagnostics.reason=`Portal surface clipping: ${String(error.message||error).slice(0,100)}`;
                return false;
            }
        }
        function releaseAutoPortals(){
            if(autoPortals){scene.primitives.remove(autoPortals);autoPortals=null;}
        }
        // Centerline endpoints are NOT surveyed portals. Mark the two open
        // ends visually without introducing a collision cap across the opening.
        function refreshPortalConflicts(){
            if(!sceneryPortalConflict&&!scenerySegmentConflict)return false;
            const rev=sceneryReplacementRevision();let changed=false;
            let canCheckSegments=null;
            for(const entry of autoModels){
                if(entry.portalConflictRevision===rev&&entry.portalConflictModel===entry.model)continue;
                entry.portalConflictRevision=rev;entry.portalConflictModel=entry.model;
                if(scenerySegmentConflict){
                    canCheckSegments??=sceneryHasBuildingReplacement();
                    const conflicts=[];
                    for(let i=0;canCheckSegments&&i<entry.model.sections.length-1;i++){
                        const probes=segmentConflictProbes(entry.model,i);if(!probes)continue;
                        try{const hit=scenerySegmentConflict(probes);if(hit)conflicts.push({segment:i,...hit});}catch(_){}
                    }
                    const blocked=conflicts.map(c=>c.segment);
                    if(JSON.stringify(blocked)!==JSON.stringify(entry.model.blockedSegments??[])){
                        // Commit the draw and physical mask together. Never keep
                        // invisible synthetic walls if the replacement succeeds.
                        const next={...entry.model,blockedSegments:blocked};
                        let primitive=null;
                        try{primitive=createPrimitive(next);primitive.show=entry.primitive.show;
                            scene.primitives.add(primitive);removePrimitive(entry.primitive);
                            entry.model=next;entry.primitive=primitive;entry.portalConflictModel=next;
                            entry.segmentConflicts=conflicts;entry.segmentConflictError=null;lastInterior=null;changed=true;
                        }catch(error){if(primitive)removePrimitive(primitive);entry.segmentConflictError=String(error.message??error);entry.portalConflictRevision=null;}
                    }else entry.segmentConflicts=conflicts;
                }
                const previous=entry.portalConflicts??[null,null];
                const next=[0,1].map(end=>{
                    const query=portalConflictProbes(entry.model,end);
                    if(!query)return null;
                    try{return sceneryPortalConflict?.(query.point,query.probes,query)??null;}catch(_){return null;}
                });
                entry.portalConflicts=next;
                if(JSON.stringify(previous)!==JSON.stringify(next))changed=true;
            }
            return changed;
        }
        function updateAutoPortals(){
            releaseAutoPortals();
            if(!autoModels.length||!C.PolylineCollection||!C.Material?.fromType)return;
            let collection=null;
            try{
                collection=new C.PolylineCollection();
                const material=C.Material.fromType('Color',{color:C.Color.fromBytes(255,174,44,255)});
                for(const entry of autoModels){
                    for(const end of [0,1]){
                        if(entry.model.portalEnds?.[end]===false||entry.portalConflicts?.[end]||entry.model.blockedSegments?.includes(end===0?0:entry.model.sections.length-2))continue;
                        const ring=ringAt(entry.model,end===0?0:entry.model.sections.length-1);
                        const positions=[...ring,ring[0]].map(p=>C.Cartesian3.fromDegrees(...p));
                        collection.add({positions,width:3,material});
                    }
                }
                scene.primitives.add(collection);autoPortals=collection;
            }catch(_){if(collection)scene.primitives.remove(collection);}
        }
        // A local aperture removes only steep rendered terrain triangles.
        // It never cuts a full source centerline or a vertical polygon column.
        function visibleFocusPoint(){
            const camera=viewer.camera;
            if(!camera)return null;
            // For an orbit camera the eye position can be hundreds of metres
            // from the tunnel shown in the centre of the screen. Use the
            // actual center-screen globe ray, with the viewport scan center
            // as a fallback. Flight mode intentionally uses the camera itself.
            if(!isSimulating()){
                const canvas=scene.canvas||viewer.canvas;
                const width=canvas?.clientWidth||canvas?.width;
                const height=canvas?.clientHeight||canvas?.height;
                if(width>0&&height>0&&camera.getPickRay&&C.Cartesian2&&
                    scene.globe.pick&&C.Cartographic?.fromCartesian){
                    try{
                        const ray=camera.getPickRay(new C.Cartesian2(width/2,height/2));
                        const hit=ray&&scene.globe.pick(ray,scene);
                        const target=hit&&C.Cartographic.fromCartesian(hit);
                        if(target&&[target.longitude,target.latitude].every(finite))
                            return {longitude:target.longitude/DEG,latitude:target.latitude/DEG,
                                height:target.height};
                    }catch(_){/* no pick on an unloaded terrain tile */}
                }
                if([lastRequestedCenter?.longitude,lastRequestedCenter?.latitude].every(finite))
                    return lastRequestedCenter;
            }
            const eye=camera.positionCartographic;
            if(eye&&[eye.longitude,eye.latitude,eye.height].every(finite))
                return {longitude:eye.longitude/DEG,latitude:eye.latitude/DEG,height:eye.height};
            return null;
        }
        function activeFlightEntry(){
            if(!isSimulating())return null;
            const camera=viewer.camera?.positionCartographic;
            if(!camera || ![camera.longitude,camera.latitude,camera.height].every(finite))return null;
            const p={longitude:camera.longitude/DEG,latitude:camera.latitude/DEG,height:camera.height};
            for(const entry of autoModels){
                if(!nearEntry(entry,p,p))continue;
                const section=closest(entry.model,p);
                if(section && !entry.model.blockedSegments?.includes(section.segment) && section.distance<=section.width/2+1 &&
                    p.height>=section.floor-1 && p.height<=section.floor+section.height+1)
                    return entry;
            }
            return null;
        }
        function updateAutoClipping(){
            if(!disposed&&!model&&autoEnabled&&!autoModels.length&&flightApertures){
                installAutoAperture([], '');return;
            }
            if(disposed||(!model&&(!autoEnabled||!autoModels.length))||
                model?.kind==='georeferenced-trimesh'){
                releaseAutoAperture();return;
            }
            const point=visibleFocusPoint(),candidates=[];
            const entries=model?[{model,key:`manual:${model.identity}`}]:autoModels;
            const flightEntry=model&&flight?entries[0]:activeFlightEntry();
            const interior=flightEntry&&point?flightClipSpecs(flightEntry.model,{
                ...point,heading:viewer.camera?.heading}).map((spec,index)=>({spec,
                priority:-1e6+index,id:`flight:${flightEntry.key}:${index}`})):[];
            const portals=[];
            const canvas=scene.canvas||viewer.canvas;
            const width=canvas?.clientWidth||canvas?.width,height=canvas?.clientHeight||canvas?.height;
            for(const entry of entries){
                if(entry.model.kind!=='tunnel')continue;
                for(const end of [0,1]){
                    if(entry.model.portalEnds?.[end]===false||entry.portalConflicts?.[end]||entry.model.blockedSegments?.includes(end===0?0:entry.model.sections.length-2))continue;
                    const section=end===0?entry.model.sections[0]:entry.model.sections.at(-1);
                    const gap=point?length(point,section):0;
                    // A centre-screen ray can hit a foreground slope hundreds
                    // of metres from a visible mouth. Keep all local visible
                    // portals eligible instead of only one within 110 metres.
                    if(point&&gap>1800)continue;
                    let priority=gap;
                    if(width>0&&height>0&&C.SceneTransforms?.worldToWindowCoordinates){
                        try{
                            const pixel=C.SceneTransforms.worldToWindowCoordinates(scene,C.Cartesian3.fromDegrees(
                                section.longitude,section.latitude,section.floorMetersWgs84+section.heightMeters*.5));
                            if(pixel&&[pixel.x,pixel.y].every(finite)){
                                const visible=pixel.x>=-width*.1&&pixel.x<=width*1.1&&
                                    pixel.y>=-height*.1&&pixel.y<=height*1.1;
                                priority=(visible?0:4000)+gap*.2+
                                    Math.hypot((pixel.x-width/2)/width,(pixel.y-height/2)/height)*60;
                            }
                        }catch(_){/* synthetic scenes and unloaded camera state use distance */}
                    }
                    const closeApproach=point&&isSimulating()&&gap<28&&
                        point.height>=section.floorMetersWgs84-3&&
                        point.height<=section.floorMetersWgs84+section.heightMeters+4;
                    const approachLength=closeApproach?Math.min(24,Math.max(9,gap+3)):null;
                    const spec=boundedClipSpec(entry.model,end,
                        approachLength===null?{}:{before:approachLength,after:26});
                    if(!spec)continue;
                    if(approachLength!==null){spec.below=2.5;spec.above+=1;}
                    portals.push({spec,priority,id:`portal:${entry.key}:${end}`,gap,owner:entry});
                }
            }
            const nearPortal=flightEntry&&point?portals.filter(candidate=>candidate.owner===flightEntry&&candidate.gap<28)
                .sort((a,b)=>a.gap-b.gap)[0]:null;
            if(nearPortal){
                nearPortal.priority=-2e6;
                const current=interior[0]?.spec;
                // Close to a mouth its measured portal already protects the
                // current straight bore. Reuse that slot for the upcoming bend,
                // retaining both the physical approach and curve on low budgets.
                if(current&&apertureContainsPoint(nearPortal.spec,point)&&
                    Math.abs(current.forward.east*nearPortal.spec.forward.east+
                        current.forward.north*nearPortal.spec.forward.north)>.97){
                    const portal=nearPortal.spec;
                    const endpoints=[-current.before,current.after].map(along=>({
                        longitude:current.longitude+current.forward.east*along/(R*DEG*Math.cos(current.latitude*DEG)),
                        latitude:current.latitude+current.forward.north*along/(R*DEG),
                        height:current.floor+(current.grade||0)*along+2}));
                    const projected=endpoints.map(p=>{const q=xy(p,portal);return q.x*portal.forward.east+q.y*portal.forward.north;});
                    const needed=Math.max(...projected)+.15;
                    // Replace a flight slot only when the portal covers its
                    // full useful span. Covering the camera alone leaves a
                    // short uncut gap immediately before a low-budget bend.
                    if(needed<=45&&projected.every((along,i)=>Math.abs(
                        endpoints[i].height-2-(portal.floor+(along<0?
                            portal.approachGrade??portal.grade??0:portal.grade??0)*along))<.3)){
                        portal.after=Math.max(portal.after,needed);
                        if(endpoints.every(p=>apertureContainsPoint(portal,p)))interior.shift();
                    }
                }
            }
            candidates.push(...interior,...portals);
            candidates.sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
            const selected=candidates.slice(0,PORTAL_APERTURE_BUDGETS[autoProfile]);
            const identity=selected.map(({id,spec})=>`${id}:${JSON.stringify(spec)}`).join('|');
            // No native plane/polygon fallback: both would discard flat roads
            // before the shared slope guard could protect their fragments.
            installAutoAperture(selected.map(candidate=>candidate.spec),identity);
        }
        function updateApertureFrame(){
            if(disposed)return;
            if(flightApertures&&!model&&autoEnabled&&!activeApertureSpecs.length&&autoApertureMaterial&&
                (!canReserveApertures()||scene.globe.material!==autoApertureMaterial||
                scene.globe.clippingPlanes?.length||scene.globe.clippingPolygons?.length))releaseAutoAperture();
            if(!model&&(!autoEnabled||!autoModels.length))return;
            updateSlopeClipMaterial(C,autoApertureMaterial,viewer.camera?.viewMatrix);
            const instant=now();if(instant-lastClipCheck<400)return;
            lastClipCheck=instant;
            if(refreshPortalConflicts())updateAutoPortals();
            updateAutoClipping();
        }
        const removeAutoClipFrame=externalPortalUpdate?null:scene.preUpdate?.addEventListener?.(updateApertureFrame);
        function clearAuto(){
            ++autoRevision;lastAutoSignature=null;autoInFlightSignature=null;
            emptyScanPoint=null;emptyScanAt=-Infinity;
            autoCompletedAt=-Infinity;releaseAutoAperture();releaseAutoPortals();
            for(const entry of autoModels)removePrimitive(entry.primitive);
            autoModels=[];lastInterior=null;lastRequestedRoutes=null;lastRequestedCenter=null;
            autoDiagnostics={considered:0,skipped:0,reason:null,clipped:0};
            scene.requestRender?.();publishAutomatic();
        }
        // Keep one bounded, overlapping tunnel window around the current camera
        // or prefetch target. Source-way ends alone are potential portals;
        // viewport/corridor boundaries must never become portal caps.
        function boundedRoute(route,center,includeFlightPoint=null){
            if(!Array.isArray(route?.coordinates)||route.coordinates.length<2)return null;
            const coordinates=route.coordinates;
            if(!coordinates.every(p=>Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(finite)))return null;
            const cumulative=[0];
            for(let i=1;i<coordinates.length;i++)cumulative.push(cumulative.at(-1)+length(
                {longitude:coordinates[i-1][0],latitude:coordinates[i-1][1]},
                {longitude:coordinates[i][0],latitude:coordinates[i][1]}));
            const full=cumulative.at(-1);
            if(full<1)return null;
            const origin={longitude:coordinates[0][0],latitude:coordinates[0][1]};
            const anchor=center||origin,at=xy(anchor,origin);
            let best=Infinity,along=0;
            // Project the actual flight location onto ALL source segments.
            // Snapping to the nearest OSM vertex loses long/curved roadways,
            // especially the sparse Gotthard tunnel source centreline.
            for(let i=1;i<coordinates.length;i++){
                const a=xy({longitude:coordinates[i-1][0],latitude:coordinates[i-1][1]},origin);
                const b=xy({longitude:coordinates[i][0],latitude:coordinates[i][1]},origin);
                const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
                if(den<.001)continue;
                const t=Math.max(0,Math.min(1,((at.x-a.x)*dx+(at.y-a.y)*dy)/den));
                const gap=Math.hypot(at.x-a.x-t*dx,at.y-a.y-t*dy);
                if(gap<best){best=gap;along=cumulative[i-1]+t*(cumulative[i]-cumulative[i-1]);}
            }
            if(!finite(best))return null;
            let start=Math.max(0,along-900),end=Math.min(full,along+900);
            if(includeFlightPoint){
                const flight=xy(includeFlightPoint,origin);
                let nearest=Infinity,flightAlong=0;
                for(let i=1;i<coordinates.length;i++){
                    const a=xy({longitude:coordinates[i-1][0],latitude:coordinates[i-1][1]},origin),
                        b=xy({longitude:coordinates[i][0],latitude:coordinates[i][1]},origin),
                        dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
                    if(den<.001)continue;
                    const t=Math.max(0,Math.min(1,((flight.x-a.x)*dx+(flight.y-a.y)*dy)/den)),
                        gap=Math.hypot(flight.x-a.x-t*dx,flight.y-a.y-t*dy);
                    if(gap<nearest){nearest=gap;flightAlong=cumulative[i-1]+t*(cumulative[i]-cumulative[i-1]);}
                }
                // A prefetch begins 480 m before the old end, whereas its
                // ordinary forward window begins only 350 m before that end.
                // Include the occupied corridor so a fast response is usable
                // immediately instead of being rejected by flight pinning.
                const inclusiveStart=Math.max(0,Math.min(start,flightAlong-120)),
                    inclusiveEnd=Math.min(full,Math.max(end,flightAlong+120));
                if(nearest<=(route.widthMeters||6)/2+1.5&&inclusiveEnd-inclusiveStart<=MAX_LENGTH-5){
                    start=inclusiveStart;end=inclusiveEnd;
                }
            }
            if(end-start<1)return null;
            const atDistance=distance=>{
                let low=0,high=cumulative.length-1;
                while(low<high-1){const mid=(low+high)>>1;
                    if(cumulative[mid]<distance)low=mid;else high=mid;}
                const edge=Math.min(cumulative.length-2,low);
                const step=cumulative[edge+1]-cumulative[edge];
                const t=step>0?Math.max(0,Math.min(1,(distance-cumulative[edge])/step)):0;
                return [coordinates[edge][0]+(coordinates[edge+1][0]-coordinates[edge][0])*t,
                    coordinates[edge][1]+(coordinates[edge+1][1]-coordinates[edge][1])*t];
            };
            const raw=[atDistance(start)];
            for(let i=1;i<cumulative.length-1;i++){
                // A moving boundary can land centimetres from an original
                // source vertex. Do not create a <0.5 m section that the
                // physical model correctly rejects as unusable.
                if(cumulative[i]>start+.55&&cumulative[i]<end-.55&&length(
                    {longitude:raw.at(-1)[0],latitude:raw.at(-1)[1]},
                    {longitude:coordinates[i][0],latitude:coordinates[i][1]})>=.55)raw.push(coordinates[i]);
            }
            raw.push(atDistance(end));
            const distances=[0];
            for(let i=1;i<raw.length;i++)distances.push(distances.at(-1)+length(
                {longitude:raw[i-1][0],latitude:raw[i-1][1]},
                {longitude:raw[i][0],latitude:raw[i][1]}));
            const span=distances.at(-1);
            if(span<.5)return null;
            const desired=1+distances.slice(1).reduce((n,d,i)=>
                n+Math.max(1,Math.ceil((d-distances[i])/35)),0);
            const sampled=[];
            if(desired<=MAX_SECTIONS){
                sampled.push(raw[0]);
                for(let i=1;i<raw.length;i++){
                    const steps=Math.max(1,Math.ceil((distances[i]-distances[i-1])/35));
                    for(let j=1;j<=steps;j++){
                        const t=j/steps;
                        sampled.push([raw[i-1][0]+(raw[i][0]-raw[i-1][0])*t,
                            raw[i-1][1]+(raw[i][1]-raw[i-1][1])*t]);
                    }
                }
            }else{
                const count=Math.min(MAX_SECTIONS,Math.max(2,Math.ceil(span/30)+1));
                let edge=0;
                for(let i=0;i<count;i++){
                    const distance=span*i/(count-1);
                    while(edge<distances.length-2&&distances[edge+1]<distance)edge++;
                    const step=distances[edge+1]-distances[edge]||1;
                    const t=Math.max(0,Math.min(1,(distance-distances[edge])/step));
                    sampled.push([raw[edge][0]+(raw[edge+1][0]-raw[edge][0])*t,
                        raw[edge][1]+(raw[edge+1][1]-raw[edge][1])*t]);
                }
            }
            const startReal=start<.5,endReal=full-end<.5;
            return {...route,coordinates:sampled,partial:!startReal||!endReal,
                portalEnds:[startReal&&route.portalEnds?.[0]!==false,endReal&&route.portalEnds?.[1]!==false],
                originalEndpoints:[coordinates[0],coordinates.at(-1)],
                originalPortalSegments:[coordinates.slice(0,2),coordinates.slice(-2).reverse()],
                profileStartDistance:start,profileTotalDistance:full};
        }
        function candidateDistance(route,center){
            if(!center)return 0;
            let closestDistance=Infinity;
            for(const p of route.coordinates||[]){
                const distance=length({longitude:p[0],latitude:p[1]},center);
                if(distance<closestDistance)closestDistance=distance;
            }
            return closestDistance;
        }
        function routeSignature(route){
            const coords=route.coordinates;
            return `${route.id}:${coords.length}:${coords[0].join(',')}:${coords.at(-1).join(',')}:`+
                JSON.stringify([route.junctionEndpoints||[],route.junctions||[],
                    route.roadApproachKinds||[],route.roadApproaches||[],route.widthMeters,route.heightMeters,route.profile,route.dimensionIntervals,route.dimensionSources,route.generationAllowed,route.legacyAttributesMissing,route.nonMotorized,route.explicitlySubsurface]);
        }
        function entryBounds(next){
            const sections=next.sections;
            const lons=sections.map(s=>s.longitude),lats=sections.map(s=>s.latitude);
            const west=Math.min(...lons),east=Math.max(...lons),south=Math.min(...lats),north=Math.max(...lats);
            const margin=28+Math.max(...sections.map(s=>s.widthMeters))/2+.5,
                latitudeMargin=margin/(R*DEG),longitudeMargin=latitudeMargin/Math.cos(north*DEG);
            return {west:west-.0001,east:east+.0001,south:south-.0001,north:north+.0001,
                // Include every bounded 24 m portal approach and the body
                // width. The detailed section search is needed only nearby.
                floorSearch:{west:west-longitudeMargin,east:east+longitudeMargin,
                    south:south-latitudeMargin,north:north+latitudeMargin}};
        }
        function nearEntry(entry,a,b){
            if(![a?.longitude,a?.latitude,b?.longitude,b?.latitude].every(finite))return false;
            const box=entry.bounds;
            return Math.max(a.longitude,b.longitude)>=box.west&&
                Math.min(a.longitude,b.longitude)<=box.east&&
                Math.max(a.latitude,b.latitude)>=box.south&&
                Math.min(a.latitude,b.latitude)<=box.north;
        }
        // Use already rendered terrain tiles wherever possible. Only the
        // missing points require the (potentially slow) provider query.
        function portalApproaches(route){
            const points=route.coordinates;
            const distances=[4,8,12,16,20];
            const outside=(atEnd,metres)=>{
                const a=atEnd?points.at(-1):points[0],b=atEnd?points.at(-2):points[1];
                const heading=xy({longitude:a[0],latitude:a[1]},
                    {longitude:b[0],latitude:b[1]});
                const distance=Math.hypot(heading.x,heading.y)||1;
                return {longitude:a[0]+heading.x/distance*metres/(R*DEG*Math.cos(a[1]*DEG)),
                    latitude:a[1]+heading.y/distance*metres/(R*DEG)};
            };
            return [0,1].flatMap(end=>{
                const road=route.portalEnds?.[end]===false?null:route.roadApproaches?.[end];
                if(Array.isArray(road)&&road.length===5&&road.every(p=>
                    Array.isArray(p)&&p.length===2&&p.every(finite)))
                    return road.map(p=>({longitude:p[0],latitude:p[1]}));
                // Legacy offline indices have no connected-road geometry.
                // This is only a terrain fallback, never claimed as a verified
                // road measurement or as proof of a portal's location.
                return distances.map(distance=>outside(end===1,distance));
            });
        }
        function portalCrossSlopes(route){
            const points=route.coordinates,width=Math.min(15,route.widthMeters||6);
            return [false,true].flatMap(end=>{
                const a=end?points.at(-1):points[0],b=end?points.at(-2):points[1];
                const segment=xy({longitude:b[0],latitude:b[1]},
                    {longitude:a[0],latitude:a[1]});
                const magnitude=Math.hypot(segment.x,segment.y)||1;
                const offset=width/2+1;
                return [-offset,offset].map(side=>({
                    longitude:a[0]-segment.y/magnitude*side/(R*DEG*Math.cos(a[1]*DEG)),
                    latitude:a[1]+segment.x/magnitude*side/(R*DEG)
                }));
            });
        }
        // A failed cover check frequently triggers overlapping background
        // windows. Reuse complete, identical provider batches only. Never
        // retain rendered heights, bridge picks, failed fits or decisions.
        const terrainBatchesByKey=new Map();
        let terrainOwner=null,terrainPointCount=0;
        async function automaticTerrain(points){
            const owner=terrainSampleOwner();
            if(owner!==terrainOwner){
                terrainBatchesByKey.clear();terrainPointCount=0;terrainOwner=owner;
            }
            const eligible=owner&&points.length>0&&points.length<=1024&&
                points.every(p=>finite(p.longitude)&&finite(p.latitude));
            const key=eligible?points.map(p=>p.longitude+','+p.latitude).join('|'):null;
            const cached=key&&terrainBatchesByKey.get(key);
            if(cached){
                const age=now()-cached.at;
                if(age>=0&&age<90000){
                    if(perf){
                        perf.terrainBatchHits=(perf.terrainBatchHits??0)+1;
                        perf.terrainPointsReused=(perf.terrainPointsReused??0)+points.length;
                    }
                    return cached.heights.slice();
                }
                terrainPointCount-=cached.heights.length;terrainBatchesByKey.delete(key);
            }
            if(perf)perf.terrainBatchRequests=(perf.terrainBatchRequests??0)+1;
            const heights=await sampleTerrain(points);
            if(key&&!disposed&&terrainOwner===owner&&terrainSampleOwner()===owner&&
                Array.isArray(heights)&&heights.length===points.length&&
                points.every((_,i)=>finite(heights[i]))&&!terrainBatchesByKey.has(key)){
                while(terrainPointCount+points.length>4096||terrainBatchesByKey.size>=64){
                    const oldest=terrainBatchesByKey.keys().next().value;
                    terrainPointCount-=terrainBatchesByKey.get(oldest).heights.length;
                    terrainBatchesByKey.delete(oldest);
                }
                terrainBatchesByKey.set(key,{at:now(),heights:heights.slice()});
                terrainPointCount+=points.length;
            }
            return heights;
        }
        async function elevations(routeBatch,signal,refineCenterline=false,automatic=false){
            const sourceEndpoints=route=>{
                if(!route.partial)return [];
                const ends=(route.originalEndpoints||[]).map(p=>({longitude:p[0],latitude:p[1]}));
                const edges=route.originalPortalSegments;
                if(!Array.isArray(edges)||edges.length!==2)return ends;
                const begin=portalApproaches({coordinates:edges[0],
                    roadApproaches:[route.roadApproaches?.[0],null]}).slice(0,5);
                const end=portalApproaches({coordinates:[edges[1][1],edges[1][0]],
                    roadApproaches:[null,route.roadApproaches?.[1]]}).slice(5,10);
                return [...ends,...begin,...end];
            };
            const allPoints=routeBatch.flatMap(entry=>[...entry.route.coordinates.map(p=>
                ({longitude:p[0],latitude:p[1]})),...portalApproaches(entry.route),
                ...portalCrossSlopes(entry.route),...sourceEndpoints(entry.route)]);
            const heights=allPoints.map(p=>{
                try{
                    const result=scene.globe.getHeight?.(C.Cartographic.fromDegrees(p.longitude,p.latitude));
                    return finite(result)?result:null;
                }catch(_){return null;}
            });
            // Never fit five road samples drawn from different terrain LODs.
            // getHeight is the currently rendered mesh, which can still be a
            // coarse cliff/roof tile. Query every approach together using the
            // detailed provider, including the original ends of cropped ways.
            const requested=new Set(),reused=new Set();let probeOffset=0;
            for(const {route} of routeBatch){
                const count=route.coordinates.length;
                // A failed fit can be caused by a coarse rendered centreline.
                // Retry the same window with one consistent provider profile.
                if(refineCenterline)for(let i=0;i<count;i++){
                    requested.add(probeOffset+i);heights[probeOffset+i]=null;
                }
                const extras=14+(route.partial?(route.originalPortalSegments?12:2):0);
                for(let i=0;i<extras;i++){
                    const index=probeOffset+count+i;
                    if(i>=14&&route.resolvedSourceEndpointHeights&&i-14<route.resolvedSourceEndpointHeights.length){
                        heights[index]=route.resolvedSourceEndpointHeights[i-14];reused.add(index);continue;
                    }
                    requested.add(index);heights[index]=null;
                }
                probeOffset+=count+extras;
            }
            for(let i=0;i<heights.length;i++)if(heights[i]===null&&!reused.has(i))requested.add(i);
            const missing=[...requested].sort((a,b)=>a-b);
            let terrainError=null;
            if(missing.length){
                try{
                    const points=missing.map(i=>allPoints[i]);
                    const sampled=automatic?await automaticTerrain(points):await sampleTerrain(points,signal);
                    if(Array.isArray(sampled))for(let j=0;j<missing.length;j++){
                        if(finite(sampled[j]))heights[missing[j]]=sampled[j];
                    }
                }catch(error){terrainError=String(error.message||error);}
            }
            // All five approach samples must describe the same native bridge
            // surface. Never mix a partial deck profile with valley terrain,
            // or allow a tunnel roof, building or tree to establish road level.
            const selected=getDeckTileset?.();
            const nativePicking=!!selected&&selected.show!==false&&typeof scene.pickFromRay==='function'&&
                C.Ray&&typeof C.Cartesian3==='function'&&C.Cartographic?.fromCartesian;
            const legacyPicking=!getDeckTileset&&scene.sampleHeightSupported&&typeof scene.sampleHeight==='function';
            for(const {route} of routeBatch)route.bridgeDeckSampled=route.resolvedSourceEndpointHeights?
                route.resolvedBridgeDeckSampled?.slice()||[false,false]:[false,false];
            if((nativePicking||legacyPicking)&&routeBatch.some(({route})=>!route.resolvedSourceEndpointHeights&&route.roadApproachKinds?.includes('bridge'))){
                // Public ray/height queries render an offscreen scene pass.
                // Discovery can originate in preUpdate; unwind it first.
                await new Promise(resolve=>setTimeout(resolve,0));
                signal?.throwIfAborted?.();
                let offset=0;
                const excluded=autoModels.map(entry=>entry.primitive);
                if(primitive)excluded.push(primitive);
                if(nativePicking)for(let i=0;i<(scene.primitives?.length||0);i++){
                    const item=scene.primitives.get?scene.primitives.get(i):scene.primitives[i];
                    if(item&&item!==selected&&!excluded.includes(item))excluded.push(item);
                }
                const bridgeCodes=new Set([200,300,400,450,600]);
                for(const entry of routeBatch){
                    if(disposed)break;
                    const route=entry.route,count=route.coordinates.length;
                    if(route.resolvedSourceEndpointHeights){
                        offset+=count+14+(route.partial?(route.originalPortalSegments?12:2):0);continue;
                    }
                    const realRoadPoints=portalApproaches(route);
                    const globalRoadPoints=route.partial&&route.originalPortalSegments?
                        [...portalApproaches({coordinates:route.originalPortalSegments[0],
                            roadApproaches:[route.roadApproaches?.[0],null]}).slice(0,5),
                        ...portalApproaches({coordinates:[route.originalPortalSegments[1][1],
                            route.originalPortalSegments[1][0]],
                            roadApproaches:[null,route.roadApproaches?.[1]]}).slice(5)]:null;
                    for(let end=0;end<2;end++){
                        if(route.roadApproachKinds?.[end]!=='bridge')continue;
                        // True endpoint of the original way: for a moving
                        // 1.8 km window this is *not* the cropped window end.
                        const real=route.portalEnds?.[end]!==false;
                        const points=globalRoadPoints??(real?realRoadPoints:null);
                        if(!points)continue;
                        const distinct=points.slice(end*5,end*5+5);
                        if(distinct.length!==5||distinct.some((p,i)=>i&&distinct.slice(0,i).some(q=>length(p,q)<.2)))continue;
                        const at=offset+(globalRoadPoints?
                            count+14+2+end*5:count+end*5);
                        const sampled=[],nativeIds=[];
                        for(let i=0;i<5;i++){
                            const point=points[end*5+i];
                            try{
                                let height=null;
                                if(nativePicking){
                                    if(getDeckTileset()!==selected||selected.show===false)break;
                                    const lon=point.longitude*DEG,lat=point.latitude*DEG;
                                    const hit=scene.pickFromRay(new C.Ray(C.Cartesian3.fromDegrees(
                                        point.longitude,point.latitude,6000),new C.Cartesian3(
                                            -Math.cos(lat)*Math.cos(lon),-Math.cos(lat)*Math.sin(lon),-Math.sin(lat))),excluded,.4);
                                    const feature=hit?.object;
                                    const code=feature?.getProperty?.('KUNSTBAUTE')??feature?.getProperty?.('kunstbaute');
                                    if(!bridgeCodes.has(Number(code))||feature?.tileset&&feature.tileset!==selected){
                                        sampled.push(null);continue;
                                    }
                                    height=hit.position&&C.Cartographic.fromCartesian(hit.position)?.height;
                                    const id=feature.getProperty('UUID')??feature.getProperty('OBJECTID');
                                    if(id!=null)nativeIds.push(String(id));
                                }else height=scene.sampleHeight(C.Cartographic.fromDegrees(
                                    point.longitude,point.latitude),excluded,.4);
                                const terrain=heights[at+i];
                                // Native metadata proves a bridge where its
                                // abutment meets terrain or a coarse cliff
                                // cell lies slightly above the road. The
                                // legacy path has no such classification.
                                sampled.push(finite(height)&&finite(terrain)&&
                                    (nativePicking?height-terrain>=-6&&height-terrain<=250:
                                        height-terrain>1&&height-terrain<150)?height:null);
                            }catch(_){sampled.push(null);}
                        }
                        if(nativePicking){
                            // At most five offscreen render passes occupy one
                            // turn, even for a three-route sampling batch.
                            await new Promise(resolve=>setTimeout(resolve,0));
                            signal?.throwIfAborted?.();
                            if(disposed)break;
                        }
                        if(sampled.length===5&&sampled.every(finite)&&
                            (!nativePicking||nativeIds.length===5&&new Set(nativeIds).size===1)&&
                            Math.max(...sampled)-Math.min(...sampled)<6){
                            for(let i=0;i<5;i++)heights[at+i]=sampled[i];
                            route.bridgeDeckSampled[end]=true;
                        }
                    }
                    offset+=count+14+(route.partial?(route.originalPortalSegments?12:2):0);
                    signal?.throwIfAborted?.();
                }
            }
            return {heights,terrainError};
        }
        // getHeight() reflects the currently rendered terrain LOD. A coarse
        // mountain tile can place one centreline sample in a ravine while the
        // detailed provider resolves the tunnel roof. Only retry the actual
        // offending points, once, with bounded centre + shoulder probes.
        // Genuine valleys and unavailable detailed terrain remain rejected.
        async function proceduralWithTerrainCheck(route,heights,options,signal){
            try{return procedural(route,heights,options);}
            catch(error){
                const suspects=error?.code==='TUNNEL_TERRAIN_ELEVATION_CONFLICT'?
                    error.suspects:null;
                if(!Array.isArray(suspects)||!suspects.length||suspects.length>8||
                    !suspects.every(item=>Number.isInteger(item.index)&&
                        item.index>0&&item.index<route.coordinates.length-1&&finite(item.floor)))throw error;
                const samples=[];
                for(const {index,widthMeters} of suspects){
                    const width=Math.min(15,Math.max(1.5,widthMeters||options.widthMeters||6));
                    const current=route.coordinates[index],a=route.coordinates[index-1],
                        b=route.coordinates[index+1],vector=xy({longitude:b[0],latitude:b[1]},
                            {longitude:a[0],latitude:a[1]});
                    const mag=Math.hypot(vector.x,vector.y);
                    if(mag<.5)throw error;
                    const normal={east:-vector.y/mag,north:vector.x/mag};
                    const point=(offset)=>({longitude:current[0]+normal.east*offset/
                        (R*DEG*Math.cos(current[1]*DEG)),latitude:current[1]+normal.north*offset/(R*DEG)});
                    const shoulder=width/2+1;
                    samples.push(point(0),point(-shoulder),point(shoulder));
                }
                let checked;
                try{signal?.throwIfAborted?.();checked=await sampleTerrain(samples,signal);
                    signal?.throwIfAborted?.();}
                catch(_){throw error;}
                if(!Array.isArray(checked)||checked.length!==samples.length||!checked.every(finite))throw error;
                const corrected=heights.slice();let count=0;
                for(let j=0;j<suspects.length;j++){
                    const {index,floor,heightMeters}=suspects[j];
                    const [center,left,right]=checked.slice(j*3,j*3+3);
                    // Both shoulders independently corroborate the detailed
                    // value. Do not construct a sky tube from a single high
                    // tile surrounded by a genuine steep-sided gorge.
                    if(Math.max(Math.abs(center-left),Math.abs(center-right))>8||
                        center<floor+(heightMeters||options.heightMeters||5)+.65||
                        center<=heights[index]+2)throw error;
                    corrected[index]=center;count++;
                }
                const model=procedural(route,corrected,options);
                model.terrainRefinedSamples=count;
                return model;
            }
        }
        async function setAutomaticRoutes(routes,center){
            const d=perf,start=d?performance.now():0;if(d)d.routeUpdates++;
            try{const result=await setAutomaticRoutesInternal(routes,center);if(d&&result.reused)d.reusedUpdates++;return result;}
            finally{if(d)d.routeUpdateWallMs+=Math.max(0,performance.now()-start);}
        }
        async function setAutomaticRoutesInternal(routes,center){
            if(disposed||!autoEnabled)return {count:autoModels.length};
            if(!Array.isArray(routes)||routes.length>160)throw Error('Invalid automatic tunnel routes');
            lastRequestedRoutes=routes;lastRequestedCenter=center;
            const budget=currentBudget();
            const resident=new Set(autoModels.flatMap(e=>e.model.mergedRouteIds||[e.id]));
            const rank=r=>candidateDistance(r,center)-(resident.has(r.id)?24:0);
            const cameraAtRequest=viewer.camera?.positionCartographic;
            const flightAtRequest=isSimulating()&&cameraAtRequest&&
                [cameraAtRequest.longitude,cameraAtRequest.latitude,cameraAtRequest.height].every(finite)?
                {longitude:cameraAtRequest.longitude/DEG,latitude:cameraAtRequest.latitude/DEG,height:cameraAtRequest.height}:null;
            const occupiedAtRequest=flightAtRequest&&autoModels.find(entry=>inside(entry.model,flightAtRequest));
            const incomingIds=new Set(routes.map(route=>route.id)),contextIds=new Set(),context=new Map(routes.map(route=>[route.id,route]));
            if(occupiedAtRequest&&(occupiedAtRequest.model.mergedRouteIds||[occupiedAtRequest.id]).some(id=>incomingIds.has(id))){
                // A forward query can omit an earlier source fragment. Its
                // established outer portal still anchors the occupied bore
                // (Gotthard's 420 m north fragment plus the 16 km main way).
                for(const route of occupiedAtRequest.sourceRoutes||[]){
                    contextIds.add(route.id);
                    if(!context.has(route.id))context.set(route.id,route);
                }
            }
            const ranked=[...context.values()].filter(r=>r?.generationAllowed!==false&&(r?.kind==='tunnel'||r?.kind==='underpass')&&
                Array.isArray(r.coordinates)&&r.coordinates.length>=2).slice().sort((a,b)=>
                    Number(contextIds.has(b.id))-Number(contextIds.has(a.id))||rank(a)-rank(b)||String(a.id).localeCompare(String(b.id))).slice(0,160);
            const eligible=[];let skipped=Math.max(0,routes.length-ranked.length);
            const earlyRejected=routes.filter(r=>r?.generationAllowed===false).slice(0,16).map(r=>({id:String(r.id),category:'source-classification',retryable:false,reason:r.exclusionReason??'not a closed bore'}));
            const connected=joinConnectedRoutes(ranked.map(route=>({id:route.id,key:route.id,
                route,sourceRoutes:[route]})));
            const connectedRank=entry=>Math.min(...entry.sourceRoutes.map(rank));
            connected.entries.sort((a,b)=>connectedRank(a)-connectedRank(b)||String(a.id).localeCompare(String(b.id)));
            const topology=connectTunnelJunctions(connected.entries);
            for(const sourceEntry of topology.entries){
                const route=sourceEntry.route;
                const prior=autoModels.find(entry=>entry.id===route.id),
                    includeFlight=prior&&flightAtRequest&&inside(prior.model,flightAtRequest)?flightAtRequest:null;
                const bounded=boundedRoute(route,center,includeFlight);
                if(!bounded){
                    skipped++;
                    if(earlyRejected.length<16)earlyRejected.push({id:String(route.id),
                        category:'source-geometry',retryable:false,
                        reason:'Source window cannot be modeled with available centreline geometry'});
                    continue;
                }
                const sourceProfileIdentity=JSON.stringify([route.coordinates,route.coveredIntervals||[],
                    route.roadApproaches||[],route.roadApproachKinds||[],route.junctionEndpoints||[],route.widthMeters,route.heightMeters,route.profile,route.dimensionIntervals,route.dimensionSources,route.generationAllowed,route.legacyAttributesMissing,route.nonMotorized,route.explicitlySubsurface]);
                const awayFromPortals=includeFlight&&[route.coordinates[0],route.coordinates.at(-1)].every(p=>
                    length(includeFlight,{longitude:p[0],latitude:p[1]})>60);
                if(bounded.partial&&awayFromPortals&&prior?.sourceProfileIdentity===sourceProfileIdentity&&
                    prior.sourceEndpointHeights?.length>=2&&prior.sourceEndpointHeights.slice(0,2).every(finite)){
                    bounded.resolvedSourceEndpointHeights=prior.sourceEndpointHeights;
                    bounded.resolvedBridgeDeckSampled=prior.bridgeDeckSampled;
                    bounded.bridgeDeckSampled=prior.bridgeDeckSampled?.slice()||[false,false];
                }
                eligible.push({id:route.id,route:bounded,sourceRoutes:sourceEntry.sourceRoutes,sourceProfileIdentity,
                    fullSourceRoute:route,
                    key:routeSignature(bounded)});
            }
            const grouped=mergeParallelRoutes(eligible);
            const candidates=[],orderedIds=new Set(),activeIds=new Set();
            const candidateById=new Map(grouped.entries.map(entry=>[entry.id,entry]));
            const orderCandidate=entry=>{
                if(orderedIds.has(entry.id)||activeIds.has(entry.id))return;
                activeIds.add(entry.id);
                for(const node of entry.route.junctionEndpoints||[])
                    if(node&&candidateById.has(node.routeId))orderCandidate(candidateById.get(node.routeId));
                activeIds.delete(entry.id);orderedIds.add(entry.id);candidates.push(entry);
            };
            // Preserve camera proximity for independent ways while satisfying
            // the actual underground height dependencies before each branch.
            grouped.entries.sort((a,b)=>connectedRank(a)-connectedRank(b)||String(a.id).localeCompare(String(b.id)));
            grouped.entries.forEach(orderCandidate);
            // Even an empty candidate list is specific to a geographic
            // vicinity; do not keep distant meshes because two areas share
            // the same empty-route signature.
            const cell=center&&[center.longitude,center.latitude].every(finite)
                ?`${Math.round(center.longitude*500)}:${Math.round(center.latitude*500)}`:'none';
            const signature=`${autoProfile}|${cell}|${candidates.map(e=>e.key).join('|')}`;
            // Repeated cached scans used to cancel active terrain requests and
            // restart a multi-batch rebuild, causing tunnels to disappear.
            if(signature===autoInFlightSignature)
                return {count:autoModels.length,pending:true};
            const retryEmpty=signature===lastAutoSignature&&!autoModels.length&&autoDiagnostics.retryableTerrain;
            // An empty viewport can be followed by a *different* local
            // window. Give that window a consistent detailed profile if the
            // previous fit failed on terrain-dependent geometry. Never infer
            // cover or change the allowed grade from a failed fit.
            const retryFit=!autoModels.length&&autoDiagnostics.fitConflict&&
                signature!==lastAutoSignature&&isSimulating();
            const refine=!!((retryEmpty&&autoDiagnostics.elevationConflict)||retryFit);
            if(signature===lastAutoSignature&&now()-autoCompletedAt<(retryEmpty?2500:20000))
                return {count:autoModels.length,reused:true};
            const token=++autoRevision;
            autoInFlightSignature=signature;
            const previous=new Map(autoModels.map(entry=>[entry.key,entry]));
            const previousById=new Map(autoModels.map(entry=>[entry.id,entry]));
            const closeEnough=(old,entry)=>{
                if(!old||!old.model.sections?.length)return false;
                // A shared source ID is NOT proof that a new 1.8-km window is
                // covered by the resident mesh (Gotthard / long Alpine ways).
                // Both requested window ends must lie on the old segments.
                const sections=old.model.sections;
                const distToLine=coordinate=>{
                    const origin=sections[0];
                    const p=xy({longitude:coordinate[0],latitude:coordinate[1]},origin);
                    let min=Infinity;
                    for(let i=1;i<sections.length;i++){
                        const a=xy(sections[i-1],origin),b=xy(sections[i],origin);
                        const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
                        if(den<.001)continue;
                        const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/den));
                        min=Math.min(min,Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy));
                    }
                    return min;
                };
                return distToLine(entry.route.coordinates[0])<2 &&
                    distToLine(entry.route.coordinates.at(-1))<2;
            };
            const chosen=[],added=[];
            const errors=new Map(),skippedRoutes=earlyRejected.slice();
            const rejectionCounts={terrain:0,elevation:0,geometry:0};
            const geometryFailures={cover:0,grade:0,approach:0,junction:0,bridge:0,other:0};
            let terrainBatches=0,terrainRoutes=0;
            // Keep the published family bounded. Provider and WebGL messages
            // can contain URLs or source IDs and must stay out of telemetry.
            function classifyGeometry(message){
                if(/bridge deck/i.test(message))return 'bridge';
                if(/junction|receiving tunnel/i.test(message))return 'junction';
                if(/approach road|endpoint elevations unavailable/i.test(message))return 'approach';
                if(/grade|floor mismatch/i.test(message))return 'grade';
                if(/cover|above (the )?(ground|terrain)|roof cannot fit/i.test(message))return 'cover';
                return 'other';
            }
            const note=(reason,id=null)=>{
                errors.set(reason,(errors.get(reason)||0)+1);
                const category=reason.startsWith('Elevation:')?'elevation-conflict':
                    reason.startsWith('Terrain:')?'terrain-unavailable':'geometry';
                if(id!==null)rejectionCounts[category==='terrain-unavailable'?'terrain':category==='elevation-conflict'?'elevation':'geometry']++;
                if(id!==null&&skippedRoutes.length<16)skippedRoutes.push({id:String(id),
                    category,retryable:category!=='geometry',reason});
            };
            let sampleFailed=0;
            // Retain existing geometry while preparing the new viewport. A
            // superseding camera move cancels any staged, not-yet-committed meshes.
            for(let i=0;i<candidates.length&&chosen.length<budget;){
                // Group terrain I/O only. Bridge deck picking is synchronous
                // and stays isolated. Limit the size of a detailed batch.
                let batchSize=0,points=0;
                while(batchSize<AUTO_BATCH&&i+batchSize<candidates.length){
                    const route=candidates[i+batchSize].route;
                    const bridge=route.roadApproachKinds?.includes('bridge');
                    const next=points+route.coordinates.length+26;
                    if(batchSize&&(bridge||next>512))break;
                    points=next;batchSize++;
                    if(bridge)break;
                }
                if(token!==autoRevision||disposed){
                    for(const entry of added)removePrimitive(entry.primitive);
                    if(token===autoRevision)autoInFlightSignature=null;
                    return {count:autoModels.length,cancelled:true};
                }
                const batch=candidates.slice(i,i+batchSize);i+=batchSize;
                const cachedFor=entry=>{
                    const direct=previous.get(entry.key);
                    const near=previousById.get(entry.id);
                    const sameTopology=near&&JSON.stringify([near.fullSourceRoute?.widthMeters,near.fullSourceRoute?.heightMeters,near.fullSourceRoute?.profile,near.fullSourceRoute?.dimensionIntervals,near.fullSourceRoute?.dimensionSources])===JSON.stringify([entry.fullSourceRoute?.widthMeters,entry.fullSourceRoute?.heightMeters,entry.fullSourceRoute?.profile,entry.fullSourceRoute?.dimensionIntervals,entry.fullSourceRoute?.dimensionSources])&&JSON.stringify([near.model.junctionEndpoints||[],near.model.junctions||[]])===
                        JSON.stringify([entry.route.junctionEndpoints||[],entry.route.junctions||[]]);
                    const sameApproaches=near&&JSON.stringify([near.fullSourceRoute?.roadApproachKinds||[],near.fullSourceRoute?.roadApproaches||[]])===
                        JSON.stringify([entry.fullSourceRoute?.roadApproachKinds||[],entry.fullSourceRoute?.roadApproaches||[]]);
                    const cached=direct?.renderProfile===autoProfile?direct:
                        near?.renderProfile===autoProfile&&sameTopology&&sameApproaches&&closeEnough(near,entry)?near:null;
                    // A first scan can precede native bridge tile loading, and
                    // later tile detail can move the road by a metre. Refresh
                    // only bridge anchors, at most once per 20 seconds.
                    return cached&&entry.route.roadApproachKinds?.includes('bridge')&&
                        now()-(cached.bridgeHeightCheckedAt??-Infinity)>=20000?null:cached;
                };
                // Freeze cache decisions across awaits, including the bridge TTL.
                const reused=batch.map(cachedFor);
                const pending=batch.filter((_,index)=>!reused[index]);
                let result={heights:[],terrainError:null};
                if(pending.length){
                    terrainBatches++;terrainRoutes+=pending.length;
                    result=await elevations(pending,undefined,refine,true);
                }
                if(token!==autoRevision||disposed){
                    for(const entry of added)removePrimitive(entry.primitive);
                    if(token===autoRevision)autoInFlightSignature=null;
                    return {count:autoModels.length,cancelled:true};
                }
                if(result.terrainError){sampleFailed++;note(`Terrain: ${result.terrainError.slice(0,95)}`);}
                let offset=0;
                let attempted=false;
                for(const [index,entry] of batch.entries()){
                    if(chosen.length>=budget)break;
                    const cached=reused[index];
                    if(cached){chosen.push({...cached,key:entry.key,lastSeenAt:now()});continue;}
                    if(attempted&&isSimulating()){
                        await yieldToFrame();
                        if(token!==autoRevision||disposed){
                            for(const staged of added)removePrimitive(staged.primitive);
                            if(token===autoRevision)autoInFlightSignature=null;
                            return {count:autoModels.length,cancelled:true};
                        }
                    }
                    attempted=true;
                    const positions=entry.route.coordinates;
                    const heights=result.heights.slice(offset,offset+positions.length);
                    const approaches=result.heights.slice(offset+positions.length,offset+positions.length+10);
                    const lateral=result.heights.slice(offset+positions.length+10,offset+positions.length+14);
                    const originalHeights=entry.route.partial?
                        result.heights.slice(offset+positions.length+14,offset+positions.length+(entry.route.originalPortalSegments?26:16)):[];
                    offset+=positions.length+14+(entry.route.partial?
                        (entry.route.originalPortalSegments?12:2):0);
                    if(heights.length!==positions.length||heights.some(h=>!finite(h))){
                        skipped++;note('Terrain: No usable terrain elevations',entry.id);
                        const resident=previousById.get(entry.id);
                        if(entry.route.roadApproachKinds?.includes('bridge')&&resident?.renderProfile===autoProfile&&closeEnough(resident,entry))
                            chosen.push({...resident,key:entry.key,lastSeenAt:now(),bridgeHeightCheckedAt:now()});
                        continue;
                    }
                    try{
                        const residentBridge=previousById.get(entry.id);
                        if(entry.route.roadApproachKinds?.some((kind,end)=>kind==='bridge'&&
                            !entry.route.bridgeDeckSampled?.[end]&&
                            residentBridge?.model.portalFloorMethods?.[end]==='connected-bridge-surface'))
                            throw Error('Native bridge deck temporarily unavailable; resident tunnel retained.');
                        const oldJunctionModel=previousById.get(entry.id)?.model;
                        const sameJunctions=JSON.stringify(oldJunctionModel?.junctionEndpoints||[])===
                            JSON.stringify(entry.route.junctionEndpoints||[]);
                        const junctionEndpointHeights=(entry.route.junctionEndpoints||[]).map((node,end)=>{
                            if(!node)return null;
                            const receiving=chosen.find(other=>other.id===node.routeId);
                            const at=receiving&&closest(receiving.model,{...node,height:0});
                            if(at&&at.distance<=.2)return at.floor;
                            // A later camera window may no longer contain the
                            // ORIGINAL junction on either long source way. Keep
                            // its previously resolved underground anchor across
                            // branch windows; terrain above that node is never a
                            // replacement. Changed topology cannot reuse it.
                            return sameJunctions&&finite(oldJunctionModel?.junctionEndpointFloors?.[end])?
                                oldJunctionModel.junctionEndpointFloors[end]:null;
                        });
                        const next=await proceduralWithTerrainCheck(entry.route,heights,
                            {widthMeters:entry.route.widthMeters||6,heightMeters:entry.route.heightMeters||5,profile:entry.route.profile||'vaulted',
                                portalApproachHeights:approaches,portalContextHeights:lateral,
                                globalEndpointHeights:entry.route.resolvedSourceEndpointHeights||originalHeights,junctionEndpointHeights});
                        if(token!==autoRevision||disposed){
                            for(const staged of added)removePrimitive(staged.primitive);
                            if(token===autoRevision)autoInFlightSignature=null;
                            return {count:autoModels.length,cancelled:true};
                        }
                        // A newly sampled window may use a different terrain
                        // LOD. Before replacing the old window, reconcile the
                        // actual overlapping cross-sections to avoid a step at
                        // kilometre 8 (or any other internal seam).
                        const resident=previousById.get(entry.id);
                        if(resident?.model?.partial && next.partial){
                            const seam=alignContinuation(next,resident.model);
                            if(seam.reason==='elevation-conflict')
                                throw Error(`Tunnel continuation floor mismatch: ${
                                    seam.differenceMeters.toFixed(1)} m`);
                        }
                        const primitive=createPrimitive(next);
                        scene.primitives.add(primitive);
                        const created={id:entry.id,key:entry.key,model:next,primitive,
                        bounds:entryBounds(next),sourceRoutes:entry.sourceRoutes||[],
                        fullSourceRoute:entry.fullSourceRoute,lastSeenAt:now(),renderProfile:autoProfile,
                        sourceProfileIdentity:entry.sourceProfileIdentity,
                        sourceEndpointHeights:(entry.route.resolvedSourceEndpointHeights||originalHeights).slice(),
                        bridgeDeckSampled:entry.route.bridgeDeckSampled?.slice()||[false,false],
                        bridgeHeightCheckedAt:now()};
                        added.push(created);chosen.push(created);
                    }catch(error){
                        if(error?.code!=='TUNNEL_TERRAIN_ELEVATION_CONFLICT')
                            geometryFailures[classifyGeometry(String(error.message||error))]++;
                        skipped++;note(`${error?.code==='TUNNEL_TERRAIN_ELEVATION_CONFLICT'?'Elevation':'Geometry'}: ${
                            String(error.message||error).slice(0,95)}`,entry.id);
                        const resident=previousById.get(entry.id);
                        if(resident?.key===entry.key&&resident?.renderProfile===autoProfile&&closeEnough(resident,entry))
                            chosen.push({...resident,key:entry.key,lastSeenAt:now(),bridgeHeightCheckedAt:now()});
                    }
                }
                // Each full tunnel window has synchronous CPU geometry and
                // first-update GPU work. During flight admit one new model
                // per render opportunity; three timer-driven builds in one
                // task used to create large intermittent frame spikes.
                if(i<candidates.length&&chosen.length<budget&&pending.length){
                    if(isSimulating())await yieldToFrame();
                    else await new Promise(resolve=>setTimeout(resolve,0));
                }
            }
            if(token!==autoRevision||disposed){
                for(const entry of added)removePrimitive(entry.primitive);
                if(token===autoRevision)autoInFlightSignature=null;
                return {count:autoModels.length,cancelled:true};
            }
            // A viewport-tile boundary can temporarily omit a previously
            // visible way. Keep nearby resident geometry for a brief grace
            // period rather than blinking the mesh and its portal guides.
            if(center&&[center.longitude,center.latitude].every(finite)&&chosen.length<budget){
                const used=new Set(chosen.map(e=>e.primitive));
                const replacedMembers=new Set(chosen.flatMap(e=>e.model.mergedRouteIds||[e.id]));
                for(const entry of autoModels){
                    if(chosen.length>=budget)break;
                    if(used.has(entry.primitive)||now()-(entry.lastSeenAt??0)>20000||
                        (entry.model.mergedRouteIds||[entry.id]).some(id=>routes.some(r=>r.id===id&&r.generationAllowed===false)))continue;
                    // A changed viewport can join or split the source-way
                    // grouping. Its old primitive is already replaced when
                    // any member is present in the new geometry; retaining it
                    // would restore duplicate floors and an internal portal.
                    if((entry.model.mergedRouteIds||[entry.id]).some(id=>replacedMembers.has(id)))continue;
                    if(Math.min(...entry.model.sections.map(s=>length(s,center)))>260)continue;
                    chosen.push(entry);used.add(entry.primitive);
                }
            }
            // A camera move or a missing terrain tile must never evict the
            // segment occupied by an active FPV flight before a replacement
            // actually covers the current position. Otherwise floorAt()
            // falls back to the mountain height and can teleport the drone.
            let pinnedForFlight=false;
            const camera=viewer.camera?.positionCartographic;
            const flightPoint=isSimulating()&&camera&&
                [camera.longitude,camera.latitude,camera.height].every(finite)
                ?{longitude:camera.longitude/DEG,latitude:camera.latitude/DEG,height:camera.height}:null;
            if(flightPoint&&!chosen.some(entry=>inside(entry.model,flightPoint))){
                const occupied=autoModels.find(entry=>inside(entry.model,flightPoint)||
                    (entry.model.partial&&nearEntry(entry,flightPoint,flightPoint)&&
                    closest(entry.model,flightPoint)?.distance<7));
                if(occupied&&!chosen.some(entry=>entry.primitive===occupied.primitive)){
                    // A native bridge can refine upward while the pilot is
                    // standing on the earlier floor. Keep one physical
                    // corridor until the corrected floor contains the body;
                    // two same-ID meshes would retain conflicting collision
                    // and height sources at the portal.
                    for(let i=chosen.length-1;i>=0;i--)if(chosen[i].id===occupied.id){
                        const replacement=chosen.splice(i,1)[0],staged=added.indexOf(replacement);
                        if(staged>=0){added.splice(staged,1);removePrimitive(replacement.primitive);}
                    }
                    if(chosen.length>=budget){
                        const evicted=chosen.pop();
                        const staged=added.indexOf(evicted);
                        if(staged>=0){added.splice(staged,1);removePrimitive(evicted.primitive);}
                    }
                    chosen.unshift({...occupied,bridgeHeightCheckedAt:now()});pinnedForFlight=true;
                }
            }
            // Plan junction cuts on copies. While a render is yielded, the
            // resident collider and its rendered lining must retain the same
            // openings; superseding requests may discard all staged copies.
            const junctionPlan=chosen.map(entry=>({...entry,model:{...entry.model}}));
            for(const planned of attachJunctionOpenings(junctionPlan)){
                if(isSimulating())await yieldToFrame();
                if(token!==autoRevision||disposed){
                    for(const entry of added)removePrimitive(entry.primitive);
                    if(token===autoRevision)autoInFlightSignature=null;
                    return {count:autoModels.length,cancelled:true};
                }
                const index=junctionPlan.indexOf(planned),entry=chosen[index];
                const replacement=createPrimitive(planned.model);
                scene.primitives.add(replacement);
                const staged=added.findIndex(other=>other.primitive===entry.primitive);
                if(staged>=0){removePrimitive(entry.primitive);added.splice(staged,1);}
                const updated={...entry,model:planned.model,primitive:replacement};
                added.push(updated);chosen[index]=updated;
            }
            const occupiedStagedEntry=()=>{
                if(!isSimulating())return null;
                const camera=viewer.camera?.positionCartographic;
                if(!camera||![camera.longitude,camera.latitude,camera.height].every(finite))return null;
                const point={longitude:camera.longitude/DEG,latitude:camera.latitude/DEG,height:camera.height};
                return added.find(entry=>!collisionCache.has(entry.model)&&nearEntry(entry,point,point)&&
                    inside(entry.model,point))||null;
            };
            if(occupiedStagedEntry()){
                // A new occupied window otherwise creates its entire triangle
                // cache in the next physics collision query. Prepare just that
                // final corridor in a separate frame slot before committing;
                // distant viewport tunnels retain their lazy collision cache.
                await yieldToFrame();
                if(token!==autoRevision||disposed){
                    for(const entry of added)removePrimitive(entry.primitive);
                    if(token===autoRevision)autoInFlightSignature=null;
                    return {count:autoModels.length,cancelled:true};
                }
                // The pilot can move during the yield. Warm at most one
                // currently occupied staged model, after all junction cuts.
                const occupied=occupiedStagedEntry();
                if(occupied)collisionMesh(occupied.model,perf);
            }
            releaseAutoPortals();
            const keep=new Set(chosen.map(entry=>entry.primitive));
            for(const entry of autoModels)if(!keep.has(entry.primitive))removePrimitive(entry.primitive);
            if(perf){const old=new Map(autoModels.map(e=>[e.id,e.primitive]));for(const e of chosen){
                if(!old.has(e.id))perf.newWindows++;else if(old.get(e.id)===e.primitive)perf.reusedWindows++;else perf.replacedWindows++;}}
            autoModels=chosen;lastAutoSignature=signature;autoCompletedAt=now();
            autoInFlightSignature=null;
            for(const entry of autoModels)entry.primitive.show=!model||entry.id!==model.identity;
            const firstError=errors.entries().next().value;
            const retryableTerrain=[...errors.keys()].some(reason=>reason.startsWith('Terrain:')||reason.startsWith('Elevation:'));
            autoDiagnostics={considered:routes.length,skipped,clipped:0,
                candidateCount:candidates.length,rejectionCounts,geometryFailures,terrainBatches,terrainRoutes,
                fitConflict:geometryFailures.grade+geometryFailures.approach+geometryFailures.cover>0,
                sampleFailed,retryableTerrain,refinedCenterline:refine,
                elevationConflict:[...errors.keys()].some(reason=>reason.startsWith('Elevation:')),
                reason:pinnedForFlight?'Current flight corridor retained; next segment is not ready':
                    firstError?`${firstError[0]} (${firstError[1]}×)`:
                    (!autoModels.length&&candidates.length?'Unable to create tunnel geometry':null),
                merged:grouped.merged,joined:connected.joined,junctions:topology.connected,skippedRoutes};
            refreshPortalConflicts();updateAutoPortals();updateAutoClipping();scene.requestRender?.();publishAutomatic();
            return {count:autoModels.length,considered:routes.length,skipped,sampleFailed,
                merged:grouped.merged,joined:connected.joined,junctions:topology.connected};
        }
        function setPerformanceProfile(value){
            if(!Object.hasOwn(AUTO_BUDGETS,value))throw Error('Unknown tunnel graphics profile');
            if(autoProfile===value)return {budget:currentBudget(),count:autoModels.length};
            autoProfile=value;
            if(flightApertures&&autoEnabled&&!model)updateAutoClipping();
            if(autoEnabled&&lastRequestedRoutes)
                void setAutomaticRoutes(lastRequestedRoutes,lastRequestedCenter).catch(error=>
                    publishAutomatic(`Tunnel profile: ${String(error.message||error).slice(0,100)}`));
            else publishAutomatic();
            return {budget:currentBudget(),count:autoModels.length};
        }
        function setAutomaticEnabled(value){
            if(typeof value!=='boolean')throw Error('Invalid schematic 3D tunnel preference');
            if(disposed)return {active:false};
            autoEnabled=value;
            if(!value)clearAuto();else updateAutoClipping();
            return {active:autoEnabled,count:autoModels.length};
        }

        function publish(error=null){syncTunnelCredits();emit('tunnel-model-state',{ready:!!model,flight,pending,
            quality:model?.quality??null,label:model?.label??null,datasetSource:model?.source??null,
            canFly:!!model&&!isGallery(model)&&(model.kind!=='georeferenced-trimesh'||model.canFly),
            visualTriangles:model?.visualMesh?.triangles.length??null,
            collisionTriangles:model?.collisionGeometry?.triangles.length??null,error});}
        function stop(){
            ++revision;flight=false;pending=false;model=null;
            if(primitive){removePrimitive(primitive);primitive=null;}
            if(clipping){
                if(scene.globe.clippingPolygons===clipping)scene.globe.clippingPolygons=oldClipping;
                clipping=null;oldClipping=null;
            }
            releaseAutoAperture();
            for(const entry of autoModels)entry.primitive.show=true;
            updateAutoClipping();scene.requestRender?.();publish();
        }
        // Imported triangle meshes may supply their own explicit cut geometry.
        // Procedural tunnels always use the slope-aware local material.
        function cutFor(next, full){
            if(next.kind==='georeferenced-trimesh'){
                const polygons=full?next.flightClips:next.previewClips;
                if(!polygons.length)return null;
                return new C.ClippingPolygonCollection({polygons:polygons.map(points=>
                    new C.ClippingPolygon({positions:points.map(p=>C.Cartesian3.fromDegrees(p[0],p[1],0))}))});
            }
            return null; // Procedural models use the slope-aware local aperture.
        }
        function show(next){
            if(disposed)throw Error('Tunnel renderer is disposed.');
            const proceduralModel=next.kind!=='georeferenced-trimesh';
            const requiresAperture=proceduralModel&&next.kind!=='covered-way';
            const needsClipping=!proceduralModel&&next.previewClips.length>0;
            if(requiresAperture&&(!C.Material||!C.EncodedCartesian3||scene.context?.webgl2===false))
                throw Error('Slope-aware terrain clipping is not supported on this device.');
            if(needsClipping&&(!C.ClippingPolygonCollection?.isSupported?.(scene)||!C.ClippingPolygon||
                !('clippingPolygons' in scene.globe)))
                throw Error('WebGL2 terrain clipping is not supported on this device.');
            releaseAutoAperture();
            if((needsClipping||requiresAperture)&&(scene.globe.clippingPolygons?.length>0||
                (requiresAperture&&(scene.globe.material||scene.globe.clippingPlanes?.length>0))))
                throw Error('Another terrain clipping layer owns the globe.');
            const cut=needsClipping?cutFor(next,false):null;
            const mesh=createPrimitive(next);
            const previous=scene.globe.clippingPolygons;
            try {if(cut)scene.globe.clippingPolygons=cut;scene.primitives.add(mesh);}
            catch(err){if(cut)scene.globe.clippingPolygons=previous;throw err;}
            oldClipping=cut?previous:null;clipping=cut;primitive=mesh;model=next;flight=false;
            updateAutoClipping();
            for(const entry of autoModels)entry.primitive.show=entry.id!==next.identity;
            scene.requestRender?.();publish();return {ready:true,quality:model.quality,modelLabel:model.label,
                sections:model.sections?.length??0,visualTriangles:model.visualMesh?.triangles.length??null,
                collisionTriangles:model.collisionGeometry?.triangles.length??null,
                canFly:!isGallery(model)&&(model.kind!=='georeferenced-trimesh'||model.canFly),
                portalsVerified:false,clearanceVerified:false};
        }
        async function prepare(route,settings={},signal){
            if(disposed)throw Error('Tunnel renderer disposed.');
            stop();const token=revision;pending=true;publish();
            try {
                if(!ready())throw Error('Detailed terrain is unavailable.');
                if(!route?.coordinates)throw Error('Select an available tunnel axis first.');
                if(route.generationAllowed===false)throw Error(`Tunnel generation excluded: ${route.exclusionReason??'not a closed bore'}`);
                const points=route.coordinates.map(p=>({longitude:p[0],latitude:p[1]}));
                if(points.length>MAX_SECTIONS)throw Error('Route too detailed for a bounded model.');
                signal?.throwIfAborted?.();
                const sampled=await elevations([{route}],signal);
                signal?.throwIfAborted?.();
                if(token!==revision||disposed)throw Error('Tunnel preparation superseded.');
                const next=await proceduralWithTerrainCheck(route,sampled.heights.slice(0,points.length),{
                    ...settings,portalApproachHeights:sampled.heights.slice(points.length,points.length+10),
                    portalContextHeights:sampled.heights.slice(points.length+10,points.length+14),
                    globalEndpointHeights:sampled.heights.slice(points.length+14)},signal);
                return show(next);
            } catch(err){if(token===revision){pending=false;publish(String(err.message||err));}throw err;}
            finally{if(token===revision){pending=false;publish();}}
        }
        function importModel(doc){
            const next=doc?.version===2?importGeoreferencedMesh(doc):importSections(doc);
            stop();return show(next);
        }
        function firstPose(){
            if(!model)throw Error('Prepare a supported model before flying.');
            if(isGallery(model))throw Error('Open gallery: use ordinary FPV flight with model contacts enabled.');
            if(model.kind==='georeferenced-trimesh'){
                if(!model.canFly)throw Error('Mesh flight needs an explicit pose, floor profile and terrain clipping.');
                return {...model.entryPose};
            }
            const a=model.sections[0],b=model.sections[1],ahead=xy(b,a);
            return {latitude:a.latitude,longitude:a.longitude,height:a.floorMetersWgs84+model.sections[0].heightMeters*.5,
                heading:Math.atan2(ahead.x,ahead.y),pitch:0,ground:a.floorMetersWgs84};
        }
        function activate(){
            if(!model)throw Error('Tunnel model missing.');
            if(isGallery(model))throw Error('Open gallery: use ordinary FPV flight with model contacts enabled.');
            if(model.kind==='georeferenced-trimesh'&&!model.canFly)
                throw Error('Mesh flight needs an explicit pose, floor profile and terrain clipping.');
            if(model.kind!=='georeferenced-trimesh'){
                if(model.kind!=='covered-way'&&!autoApertureMaterial)
                    throw Error('Slope-aware tunnel terrain clipping unavailable.');
                flight=true;updateAutoClipping();scene.requestRender?.();publish();return;
            }
            if(!C.ClippingPolygonCollection?.isSupported?.(scene)||!C.ClippingPolygon)
                throw Error('Terrain clipping unavailable for tunnel flight.');
            if(!clipping&&scene.globe.clippingPolygons?.length>0)
                throw Error('Another terrain clipping layer owns the globe.');
            // The source explicitly supplies clipping geometry for external meshes.
            const next=cutFor(model,true);
            if(!next)throw Error('Explicit tunnel flight clipping is missing.');
            if(!clipping)oldClipping=scene.globe.clippingPolygons;
            scene.globe.clippingPolygons=next;
            clipping=next;flight=true;scene.requestRender?.();publish();
        }
        let lastInterior=null;
        const approachMatches=new WeakMap();
        function approachFloor(candidate,point,allowFloorContact=false){
            // A discarded or unsupported material must not authorize travel
            // through the terrain. Only an aperture actually selected on this
            // globe can extend a source portal's physical entry corridor.
            if(!autoApertureMaterial||scene.globe.material!==autoApertureMaterial)return null;
            let cached=approachMatches.get(candidate);
            if(cached?.identity!==activeApertureSpecs){
                const matches=[];
                if(candidate?.kind==='tunnel'&&candidate.sections?.length>=2)for(let end=0;end<2;end++){
                    if(candidate.portalEnds?.[end]===false)continue;
                    const section=end===0?candidate.sections[0]:candidate.sections.at(-1),
                        probe={longitude:section.longitude,latitude:section.latitude,height:section.floorMetersWgs84+1};
                    for(const spec of activeApertureSpecs)
                        if(portalApproachFloor(candidate,probe,end,spec)!==null)matches.push({end,spec});
                }
                cached={identity:activeApertureSpecs,matches};approachMatches.set(candidate,cached);
            }
            for(const {end,spec} of cached.matches){
                const floor=portalApproachFloor(candidate,point,end,spec,.25,allowFloorContact);
                if(floor!==null)return floor;
            }
            return null;
        }
        function containsPassage(candidate,point){
            if(candidate.blockedSegments?.length&&candidate.blockedSegments.includes(closest(candidate,point)?.segment))return false;
            return inside(candidate,point,.25)||approachFloor(candidate,point)!==null;
        }
        function candidateFloor(candidate,point){
            if(!candidate?.sections||isGallery(candidate))return null;
            const near=closest(candidate,point);
            if(near&&candidate.blockedSegments?.includes(near.segment))return null;
            if(near){
                const half=near.width/2,rise=candidate.profile==='vaulted'?Math.min(near.height*.45,half):0,
                    roof=near.height-rise+rise*Math.sqrt(Math.max(0,1-(near.lateral/half)**2)),
                    up=point.height-near.floor;
                // Height probes keep the same physical floor through a light
                // contact on either side of the portal. Body containment and
                // geometric collision retain their stricter clearance rules.
                if((candidate.profile==='circular'?up>=-.25&&circularContains(half,near.height,near.lateral,up,.25,true):
                    near.distance<=half-.25&&up>=-.25&&up<=roof-.25)&&
                    !(near.segment===0&&near.raw<0)&&
                    !(near.segment===candidate.sections.length-2&&near.raw>1)){
                    if(up>=.25&&isSimulating())lastInterior={point:{...point},at:now()};
                    return near.floor;
                }
            }
            // Retain the local road floor when the body is just touching it;
            // the simulator's normal floor-contact rule handles the stop.
            return approachFloor(candidate,point,true);
        }
        function floorAt(point){
            // An automatically displayed tunnel has a local, modeled floor even
            // in ordinary FPV flight. Never suppress terrain outside the actual
            // synthetic hollow volume or use a guessed nationwide floor level.
            if(!point||!finite(point.longitude)||!finite(point.latitude)||!finite(point.height))return null;
            if(flight&&model)return candidateFloor(model,point);
            if(!autoEnabled)return null;
            for(const entry of autoModels){
                const box=entry.bounds.floorSearch;
                if(box&&(point.longitude<box.west||point.longitude>box.east||
                    point.latitude<box.south||point.latitude>box.north))continue;
                const floor=candidateFloor(entry.model,point);
                if(floor!==null)return floor;
            }
            return null;
        }
        let lastFlightCheck=-Infinity,lastFlightTarget=null,lastFlightTargetAt=-Infinity;
        let emptyScanPoint=null,emptyScanAt=-Infinity;
        function flightCoverageTarget(point){
            if(disposed||!autoEnabled||!isSimulating()||
                ![point?.longitude,point?.latitude,point?.height].every(finite))return null;
            const clock=now();
            if(clock-lastFlightCheck<700)return null;
            lastFlightCheck=clock;
            // Small mobile viewports can return only unusable centreline
            // fragments. Ask the bundled 900 m flight index for context.
            // Never replace an occupied window or retry a busy build.
            if(!autoModels.length&&!model&&!autoInFlightSignature&&lastAutoSignature&&
                lastRequestedRoutes?.length&&clock-autoCompletedAt>=700&&
                clock-emptyScanAt>=12000&&(!emptyScanPoint||length(emptyScanPoint,point)>=300)){
                emptyScanPoint={longitude:point.longitude,latitude:point.latitude};
                emptyScanAt=clock;
                if(perf)perf.emptyWindowQueries=(perf.emptyWindowQueries??0)+1;
                return {...emptyScanPoint};
            }
            for(const entry of autoModels){
                if(!entry.model.partial||!nearEntry(entry,point,point))continue;
                const near=closest(entry.model,point);
                if(!near||entry.model.blockedSegments?.includes(near.segment)||near.distance>near.width/2+2||
                    Math.abs(point.height-near.floor)>near.height+3)continue;
                const sections=entry.model.sections;
                const progress=[0];
                for(let i=1;i<sections.length;i++)progress.push(progress.at(-1)+length(sections[i-1],sections[i]));
                const offset=progress[near.segment]+near.t*(progress[near.segment+1]-progress[near.segment]);
                const end=progress.at(-1);
                const headingMatch=finite(point.heading)?Math.cos(point.heading-near.heading):null;
                // Avoid backward-window requests when the drone flies forward
                // but the new window starts near its current position.
                const goingEnd=end-offset<480&&entry.model.portalEnds?.[1]===false&&
                    (headingMatch===null||headingMatch>0.15);
                const goingStart=offset<480&&entry.model.portalEnds?.[0]===false&&
                    (headingMatch===null||headingMatch< -0.15);
                if(!goingEnd&&!goingStart)continue;
                // Use the source's *actual bend* to choose a look-ahead point.
                // Straight extrapolation is wrong at serpentine tunnel exits.
                const members=entry.model.mergedRouteIds||[entry.id];
                // The renderer owns the FULL source way that created this
                // resident mesh. A later viewport scan may no longer contain
                // that way; the flight continuation must not depend on it.
                const source=entry.fullSourceRoute??entry.sourceRoutes?.find(r=>members.includes(r.id))??
                    lastRequestedRoutes?.find(r=>members.includes(r.id));
                if(!source?.coordinates?.length)continue;
                const coords=source.coordinates,dist=[0];
                for(let i=1;i<coords.length;i++)dist.push(dist.at(-1)+length(
                    {longitude:coords[i-1][0],latitude:coords[i-1][1]},
                    {longitude:coords[i][0],latitude:coords[i][1]}));
                const endpoint=goingEnd?sections.at(-1):sections[0];
                const origin={longitude:coords[0][0],latitude:coords[0][1]};
                const targetXY=xy(endpoint,origin);
                let along=null,gap=Infinity;
                // A nearest OSM *vertex* can be kilometres away on sparse
                // Alpine centrelines. Project onto the actual SOURCE SEGMENT,
                // otherwise the next 1.8-km window can start beyond the
                // resident tube and leave a fatal gap in the flight corridor.
                for(let i=1;i<coords.length;i++){
                    const a=xy({longitude:coords[i-1][0],latitude:coords[i-1][1]},origin);
                    const b=xy({longitude:coords[i][0],latitude:coords[i][1]},origin);
                    const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
                    if(den<.001)continue;
                    const t=Math.max(0,Math.min(1,((targetXY.x-a.x)*dx+(targetXY.y-a.y)*dy)/den));
                    const candidate=Math.hypot(targetXY.x-a.x-t*dx,targetXY.y-a.y-t*dy);
                    if(candidate<gap){gap=candidate;along=dist[i-1]+t*(dist[i]-dist[i-1]);}
                }
                if(along===null||gap>90)continue;
                // Place the NEW window 550 m beyond the CURRENT MODEL END,
                // leaving ~350 m overlap (900 m half-width) for async load.
                const desired=Math.max(0,Math.min(dist.at(-1),along+(goingEnd?550:-550)));
                const remaining=Math.abs(desired-along),reachesSourceEnd=goingEnd?
                    desired===dist.at(-1):desired===0;
                // A final short tail still needs its physical mesh and real
                // portal. The normal 90 m duplicate threshold must not strand
                // a long flight just before its source endpoint.
                if(remaining<.5||(remaining<90&&!reachesSourceEnd))continue;
                let i=0;while(i<dist.length-2&&dist[i+1]<desired)i++;
                const t=(desired-dist[i])/(dist[i+1]-dist[i]||1);
                const target={longitude:coords[i][0]+(coords[i+1][0]-coords[i][0])*t,
                    latitude:coords[i][1]+(coords[i+1][1]-coords[i][1])*t};
                const key=`${entry.id}:${Math.round(target.longitude*3000)}:${Math.round(target.latitude*3000)}`;
                if(key===lastFlightTarget && clock-lastFlightTargetAt<4000)return null;
                lastFlightTarget=key;lastFlightTargetAt=clock;
                return target;
            }
            return null;
        }
        function artificialBoundaryNear(point){
            if(!autoEnabled||![point?.latitude,point?.longitude,point?.height].every(finite))return false;
            // If a new 1.8-km window has not committed yet, do not let a
            // missing tunnel floor cause a snap upward to mountain terrain.
            // The bounded, recent interior sample allows a safe pause only,
            // never extrapolates a new flight corridor or collision clearance.
            if(lastInterior&&now()-lastInterior.at<5000&&
                length(lastInterior.point,point)<120&&
                Math.abs(point.height-lastInterior.point.height)<16)return true;
            for(const entry of autoModels){
                if(!entry.model.partial)continue;
                // A padded broad-phase permits a safe stop slightly beyond
                // the synthetic window, rather than falling back to terrain.
                const box=entry.bounds;
                if(point.longitude<box.west-.0004||point.longitude>box.east+.0004||
                    point.latitude<box.south-.0004||point.latitude>box.north+.0004)continue;
                const near=closest(entry.model,point);
                if(!near||entry.model.blockedSegments?.includes(near.segment)||near.distance>35||Math.abs(near.lateral)>near.width/2+2||
                    point.height<near.floor-2||point.height>near.floor+near.height+2)continue;
                const sections=entry.model.sections;
                // A few metres beyond the tube end there may be no modeled
                // floor, only the mountain surface. Protect a short bounded
                // region there until the next window is installed. Genuine
                // source portals remain excluded from this continuation guard.
                if((entry.model.portalEnds?.[0]===false&&
                    length(point,sections[0])<35)||
                    (entry.model.portalEnds?.[1]===false&&
                    length(point,sections.at(-1))<35))return true;
            }
            return false;
        }
        function setCollisionEnabled(value){
            if(typeof value!=='boolean')throw Error('Invalid tunnel mesh collision preference');
            collisionEnabled=!disposed&&value;return {enabled:collisionEnabled};
        }
        function segmentInside(a,b){
            // Exempt surface-height approximations inside a bounded tube or a
            // continuous, genuinely connected junction. Lining collision is
            // checked separately, including on the newly opened branch mouth.
            if(flight&&model){
                if(isGallery(model))return false;
                if(inside(model,a)&&inside(model,b))return true;
                return containsPassage(model,a)&&containsPassage(model,b)&&passageSamples(a,b,null,model);
            }
            if(!autoEnabled)return false;
            if(autoModels.some(entry=>nearEntry(entry,a,b)&&inside(entry.model,a)&&inside(entry.model,b)&&(!entry.model.blockedSegments?.length||passageSamples(a,b,[entry]))))return true;
            if(!activeApertureSpecs.length&&!autoModels.some(entry=>entry.model.junctionEndpoints?.some(Boolean)))return false;
            const starts=autoModels.filter(entry=>containsPassage(entry.model,a)),
                ends=autoModels.filter(entry=>containsPassage(entry.model,b));
            if(!starts.length||!ends.length)return false;
            const connected=new Set(starts.map(entry=>entry.id));
            let expanded=true;
            while(expanded){
                expanded=false;
                for(const entry of autoModels)for(const node of entry.model.junctionEndpoints||[]){
                    if(!node||!(connected.has(entry.id)||connected.has(node.routeId)))continue;
                    for(const id of [entry.id,node.routeId])if(!connected.has(id)){
                        connected.add(id);expanded=true;
                    }
                }
            }
            if(!ends.some(entry=>connected.has(entry.id)))return false;
            return passageSamples(a,b,autoModels.filter(entry=>connected.has(entry.id)));
        }
        function passageSamples(a,b,corridors,singleModel=null){
            const span=Math.hypot(length(a,b),b.height-a.height);
            if(!finite(span)||span>48)return false;
            const steps=Math.max(1,Math.ceil(span/.5)),p={longitude:0,latitude:0,height:0};
            for(let i=0;i<=steps;i++){
                const t=i/steps;
                p.longitude=a.longitude+(b.longitude-a.longitude)*t;
                p.latitude=a.latitude+(b.latitude-a.latitude)*t;p.height=a.height+(b.height-a.height)*t;
                if(singleModel?!containsPassage(singleModel,p):!corridors.some(entry=>containsPassage(entry.model,p)))return false;
            }
            return true;
        }
        function intersects(a,b){
            const d=perf,start=d?performance.now():0;if(d)d.collisionQueries++;
            try{return intersectsInternal(a,b,d);}finally{if(d)d.collisionQueryMs+=Math.max(0,performance.now()-start);}
        }
        function intersectsInternal(a,b,d){
            if(flight&&model)return collision(model,a,b,.25,d);
            // Opting into simulated 3D tunnels also enables their geometry
            // collision: there must not be invisible pass-through walls.
            if(autoEnabled&&autoModels.some(entry=>nearEntry(entry,a,b)&&collision(entry.model,a,b,.25,d)))return true;
            return collisionEnabled&&!!model&&collision(model,a,b,.25,d);
        }
        function diagnostics(){
            // Local, read-only developer snapshot; no network, telemetry or
            // absolute recorded flight positions. Names and OSM way IDs are
            // publicly sourced. Keep this bounded on low-memory devices.
            return {profile:autoProfile,active:autoEnabled,budget:currentBudget(),
                count:autoModels.length,skipped:autoDiagnostics.skipped,
                junctions:autoDiagnostics.junctions||0,
                skippedRoutes:autoDiagnostics.skippedRoutes||[],
                error:autoDiagnostics.reason,clipped:autoDiagnostics.clipped,
                boundedApertureActive:activeApertureSpecs.length>0&&apertureCapacity()>0,
                boundedAperturePlanes:0,groundProtected:true,apertureCount:activeApertureSpecs.length,
                entries:autoModels.slice(0,64).map(entry=>({id:entry.id,
                    kind:entry.model.kind||'unverified',
                    terrainRefinedSamples:entry.model.terrainRefinedSamples||0,
                    bridgeSupportedSections:entry.model.bridgeSupportedSections||[],
                    members:entry.model.mergedRouteIds||[entry.id],
                    sections:entry.model.sections.length,
                    profile:entry.model.profile,dimensionSources:entry.model.dimensionSources??null,
                    dimensionIntervals:entry.model.dimensionIntervals??null,
                    widthRangeM:[Math.min(...entry.model.sections.map(s=>s.widthMeters)),Math.max(...entry.model.sections.map(s=>s.widthMeters))],
                    heightRangeM:[Math.min(...entry.model.sections.map(s=>s.heightMeters)),Math.max(...entry.model.sections.map(s=>s.heightMeters))],
                    floorEnds:entry.model.sections.length?[
                        entry.model.sections[0].floorMetersWgs84,
                        entry.model.sections.at(-1).floorMetersWgs84]:[],
                    previewClips:entry.model.portalClipMask||[],
                    portalFloorMethods:entry.model.portalFloorMethods||[],
                    portalRoadConnected:entry.model.portalRoadConnected||[],
                    portals:entry.model.portalEnds||[true,true],
                    portalConflicts:entry.portalConflicts??[null,null],
                    segmentConflicts:entry.segmentConflicts??[],segmentConflictError:entry.segmentConflictError??null,
                    junctionEndpoints:(entry.model.junctionEndpoints||[]).map(node=>node?.routeId||null),
                    ends:[entry.model.sections[0],entry.model.sections.at(-1)].map(p=>
                        [p.longitude,p.latitude]),
                    visible:entry.primitive.show!==false}))};
        }
        return {prepare,importModel,firstPose,activate,floorAt,intersects,segmentInside,setCollisionEnabled,
            flightCoverageTarget,artificialBoundaryNear,
            apertureSpecs:()=>activeApertureSpecs.map(spec=>({...spec,forward:{...spec.forward}})),
            apertureRevision:()=>apertureRevision,apertureCapacity,setFlightApertures,updateApertureFrame,
            setAutomaticEnabled,setAutomaticRoutes,setPerformanceProfile,diagnostics,setDiagnosticsEnabled,performanceDiagnostics,
            get flight(){return flight;},get model(){return model;},stop,
            dispose(){if(disposed)return;terrainBatchesByKey.clear();terrainOwner=null;terrainPointCount=0;flightApertures=false;stop();clearAuto();removeAutoClipFrame?.();disposed=true;},status(){return {ready:!!model,flight,pending,
                collisionEnabled,autoEnabled,autoCount:autoModels.length,quality:model?.quality??null};}};
    }
    return {procedural,importSections,importGeoreferencedMesh,validateSections,validateTriMesh,
        closest,inside,profileSurfaceDistance,portalApproachFloor,collision,collisionMesh,sweptSphereHitsTriangle,pointTriangleDelta,rings,geometry,surfaceGeometries,texturedSurfaceGeometries,
        TUNNEL_MATERIAL_SOURCE,
        boundedClipSpec,portalConflictProbes,segmentConflictProbes,flightClipSpec,flightClipSpecs,clippingVolume,
        slopeClipMaterial,updateSlopeClipMaterial,updateSlopeClipSpecs,SLOPE_CLIP_MATERIAL_SOURCE,portalClipShaderSource,apertureUniforms,
        MAX_PORTAL_APERTURES,PORTAL_APERTURE_BUDGETS,
        create,MAX_SECTIONS,MAX_LENGTH,
        MAX_MESH_VERTICES,MAX_MESH_TRIANGLES,mergeParallelRoutes,joinConnectedRoutes,connectTunnelJunctions,
        attachJunctionOpenings,alignContinuation};
});

/* Infrastructure-aware advisory geometry checks.
 * swisstopo 3D Tiles are rendered independently; their presence does not
 * expose surveyed collision meshes or prove that every bridge is assessed.
 * External cross-section input is NEVER promoted to verified status merely
 * because its metadata claims to be surveyed. */
(function (root, factory) {
    const tunnel = typeof module === 'object' && module.exports
        ? module.exports.FPVTunnelFlythrough : root.FPVTunnelFlythrough;
    const api = factory(tunnel);
    if (typeof module === 'object' && module.exports) module.exports.FPVInfrastructureClearance = api;
    else root.FPVInfrastructureClearance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (tunnel) {
    'use strict';
    const R = 6378137, DEG = Math.PI / 180;
    const MAX_SURFACES = 48, MAX_SECTIONS = 24, MAX_ROUTE = 512, MAX_PROBES = 1024;
    const MAX_EXTENDED_ROUTE = 4096, MAX_EXTENDED_PROBES = 32768;
    const finite = Number.isFinite;
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    function distance(a, b) {
        const lat = (a.latitude + b.latitude) / 2 * DEG;
        return Math.hypot((b.longitude - a.longitude) * DEG * R * Math.cos(lat),
            (b.latitude - a.latitude) * DEG * R);
    }
    function local(point, origin) {
        return {x: (point.longitude - origin.longitude) * DEG * R * Math.cos(origin.latitude * DEG),
            y: (point.latitude - origin.latitude) * DEG * R};
    }
    function validateDocument(document) {
        if (!document || document.version !== 1 || document.elevationReference !== 'WGS84_ELLIPSOID' ||
            typeof document.source !== 'string' || !document.source.trim() || document.source.length > 240 ||
            !Array.isArray(document.surfaces) || document.surfaces.length > MAX_SURFACES)
            throw Error('A bounded source and WGS84-ellipsoid infrastructure document are required.');
        const seen = new Set(), quality = ['surveyed', 'derived', 'approximate', 'unknown'];
        const surfaces = document.surfaces.map((raw, index) => {
            if (!raw || !['deck', 'support'].includes(raw.kind) || typeof raw.id !== 'string' ||
                !/^[a-zA-Z0-9_:.\-]{1,80}$/.test(raw.id) || seen.has(raw.id))
                throw Error('Invalid or duplicated infrastructure surface ID.');
            seen.add(raw.id);
            if (!finite(raw.bottomMetersWgs84) || !finite(raw.topMetersWgs84) ||
                raw.topMetersWgs84 <= raw.bottomMetersWgs84 ||
                raw.bottomMetersWgs84 < -500 || raw.topMetersWgs84 > 9000)
                throw Error('Surface heights must be explicit WGS84-ellipsoid meters.');
            const points = raw.kind === 'deck' ? raw.centerline : [raw.center];
            if (!Array.isArray(points) || points.length < (raw.kind === 'deck' ? 2 : 1) ||
                points.length > MAX_SECTIONS || !points.every(p => p && finite(p.longitude) && finite(p.latitude) &&
                p.longitude >= 5.8 && p.longitude <= 10.7 && p.latitude >= 45.6 && p.latitude <= 47.9))
                throw Error('Invalid Swiss geographic geometry.');
            const width = raw.kind === 'deck' ? raw.widthMeters : raw.radiusMeters * 2;
            if (!finite(width) || width < .2 || width > 80 ||
                (raw.kind === 'deck' && points.some((p, i) => i > 0 &&
                    (distance(points[i - 1], p) < .5 || distance(points[i - 1], p) > 200))))
                throw Error('Surface dimensions or geometry exceed budget.');
            return Object.freeze({id: raw.id, kind: raw.kind,
                name: typeof raw.name === 'string' ? raw.name.slice(0, 100) : `Surface ${index + 1}`,
                bottomMetersWgs84: raw.bottomMetersWgs84, topMetersWgs84: raw.topMetersWgs84,
                widthMeters: width, centerline: points.map(p => ({longitude: p.longitude, latitude: p.latitude})),
                // A local import cannot independently certify surveyed accuracy.
                quality: 'external-unverified', claimedQuality: quality.includes(raw.quality) ? raw.quality : 'unknown',
                source: document.source.slice(0, 240), sourceId: String(raw.sourceId ?? raw.id).slice(0, 100)});
        });
        return Object.freeze({source: document.source, quality: 'external-unverified', surfaces});
    }
    function corridor(point, surface) {
        let best = Infinity;
        const line = surface.centerline;
        for (let i = 1; i < line.length; i++) {
            const origin = line[i - 1], a = {x: 0, y: 0}, b = local(line[i], origin), p = local(point, origin);
            const len2 = b.x * b.x + b.y * b.y;
            const t = len2 > 0 ? clamp((p.x * b.x + p.y * b.y) / len2, 0, 1) : 0;
            best = Math.min(best, Math.hypot(p.x - (a.x + b.x * t), p.y - (a.y + b.y * t)));
        }
        if (surface.kind === 'support') best = distance(point, line[0]);
        return best;
    }
    function surfaceClearance(point, surface, radius) {
        if (!point || !finite(point.height)) return null;
        const horizontal = Math.max(0, corridor(point, surface) - surface.widthMeters / 2);
        const vertical = point.height < surface.bottomMetersWgs84 ? surface.bottomMetersWgs84 - point.height :
            point.height > surface.topMetersWgs84 ? point.height - surface.topMetersWgs84 : 0;
        const outside = Math.hypot(horizontal, vertical);
        // If the drone centre is inside the represented volume, negative
        // clearance is an overlap. Otherwise subtract its bounding radius.
        return horizontal === 0 && vertical === 0 ? -radius : outside - radius;
    }
    function tunnelClearance(point, model, radius) {
        if (!model?.sections || !tunnel || !finite(point.height)) return null;
        const near = tunnel.closest(model, point);
        if (!near) return null;
        // Only report contact/near-contact within the displayed model's
        // footprint, not an imaginary nationwide tunnel obstacle.
        if (near.distance > near.width / 2 + 2 + radius ||
            point.height < near.floor - 2 - radius ||
            point.height > near.floor + near.height + 2 + radius) return null;
        if (['circular','gallery-left','gallery-right'].includes(model.profile)) {
            const distance = tunnel.profileSurfaceDistance(model, point, near);
            return distance === null ? null : distance - radius;
        }
        const wall = near.width / 2 - near.distance;
        const floor = point.height - near.floor;
        const ceiling = near.floor + near.height - point.height;
        const clearance = Math.min(wall, floor, ceiling) - radius;
        return clearance;
    }
    function analyse(input, surfaces = [], model = null, {radiusMeters = .25} = {}) {
        return analyseSteps(input,surfaces,model,radiusMeters,false).next().value;
    }
    function* analyseSteps(input, surfaces, model, radiusMeters, extended) {
        const maxPoints = extended ? MAX_EXTENDED_ROUTE : MAX_ROUTE;
        const maxProbes = extended ? MAX_EXTENDED_PROBES : MAX_PROBES;
        if (!input || !Array.isArray(input.samples) || input.samples.length < 2 ||
            input.samples.length > maxPoints || !finite(radiusMeters) || radiusMeters < .05 || radiusMeters > 2 ||
            input.samples.some(p => !p || !finite(p.latitude) || !finite(p.longitude) ||
                Math.abs(p.latitude) > 90 || Math.abs(p.longitude) > 180 ||
                (p.height !== null && p.height !== undefined && !finite(p.height)) ||
                !Number.isInteger(p.segment) || p.segment < 0 || p.segment > 1000))
            throw Error('Invalid or unbounded route clearance samples.');
        if (!Array.isArray(surfaces) || surfaces.length > MAX_SURFACES)
            throw Error('Unbounded infrastructure geometry.');
        const hits = new Map();
        let used = 0, unknown = 0, clipped = Boolean(input.truncated), assessed = 0;
        const samples = input.samples;
        outer: for (let i = 0; i < samples.length - 1; i++) {
            const a = samples[i], b = samples[i + 1], horizontal = distance(a, b);
            const heightKnown = a.height != null && b.height != null;
            const length = extended && heightKnown ? Math.hypot(horizontal, b.height - a.height) : horizontal;
            const count = Math.max(1, Math.ceil(length / 2));
            const steps = count + (extended && i === samples.length - 2 ? 1 : 0);
            for (let step = 0; step < steps; step++) {
                if (++used > maxProbes) {clipped = true; break outer;}
                if (extended && used % 128 === 0) yield;
                const t = step / count;
                const point = {longitude: a.longitude + (b.longitude - a.longitude) * t,
                    latitude: a.latitude + (b.latitude - a.latitude) * t,
                    height: t === 1 ? b.height ?? null : t === 0 && extended ? a.height ?? null :
                        heightKnown ? a.height + (b.height - a.height) * t : null};
                if (point.height === null) {unknown++; continue;}
                for (const surface of surfaces) {
                    const clearance = surfaceClearance(point, surface, radiusMeters);
                    assessed++;
                    if (clearance > 2) continue;
                    const key = `${b.segment}:${surface.id}`;
                    const earlier = hits.get(key);
                    if (!earlier || clearance < earlier.clearanceMeters) hits.set(key, {
                        segment: b.segment, kind: surface.kind, id: surface.id, name: surface.name,
                        source: surface.source, sourceId: surface.sourceId, quality: surface.quality,
                        claimedQuality: surface.claimedQuality,
                        clearanceMeters: clearance, status: clearance <= 0 ? 'model-contact' : 'near-model'});
                }
                const tunnelMargin = tunnelClearance(point, model, radiusMeters);
                if (tunnelMargin !== null && tunnelMargin <= 2) {
                    assessed++;
                    const key = `${b.segment}:tunnel`;
                    const earlier = hits.get(key);
                    if (!earlier || tunnelMargin < earlier.clearanceMeters) hits.set(key, {
                        segment: b.segment, kind: 'tunnel', id: String(model.identity || 'tunnel'),
                        name: 'Modeled tunnel interior', source: String(model.source || 'local'),
                        sourceId: String(model.sourceId || ''), quality: model.quality || 'unknown',
                        claimedQuality: 'unknown', clearanceMeters: tunnelMargin,
                        status: tunnelMargin <= 0 ? 'model-contact' : 'near-model'});
                }
            }
        }
        if (!extended && used < maxProbes) {
            const last = samples.at(-1);
            if (last.height == null) unknown++;
        }
        const findings = [...hits.values()];
        const routeOrder = (a,b) => a.segment - b.segment || a.clearanceMeters - b.clearanceMeters;
        if (findings.length > 80) {
            clipped = true;
            if (extended) findings.sort((a,b) => a.clearanceMeters - b.clearanceMeters || a.segment - b.segment);
            else findings.sort(routeOrder);
            findings.length = 80;
        }
        findings.sort(routeOrder);
        return {findings, checkedSamples: Math.min(used, maxProbes),
            unknownHeightSamples: unknown, modelCount: surfaces.length + (model ? 1 : 0),
            incomplete: true, processingLimited: clipped, // Published 3D Tiles are NOT fully surveyed for collisions.
            coverage: surfaces.length || model ? 'local-models-only' : 'unassessed',
            message: 'No nationwide or complete bridge underside coverage; 3D Tiles visualisation does not establish obstacle clearance.',
            assessedComparisons: assessed};
    }
    function create(C, viewer, getTunnelModel = () => null) {
        let surfaces = [], surfaceBounds=[], source = null, visual = null, visible = false, report = null, route = null, disposed = false;
        let retainedTunnel = null, assessment = 0;
        const scene = viewer.scene;
        function clearVisual() {
            if (visual) {visual.forEach(v => viewer.entities.remove(v));visual = null;}
            scene.requestRender?.();
        }
        function render() {
            clearVisual();
            if (!visible || !report || !route || !C || !viewer.entities) return;
            visual = [];
            const escape = value => String(value).replace(/[&<>"']/g, c => ({
                '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
            }[c]));
            for (const hit of report.findings.slice(0, 80)) {
                const i = route.findIndex((p,index) => index > 0 && p.segment === hit.segment);
                if (i < 1) continue;
                const a = route[i - 1], b = route[i];
                if (a.height == null || b.height == null) continue;
                visual.push(viewer.entities.add({name: `Infrastructure advisory: ${hit.name}`,
                    description: `${escape(hit.status)}; ${escape(hit.quality)}. NOT proof of clearance. Source: ${escape(hit.source)} / ${escape(hit.sourceId)}`,
                    polyline: {positions: C.Cartesian3.fromDegreesArrayHeights([
                        a.longitude, a.latitude, a.height, b.longitude, b.latitude, b.height]),
                        width: 5, material: hit.clearanceMeters <= 0 ? C.Color.RED : C.Color.ORANGE}}));
            }
            scene.requestRender?.();
        }
        function replace(document) {
            if (disposed) throw Error('Infrastructure renderer disposed.');
            const next = validateDocument(document);
            ++assessment;surfaces = next.surfaces;surfaceBounds=surfaces.map(s=>({s,west:Math.min(...s.centerline.map(p=>p.longitude)),east:Math.max(...s.centerline.map(p=>p.longitude)),south:Math.min(...s.centerline.map(p=>p.latitude)),north:Math.max(...s.centerline.map(p=>p.latitude))}));source = next.source;report = null;route = null;clearVisual();
            return {count: surfaces.length, quality: next.quality, source};
        }
        function assess(input) {
            if (disposed) throw Error('Infrastructure renderer disposed.');
            ++assessment;
            report = analyse(input, surfaces, getTunnelModel() ?? retainedTunnel, {radiusMeters: input.radiusMeters});
            route = input.samples;
            render();return report;
        }
        async function assessRoute(input, signal) {
            if (disposed) throw Error('Infrastructure renderer disposed.');
            const token = ++assessment;
            const model = getTunnelModel() ?? retainedTunnel;
            const steps = analyseSteps(input,surfaces,model,input.radiusMeters,true);
            let step = steps.next();
            while (!step.done) {
                await new Promise(resolve=>setTimeout(resolve,0));
                signal?.throwIfAborted();
                if (disposed || assessment !== token || model !== (getTunnelModel() ?? retainedTunnel)) {
                    throw Error('Infrastructure assessment superseded.');
                }
                step = steps.next();
            }
            signal?.throwIfAborted();
            route = input.samples;
            report = step.value;
            render();return report;
        }
        function setVisible(value, clearReport = false) {
            if (typeof value !== 'boolean' || typeof clearReport !== 'boolean') throw Error('Expected infrastructure clearance visibility');
            if (disposed) return {};
            if (clearReport) {++assessment;report = route = null;}
            visible = value;render();return {visible};
        }
        let collisionEnabled = false;
        function setCollisionEnabled(value) {
            if (typeof value !== 'boolean') throw Error('Invalid infrastructure collision preference');
            collisionEnabled = !disposed && value;
            return {enabled:collisionEnabled};
        }
        function collision(a, b, radius = .25) {
            if (disposed || !(visible || collisionEnabled) || !surfaces.length || !a || !b) return false;
            // Conservative Swiss bounds: even at 47.9° latitude a degree of longitude exceeds 70 km.
            // Preserve all original probes, including boundary contacts.
            const candidates=surfaceBounds.filter(({s,west,east,south,north})=>{
                const pad=(s.widthMeters/2+radius)/65000;
                return Math.max(a.longitude,b.longitude)>=west-pad&&Math.min(a.longitude,b.longitude)<=east+pad&&
                    Math.max(a.latitude,b.latitude)>=south-pad&&Math.min(a.latitude,b.latitude)<=north+pad&&
                    Math.max(a.height,b.height)>=s.bottomMetersWgs84-radius&&Math.min(a.height,b.height)<=s.topMetersWgs84+radius;
            });
            if(!candidates.length)return false;
            const probes = Math.min(32, Math.max(1, Math.ceil(distance(a, b) / .25)));
            for (let i = 0; i <= probes; i++) {
                const t = i / probes, point = {latitude: a.latitude + (b.latitude - a.latitude) * t,
                    longitude: a.longitude + (b.longitude - a.longitude) * t,
                    height: a.height + (b.height - a.height) * t};
                for(const {s} of candidates)if(surfaceClearance(point,s,radius)<=0)return true;
            }
            return false;
        }
        function retainTunnel(model) {
            if (disposed) throw Error('Renderer disposed.');
            if (!model || (!Array.isArray(model.sections) &&
                    model.kind !== 'georeferenced-trimesh') ||
                (model.sections?.length??0)>96 || !model.quality ||
                model.clearanceVerified === true) {
                throw Error('Unsupported or independently unverified tunnel geometry.');
            }
            // Retain for route *analysis* after the route editor releases its
            // clipping mesh. Does not enable physical fly-through or terrain clipping.
            ++assessment;retainedTunnel = model;
            report = route = null;clearVisual();
        }
        function forgetTunnel() {++assessment;retainedTunnel = null; report = route = null;clearVisual();}
        return {replace, assess, assessRoute, setVisible, setCollisionEnabled, collision, retainTunnel, forgetTunnel,
            hasUnverifiedTunnel: () => !!(getTunnelModel() ?? retainedTunnel),
            status: () => ({surfaceCount: surfaces.length, source, visible, hasReport: !!report,
                retainedTunnel: !!retainedTunnel}),
            dispose() {if (disposed) return;clearVisual();surfaces = [];retainedTunnel = null;
                report = route = null;surfaceBounds=[];disposed = true;}};
    }
    return {validateDocument, surfaceClearance, tunnelClearance, analyse, create,
        MAX_SURFACES, MAX_ROUTE, MAX_PROBES};
});

/* Mobile-safe, opt-in model-envelope collision for simulation only.
 * In Cesium, pickFromRay() may perform an additional scene render and can
 * stall the WebGL thread on every sim tick. Never invoke it in the hot loop.
 * This is a bounded height-based approximation for loaded 3D models, NOT an
 * exact wall mesh or a safety/clearance result. Exact CPU triangle collision
 * remains available for FPVManager's own synthetic tunnel geometry. */
(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports.FPVSceneModelCollision=api;
    else root.FPVSceneModelCollision=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const MIN_INTERVAL_MS=350,MAX_INTERVAL_MS=2500,MAX_CACHE_AGE_MS=500;
    function create(C,viewer,{hasVisibleModels=()=>false,extraVisualOnly=()=>[],exclusionRevision=()=>0,terrainProgress=()=>0,residencySignature=()=>null,now=()=>performance.now(),
        setTimer=setTimeout,clearTimer=clearTimeout,scheduler=null,nativeShadow=null,nativeBuildingSweep=null,nativeBuildingAllowed=()=>true,nativeStructureSweep=null,nativeStructureAllowed=()=>true,nativeRaySource=null,nativeRayAvailable=()=>true,nativeRayMayHit=()=>true,nativeRayExclusions=()=>[],nativeRayRevision=()=>0,probePolicy=()=>'standard',mobileProbePacing=false,highClearanceDepthScope=()=>false,depthScopeEnabled=()=>false,nativeDepthScope=()=> 'unknown'}={}){
        const scene=viewer.scene;
        let enabled=false,disposed=false,nextSampleAt=-Infinity,lastSampleMs=0,samples=0;
        let requested=null,cached=null,timer=null,lastExclusionRevision=exclusionRevision(),lastProgress=terrainProgress(),metrics=null;
        let physicsFrame=false,frameSupported,frameExclusionRevision,frameBuildingAllowed,frameStructureAllowed,nextShadowAt=-Infinity;
        const shadowIntervalMs=100;
        const gpuProbes=[];let gpuProbeCount=0;
        function recordGpuProbe(kind,start,end){
            if(metrics)gpuProbes[gpuProbeCount++%16]={kind,start,end};
        }
        function gpuProbeTiming(start,end){
            const events=gpuProbes.filter(e=>e&&e.start>=start&&e.end<=end);
            return {calls:events.length,rayCalls:events.filter(e=>e.kind==='ray').length,
                depthCalls:events.filter(e=>e.kind==='depth').length,
                ms:Math.round(events.reduce((n,e)=>n+e.end-e.start,0)*10)/10,
                maxMs:Math.round(Math.max(0,...events.map(e=>e.end-e.start))*10)/10};
        }
        let limitedUntil=-Infinity,depthDue=false,scopeDeferred=false;
        let rayCached=null,heldRay=null,nextRayAt=-Infinity,repeatedRayContact=false,lastContactEvidence=null;
        const raySupported=()=>!!nativeRaySource&&nativeRayAvailable()&&typeof scene.pickFromRay==='function'&&!!C.Ray&&typeof C.Cartesian3?.fromDegrees==='function';
        const ecef=p=>C.Cartesian3.fromDegrees(p.longitude,p.latitude,p.height);
        const xyz=p=>[p.x,p.y,p.z];
        const sub=(a,b)=>a.map((v,i)=>v-b[i]);
        const dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
        // Planning only. A positive native pick can veto a candidate when
        // CPU coverage is partial. Never publish or cache it as flight contact.
        function benchmarkRayBlocked(from,to){
            if(disposed||!enabled||!raySupported())return false;
            try{
                const p=xyz(ecef(from)),delta=sub(xyz(ecef(to)),p),length=Math.hypot(...delta);
                if(!Number.isFinite(length)||length<.01||length>650)return false;
                const dir=delta.map(v=>v/length),revision=nativeRayRevision();
                const ray=new C.Ray(new C.Cartesian3(...p),new C.Cartesian3(...dir));
                const hit=scene.pickFromRay(ray,[...nativeRayExclusions(),...visualOnlyExclusions()],.1);
                if(!hit?.position||nativeRayRevision()!==revision||!nativeRaySource(hit.object,false))return false;
                const offset=sub(xyz(hit.position),p),along=dot(offset,dir);
                return along>=0&&along<=length&&Math.hypot(...offset.map((v,i)=>v-dir[i]*along))<=.25;
            }catch(_){return false;}
        }
        function sampleRay(target){
            if(!raySupported()||!target.from||!target.to||now()<nextRayAt)return;
            const start=now(),d=metrics;
            const p=xyz(ecef(target.from)),q=xyz(ecef(target.to)),delta=sub(q,p),length=Math.hypot(...delta);
            if(!Number.isFinite(length)||length<.00001||length>15)return;
            nextRayAt=start+MIN_INTERVAL_MS;
            const dir=delta.map(v=>v/length),reach=Math.min(15,Math.max(3,length*120));
            const revision=nativeRayRevision();let accepted=false;
            const end=p.map((v,i)=>v+dir[i]*reach);
            try{
                if(nativeRayMayHit({x:p[0],y:p[1],z:p[2]},{x:end[0],y:end[1],z:end[2]})===false){
                    if(d)d.rayScopeSkipped++;
                    return false;
                }
            }catch(_){/* Missing scope must retain the usual positive ray. */}
            if(d)d.rayAttempts++;
            try{
                const hit=scene.pickFromRay(new C.Ray(new C.Cartesian3(...p),new C.Cartesian3(...dir)),[...nativeRayExclusions(),...visualOnlyExclusions()],.1);
                const pos=hit?.position&&xyz(hit.position),along=pos&&dot(sub(pos,p),dir);
                const source=pos?.every(Number.isFinite)&&along>=0&&along<=reach&&nativeRayRevision()===revision?nativeRaySource(hit.object,false):false;
                if(source){
                    if(rayCached&&d)d.raySuperseded++;
                    const matrix=hit.object?.content?.tile?.computedTransform;
                    rayCached={point:pos,dir,feature:hit.object,content:hit.object?.content,tile:hit.object?.content?.tile,source,matrix:matrix?Array.from({length:16},(_,i)=>matrix[i]):null,revision,at:now()};
                    accepted=true;if(d){d.rayHits++;if(source==='buildings')d.rayBuildingHits++;if(source==='structures')d.rayStructureHits++;}
                }else if(d){d.rayMisses++;
                    if(!pos?.every(Number.isFinite))d.rayNoPosition++;
                    else if(along<0||along>reach)d.rayOutOfReach++;
                    else d.rayRejectedSource++;
                }
            }catch(_){if(d)d.rayFailures++;}
            finally{const cost=Math.max(0,now()-start);if(d)d.rayMs+=cost;recordGpuProbe('ray',start,start+cost);scheduler?.critical(cost);nextRayAt=now()+Math.min(MAX_INTERVAL_MS,Math.max(MIN_INTERVAL_MS,cost*12));}
            // Avoid a redundant height read after a positive or expensive ray.
            if(accepted)return 'hit';
            return now()-start>12?'costly':'miss';
        }
        // A confirmed contact is not a one-shot braking impulse. Retain the
        // actual picked point locally while the source remains resident. Do
        // not extend an unconsumed ray's lifetime or infer a whole surface.
        function validRay(r,selected,time){
            try{const matrix=r.feature?.content?.tile?.computedTransform;
                return (!selected||time-r.at<=MAX_CACHE_AGE_MS)&&nativeRayRevision()===r.revision&&
                    nativeRayAvailable()&&r.feature?.content===r.content&&r.content?.tile===r.tile&&nativeRaySource(r.feature,selected)===r.source&&
                    (!r.matrix||!!matrix&&r.matrix.every((v,i)=>Number.isFinite(v)&&Math.abs(v-matrix[i])<=1e-6));
            }catch(_){return false;}
        }
        function releaseHeld(reason){
            if(!heldRay)return;
            heldRay=null;if(metrics){metrics.rayHoldReleases++;if(reason==='source')metrics.rayHoldInvalidations++;}
        }
        function rayContact(from,to,radius,time,alignedTile=null){
            if(!rayCached&&!heldRay)return false;
            const p=xyz(ecef(from)),q=xyz(ecef(to)),v=sub(q,p),len2=dot(v,v);
            function touches(r){
                // Only inward motion near this point is stopped. Reverse and
                // tangential escape remain possible; no infinite roof plane.
                if(!(len2>1e-16)||dot(v,r.dir)<=1e-8)return false;
                const w=sub(r.point,p),toward=dot(w,v);if(dot(w,r.dir)<-.05||toward<=0)return false;
                const f=Math.min(1,toward/len2);
                // Exact same resident CPU tile was tested on this sweep: use
                // the physical aircraft radius, not the extra GPU-only margin.
                // Missing/partial/budget-limited CPU work retains the old fallback.
                const aligned=alignedTile&&r.tile===alignedTile;
                if(aligned&&metrics)metrics.rayCpuAlignedChecks++;
                return Math.hypot(...w.map((x,i)=>x-f*v[i]))<=radius+(aligned?0:.05);
            }
            function report(r,repeated){
                repeatedRayContact=repeated;
                // A hard stop will reject this entire physics step. Don't
                // replace a confirmed point with the next speculative GPU
                // miss or enqueue more GPU work for sustained inward thrust.
                requested=null;cached=null;
                if(metrics){metrics.rayContacts++;if(alignedTile&&r.tile===alignedTile)metrics.rayCpuAlignedContacts++;if(repeated)metrics.rayHeldContacts++;else metrics.rayLatches++;
                    if(r.source==='buildings')metrics.rayBuildingContacts++;if(r.source==='structures')metrics.rayStructureContacts++;}
                return true;
            }
            if(heldRay){
                // Selection alone is camera-dependent. After actual contact,
                // allow the *same* visible ready resident feature to outlive
                // selection/500 ms, but only in a bounded local neighbourhood.
                if(!validRay(heldRay,false,time))releaseHeld('source');
                else if(Math.hypot(...sub(heldRay.point,p))>heldRay.holdDistance||dot(sub(heldRay.point,p),heldRay.dir)<-.05)releaseHeld('distance');
                else if(touches(heldRay))return report(heldRay,true);
            }
            if(!rayCached)return false;
            const r=rayCached;
            if(!validRay(r,true,time)){rayCached=null;if(metrics){metrics.rayInvalidations++;
                if(time-r.at>MAX_CACHE_AGE_MS)metrics.rayExpired++;
                else if(validRay(r,false,time))metrics.raySelectionInvalidations++;
                else metrics.raySourceInvalidations++;}return false;}
            if(!touches(r))return false;
            // Include the original pre-contact position (hard stop rejects
            // the whole substep), bounded by the accepted swept segment plus the contact radius.
            releaseHeld('replacement');
            heldRay={...r,holdDistance:Math.max(radius+.35,Math.hypot(...sub(r.point,p))+.15)};
            rayCached=null;return report(heldRay,false);
        }
        const shadowMetrics=()=>({samples:0,unavailable:0,partial:0,budget:0,sampled:0,errors:0,cpuHits:0,testedMisses:0,gpuContacts:0,bothContacts:0,cpuHitWithoutGpuContact:0,gpuContactWithoutCpuHit:0,neitherContact:0,nodes:0,triangles:0,headerTested:0,headerTriangles:0,headerCpuHits:0,totalMs:0,maxMs:0,last:null,completeCoverage:false,intervalMs:shadowIntervalMs});
        function beginPhysicsFrame(){physicsFrame=true;frameSupported=supported();frameExclusionRevision=exclusionRevision();frameBuildingAllowed=!!nativeBuildingSweep&&nativeBuildingAllowed();frameStructureAllowed=!!nativeStructureSweep&&nativeStructureAllowed();}
        function endPhysicsFrame(){physicsFrame=false;frameSupported=frameExclusionRevision=frameBuildingAllowed=frameStructureAllowed=undefined;}
        const cpuReasons=['Layer','Visual','Portal','Mesh','NoCandidate','Other'];
        const cpuMetrics=prefix=>Object.fromEntries(['Queries','Hits','Unavailable','Partial','Budget','Nodes','Triangles','Ms','BroadRejected','PartitionRejects','PartitionRootsTested','PartitionRootsSelected','Candidates','Errors','Skipped',...cpuReasons.map(x=>'Unavailable'+x)].map(k=>[prefix+k,0]));
        function setDiagnosticsEnabled(value){if(value)metrics??={...cpuMetrics('buildingCpu'),...cpuMetrics('structureCpu'),limitedDeferrals:0,mobileDepthPriority:0,costlyDepthScopeChecks:0,costlyDepthScopeSkipped:0,probeSuppressed:0,depthScopeChecks:0,depthScopeSkipped:0,depthScopeOverlap:0,depthScopeUnknown:0,depthScopeMs:0,depthScopeReleases:0,splitDepthReads:0,costlyRayDepthDeferrals:0,terrainCooldownPreserved:0,rayScopeSkipped:0,rayCpuAlignedChecks:0,rayCpuAlignedContacts:0,rayAttempts:0,rayHits:0,rayExpired:0,raySelectionInvalidations:0,raySourceInvalidations:0,raySuperseded:0,rayNoPosition:0,rayOutOfReach:0,rayRejectedSource:0,rayBuildingHits:0,rayStructureHits:0,rayBuildingContacts:0,rayStructureContacts:0,rayMisses:0,rayFailures:0,rayMs:0,rayContacts:0,rayInvalidations:0,rayLatches:0,rayHeldContacts:0,rayHoldReleases:0,rayHoldInvalidations:0,queries:0,pickAttempts:0,pickFailures:0,pickMs:0,coherentProbeReuses:0,residencyInvalidations:0,exclusionInvalidations:0,unknownResidencySamples:0,targetResidencyInvalidations:0,unknownSpatialReuseRejected:0,nativeCpuShadow:nativeShadow?shadowMetrics():null};else {metrics=null;nextShadowAt=-Infinity;}}
        function probeObservation(){return cached?{longitude:cached.longitude,latitude:cached.latitude,top:cached.top,ground:cached.ground,
            ageMs:Math.max(0,now()-cached.at),residency:cached.residency===null?'unknown':'selected-content-identity',contactReported:!!cached.contactReported,
            fresh:now()-cached.at<=MAX_CACHE_AGE_MS}:null;}
        function diagnostics(){return metrics?{...metrics,enabled,supported:!!supported(),pending:!!requested||timer!==null,cached:!!cached,probe:probeObservation(),rayCached:!!rayCached,rayHeld:!!heldRay,rayHeldSource:heldRay?.source??null,rayProbe:rayCached?{source:rayCached.source,ageMs:Math.max(0,now()-rayCached.at)}:null}:null;}
        const horizontalDistance=(a,b)=>Math.hypot((a.longitude-b.longitude)*111320*
            Math.cos((a.latitude+b.latitude)*Math.PI/360),(a.latitude-b.latitude)*111320);
        function depthSupported(){return scene.sampleHeightSupported&&typeof scene.sampleHeight==='function'&&typeof scene.globe?.getHeight==='function';}
        function supported(){
            return !disposed&&enabled&&hasVisibleModels()&&C.Cartographic?.fromDegrees&&
                (!C.SceneMode||scene.mode===C.SceneMode.SCENE3D)&&(depthSupported()||!!nativeBuildingSweep||!!nativeStructureSweep);
        }
        function visualOnlyExclusions(){
            // Cesium sampleHeight also intersects arbitrary rendered polylines.
            // Exclude analytical line-of-sight/Fresnel entities rather than
            // treating their apparent height as a physical model surface.
            // DataSourceCollection exposes get(index)/length, not .values;
            // EntityCollection exposes .values.
            const results=[...extraVisualOnly()],collection=viewer.dataSources;
            if(!collection)return results;
            const count=Number.isInteger(collection.length)?collection.length:0;
            for(let i=0;i<count;i++){
                const source=collection.get(i);
                if(source?.fpvVisualOnly!==true)continue;
                for(const entity of source.entities?.values??[])results.push(entity);
            }
            return results;
        }
        // Standard mode only pays for the broad phase after an expensive
        // readback. The depth test still runs on overlap or incomplete scope.
        function costlyDepthEligible(){
            return lastSampleMs>=12&&highClearanceDepthScope();
        }
        function sample(){
            timer=null;
            const target=requested;requested=null;
            if(!target||!supported()||!depthSupported()||now()<nextSampleAt)return;
            const workStart=now();
            // Directional positive geometry has its own source/replacement
            // identity. Unrelated terrain and obstacle revisions must not
            // cancel a scheduled native ray before it can even run.
            const policy=probePolicy();
            if(policy==='disabled'){depthDue=false;scopeDeferred=false;return;}
            scopeDeferred=false;
            const limited=policy==='limited'&&!heldRay&&!rayCached;
            const ray=depthDue?null:sampleRay(target);
            depthDue=false;
            if(ray==='hit'||ray==='costly'){
                if(ray==='costly'){
                    depthDue=true;
                    if(metrics)metrics.costlyRayDepthDeferrals++;
                    if(limited){
                        // Mobile keeps the independent depth follow-up eligible
                        // once the bounded ray cooldown expires; do not make it
                        // wait for the full additional open-space throttle.
                        // A fresh target and the usual scope check are required.
                        if(mobileProbePacing&&depthScopeEnabled()){
                            limitedUntil=-Infinity;
                            if(metrics)metrics.mobileDepthPriority++;
                        }else limitedUntil=now()+1400;
                    }
                }
                nextSampleAt=nextRayAt;return;
            }
            // In the optional high-flight mode do not issue two synchronous
            // offscreen renders in one callback. The next frame gets a fresh
            // target and gets a depth read even after a slow frame.
            if(limited&&ray==='miss'){
                depthDue=true;
                if(metrics)metrics.splitDepthReads++;
                return;
            }
            if(exclusionRevision()!==lastExclusionRevision){cached=null;nextSampleAt=-Infinity;return;}
            // The read below samples the current terrain after the visible
            // frame, including progress reported since the last physics step.
            const progress=terrainProgress();
            if(lastProgress!==progress){cached=null;lastProgress=progress;}
            // Check current resident geometry only at high clearance.
            // Keep positive contacts, never cache a negative result,
            // and retry after at most 100 ms while streaming/moving.
            const d=metrics;
            const optionalScope=depthScopeEnabled();
            const costlyScope=!optionalScope&&policy==='standard'&&costlyDepthEligible();
            if((optionalScope||costlyScope)&&!heldRay&&!rayCached){
                if(d&&costlyScope)d.costlyDepthScopeChecks++;
                const start=now();let scope='unknown';
                try{scope=nativeDepthScope(target.to);}catch(_){/* retain normal depth fallback */}
                if(d){
                    d.depthScopeChecks++;d.depthScopeMs+=Math.max(0,now()-start);
                    if(scope==='overlap')d.depthScopeOverlap++;
                    else if(scope!=='clear')d.depthScopeUnknown++;
                }
                if(scope==='clear'){
                    if(d){d.depthScopeSkipped++;if(costlyScope)d.costlyDepthScopeSkipped++;}
                    scopeDeferred=true;nextSampleAt=now()+100;return;
                }
            }
            const time=now();
            const signature=residencySignature(target);if(signature===null&&d)d.unknownResidencySamples++;
            const revision=exclusionRevision();
            if(cached&&residencySignature(cached)!==cached.residency){cached=null;if(d)d.residencyInvalidations++;}
            // Never extend freshness or transfer a sampled height sideways.
            // A consumed contact, changed source or unknown identity always
            // follows the existing native probe path.
            if(signature!==null&&cached?.residency===signature&&cached.revision===revision&&
                !cached.contactReported&&cached.latitude===target.latitude&&cached.longitude===target.longitude&&time-cached.at<MAX_CACHE_AGE_MS){
                nextSampleAt=cached.at+MAX_CACHE_AGE_MS;if(d)d.coherentProbeReuses++;return;
            }
            nextSampleAt=time+MIN_INTERVAL_MS;if(d)d.pickAttempts++;
            try{
                const point=C.Cartographic.fromDegrees(target.longitude,target.latitude);
                const top=scene.sampleHeight(point,visualOnlyExclusions(),.5),
                    ground=scene.globe.getHeight(point);
                const sampled=now();lastSampleMs=Math.max(0,sampled-time);samples++;
                nextSampleAt=sampled+Math.min(MAX_INTERVAL_MS,
                    Math.max(MIN_INTERVAL_MS,(sampled-workStart)*12));
                const unchanged=terrainProgress()===progress&&residencySignature(target)===signature;
                if(!unchanged&&d)d.residencyInvalidations++;
                if(limited&&unchanged&&Number.isFinite(top)&&target.to.height-top>30)limitedUntil=sampled+1400;
                cached=unchanged&&Number.isFinite(top)&&Number.isFinite(ground)?
                    {latitude:target.latitude,longitude:target.longitude,top,ground,at:sampled,residency:signature,revision}:null;
            }catch(_){if(d)d.pickFailures++;cached=null;nextSampleAt=now()+MAX_INTERVAL_MS;}finally{const cost=Math.max(0,now()-time);if(d)d.pickMs+=cost;recordGpuProbe('depth',time,time+cost);scheduler?.critical(cost);}
        }
        // Depth reads can force an offscreen scene render and a GPU readback.
        // The simulation only consumes a nearby, recent result. Coalesce all
        // requests made by its collision sweeps, then sample after the visible
        // frame has completed and control/input has had a chance to run.
        function schedule(){
            if(timer!==null||!requested||!supported()||!depthSupported()||now()<nextSampleAt)return;
            scheduler?.anticipateCritical();timer=setTimer(sample,0);
        }
        const removePost=scene.postRender?.addEventListener?.(schedule);
        function resetContacts(){
            endPhysicsFrame();gpuProbes.length=0;gpuProbeCount=0;releaseHeld('reset');requested=cached=rayCached=null;
            depthDue=false;scopeDeferred=false;lastSampleMs=0;limitedUntil=nextSampleAt=nextShadowAt=nextRayAt=-Infinity;
            if(timer!==null){clearTimer(timer);timer=null;}
        }
        function setEnabled(value){
            if(typeof value!=='boolean')throw Error('Invalid 3D collision preference');
            if(!disposed&&enabled!==value){
                enabled=value;resetContacts();
            }
            return {enabled};
        }
        function collisionCore(from,to,radius=.25){
            repeatedRayContact=false;lastContactEvidence=null;
            if(metrics)metrics.queries++;
            const revision=physicsFrame?frameExclusionRevision:exclusionRevision(),progress=terrainProgress();
            if(revision!==lastExclusionRevision||progress!==lastProgress){
                if(cached&&metrics)metrics.exclusionInvalidations++;
                // Tile progress is global, often firing once per frame. Invalidate
                // stale depths immediately but preserve the GPU readback budget.
                // A real exclusion change or nearby roof still gets a fresh probe.
                if(revision!==lastExclusionRevision||cached&&(cached.contactReported||
                    Number.isFinite(to?.height)&&Math.abs(to.height-cached.top)<=2)){
                    limitedUntil=nextSampleAt=-Infinity;
                }else if(metrics&&now()<nextSampleAt)metrics.terrainCooldownPreserved++;
                if(revision!==lastExclusionRevision)depthDue=false;
                lastExclusionRevision=revision;lastProgress=progress;cached=requested=null;
            }
            if(!(physicsFrame?frameSupported:supported())||!Number.isFinite(radius)||radius<0||radius>1||
                !from||!to||![from.latitude,from.longitude,from.height,
                    to.latitude,to.longitude,to.height].every(Number.isFinite)){releaseHeld('source');return false;}
            const distance=Math.hypot((to.longitude-from.longitude)*75000,
                (to.latitude-from.latitude)*111000,to.height-from.height);
            if(distance>15){releaseHeld('distance');rayCached=null;return false;}
            const time=now();
            const rayHint=heldRay??rayCached;
            let alignedTile=null;
            function cpuContact(sweep,allowed,prefix){
                if(!sweep)return false;
                const d=metrics;if(!allowed){if(d)d[prefix+'Skipped']++;return false;}
                if(d)d[prefix+'Queries']++;
                try{
                    const hint=rayHint?.source===(prefix==='buildingCpu'?'buildings':'structures')&&validRay(rayHint,rayHint!==heldRay,time)?rayHint.tile:null;
                    const r=sweep(from,to,radius,hint);
                    if(hint&&r?.preferredTileTested===true)alignedTile=hint;
                    if(d){d[prefix+'Nodes']+=r?.nodes??0;d[prefix+'Triangles']+=r?.triangles??0;d[prefix+'Ms']+=r?.durationMs??0;d[prefix+'BroadRejected']+=r?.broadRejected??0;d[prefix+'PartitionRejects']+=r?.partitionRejects??0;d[prefix+'PartitionRootsTested']+=r?.partitionRootsTested??0;d[prefix+'PartitionRootsSelected']+=r?.partitionRootsSelected??0;d[prefix+'Candidates']+=r?.candidates??0;
                        if(!r||r.state==='unavailable'){
                            d[prefix+'Unavailable']++;
                            const reason={layer:'Layer',visual:'Visual',portal:'Portal',mesh:'Mesh',noCandidate:'NoCandidate'}[r?.reason]??'Other';
                            d[prefix+'Unavailable'+reason]++;
                        }else if(r.state==='partial')d[prefix+'Partial']++;else if(r.state==='budget')d[prefix+'Budget']++;
                    }
                    if(r?.hit===true){if(d)d[prefix+'Hits']++;requested=null;lastContactEvidence={source:'native-cpu',kind:prefix==='buildingCpu'?'building':'structure',...r.contact};return true;}
                }catch(_){if(d)d[prefix+'Errors']++;}
                return false;
            }
            if(cpuContact(nativeBuildingSweep,physicsFrame?frameBuildingAllowed:nativeBuildingAllowed(),'buildingCpu'))return 'building';
            if(cpuContact(nativeStructureSweep,physicsFrame?frameStructureAllowed:nativeStructureAllowed(),'structureCpu'))return 'structure';
            // Diagnostic isolation is scoped to a dedicated scripted pass.
            // Matching CPU hits above are always authoritative.
            const policy=probePolicy();
            if(policy==='disabled'){
                if(metrics)metrics.probeSuppressed++;
                depthDue=false;scopeDeferred=false;requested=null;return false;
            }
            if(policy!=='limited')limitedUntil=-Infinity;
            if(scopeDeferred&&!depthScopeEnabled()&&!(policy==='standard'&&costlyDepthEligible())){
                scopeDeferred=false;nextSampleAt=-Infinity;
                if(metrics)metrics.depthScopeReleases++;
            }
            if(rayContact(from,to,radius,time,alignedTile)){lastContactEvidence={source:'native-ray',kind:heldRay?.source,point:heldRay?.point,key:heldRay?.tile?(()=>{try{const u=new URL(heldRay.tile._contentResource?.url??heldRay.tile.content?.url);return u.protocol==='https:'?u.origin+u.pathname:null;}catch(_){return null;}})():null};return 'model';}
            if(time<limitedUntil&&!heldRay&&!rayCached){
                if(metrics)metrics.limitedDeferrals++;
            }else if(depthSupported()&&time>=nextSampleAt){
                requested={latitude:to.latitude,longitude:to.longitude,from:{...from},to:{...to}};
                // Headless/minimal consumers without a Cesium event still get
                // a deferred probe; never fall back to a synchronous query.
                if(!removePost)schedule();
            }
            // While escaping a confirmed local contact, do not let an
            // uncertain top-height approximation brake the reverse move.
            if(heldRay)return false;
            // Never spread one sampled roof/deck across a valley or reuse it
            // after its bounded lifetime. This remains an approximate top
            // surface test; the open volume below a bridge is not solid.
            if(cached&&!cached.contactReported&&time-cached.at<=MAX_CACHE_AGE_MS&&horizontalDistance(cached,to)<=.75){
                const {top,ground}=cached,surfaceBand=Math.max(.8,radius+.6);
                if(top-ground>2&&to.height>ground+radius&&
                    to.height>=top-surfaceBand&&to.height<=top+radius){
                    // Preserve the existing one-contact-per-probe policy. A
                    // cached uncertain surface must not repeatedly brake every
                    // recovery step and trap a drone that starts on that band.
                    const samePoint=cached.latitude===to.latitude&&cached.longitude===to.longitude;
                    const sourceSignature=residencySignature(cached);
                    // A nearby target can lie across a missing/unloaded tile
                    // boundary even while the sampled point remains resident.
                    // Unknown selection permits a fresh positive native depth
                    // sample at its exact point only, never spatial transfer.
                    const targetSignature=samePoint?sourceSignature:residencySignature(to);
                    if(sourceSignature!==cached.residency||targetSignature!==cached.residency||(!samePoint&&cached.residency===null)){
                        if(metrics){metrics.residencyInvalidations++;
                            if(targetSignature!==cached.residency)metrics.targetResidencyInvalidations++;
                            if(!samePoint&&cached.residency===null)metrics.unknownSpatialReuseRejected++;}
                        cached=null;nextSampleAt=-Infinity;requested={latitude:to.latitude,longitude:to.longitude,from:{...from},to:{...to}};
                        if(!removePost)schedule();return false;
                    }
                    cached.contactReported=true;lastContactEvidence={source:'rendered-depth',point:{latitude:cached.latitude,longitude:cached.longitude,height:cached.top}};return 'model';
                }
            }
            return false;
        }
        function collision(from,to,radius=.25){
            const contact=collisionCore(from,to,radius),m=metrics?.nativeCpuShadow;
            if(contact==='structure'||!m||!nativeShadow||!(physicsFrame?frameSupported:supported())||!from||!to||
                ![from.latitude,from.longitude,from.height,to.latitude,to.longitude,to.height,radius].every(Number.isFinite)||radius<=0||radius>1)return contact;
            const start=now();if(start<nextShadowAt&&(contact!=='model'||repeatedRayContact))return contact;
            nextShadowAt=start+shadowIntervalMs;
            let attempted=false;
            try{
                const r=nativeShadow(from,to,radius);if(!r)return contact;attempted=true;
                if(!['sampled','partial','budget','unavailable'].includes(r.state)||![r.nodes,r.triangles].every(x=>Number.isFinite(x)&&x>=0))throw Error('Invalid native CPU shadow observation');
                m.samples++;m[r.state]++;m.nodes+=r.nodes;m.triangles+=r.triangles;
                m.headerTested+=r.headerTested??0;m.headerTriangles+=r.headerTriangles??0;if(r.headerHit===true)m.headerCpuHits++;
                const gpuContact=contact==='model';if(gpuContact)m.gpuContacts++;
                if(r.hit===true)m.cpuHits++;else if(r.hit===false)m.testedMisses++;
                // Even a fully tested local selection is not global coverage.
                // GPU contact may refer to another layer or a cached top surface.
                if(r.state==='sampled'){
                    if(r.hit&&gpuContact)m.bothContacts++;
                    else if(r.hit)m.cpuHitWithoutGpuContact++;
                    else if(gpuContact)m.gpuContactWithoutCpuHit++;
                    else m.neitherContact++;
                }
                m.last={...r,gpuContact};
            }catch(_){attempted=true;m.errors++;}
            finally{if(attempted){const cost=Math.max(0,now()-start);m.totalMs+=cost;m.maxMs=Math.max(m.maxMs,cost);scheduler?.critical(cost);}}
            return contact;
        }
        return {setEnabled,resetContacts,collision,benchmarkRayBlocked,gpuProbeTiming,lastContactEvidence:()=>lastContactEvidence,beginPhysicsFrame,endPhysicsFrame,get enabled(){return enabled;},setDiagnosticsEnabled,diagnostics,dispose(){
            enabled=false;disposed=true;resetContacts();removePost?.();
        },
            status(){return {enabled,samples,lastSampleMs,approximate:true,method:nativeRaySource?'rendered-depth-and-directional-ray':'rendered-top-surface-depth',
                completeGeometryCoverage:false,pending:!!requested||timer!==null,probe:probeObservation(),diagnostics:diagnostics()};}};
    }
    return {create};
});
