/* Bounded synthetic supports for explicitly mapped bridge decks. The source
 * deck stays untouched; pier spacing is illustrative, not surveyed engineering. */
(function(root,factory){
    const api=factory(typeof module==='object'&&module.exports?require('../map/map_providers.js'):root.FPVMapProviders);
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVBridgeSupports=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(Credits){
    'use strict';
    const creditApi=Credits??{retainStaticCredit:(d,c)=>d?.addStaticCredit(c),releaseStaticCredit:(d,c)=>d?.removeStaticCredit(c)};
    const R=6378137,DEG=Math.PI/180,RADIUS=600,MAX_BYTES=2*1024*1024;
    const ENDPOINTS=['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter'];
    const BUDGETS={quality:128,balanced:96,performance:48,compatibility:24,navigation:64};
    const afterFrame=signal=>new Promise(resolve=>{
        let frame=null,timer=null;
        const finish=()=>{if(frame!==null)globalThis.cancelAnimationFrame?.(frame);clearTimeout(timer);
            signal?.removeEventListener('abort',finish);resolve();};
        if(signal?.aborted){finish();return;}
        const defer=()=>{frame=null;timer=setTimeout(finish,0);};
        signal?.addEventListener('abort',finish,{once:true});
        if(typeof globalThis.requestAnimationFrame==='function')frame=globalThis.requestAnimationFrame(defer);
        else defer();
    });
    const finite=Number.isFinite;
    const distance=(a,b)=>Math.hypot((a.longitude-b.longitude)*DEG*R*Math.cos((a.latitude+b.latitude)*DEG/2),
        (a.latitude-b.latitude)*DEG*R);
    const valid=p=>p&&[p.longitude,p.latitude].every(finite)&&p.longitude>=5.8&&p.longitude<=10.7&&
        p.latitude>=45.6&&p.latitude<=47.9;
    // The rendered support is a 12-sided closed ENU prism. Clip the swept
    // centre against its radius-expanded half spaces (conservative at edges).
    function supportIntersects(p,a,b,radius=.25){
        if(!p||!a||!b||![p.longitude,p.latitude,p.bottom,p.top,p.radius,a.longitude,a.latitude,a.height,b.longitude,b.latitude,b.height,radius].every(finite)||radius<0||radius>1||p.radius<=0||p.top<=p.bottom)return false;
        // Cheap geographic rejection before ECEF conversion; margin includes
        // the small variation in scale with height in the supported region.
        const pad=(p.radius+radius+1)/65000;
        if(Math.max(a.longitude,b.longitude)<p.longitude-pad||Math.min(a.longitude,b.longitude)>p.longitude+pad||
            Math.max(a.latitude,b.latitude)<p.latitude-pad||Math.min(a.latitude,b.latitude)>p.latitude+pad||
            Math.max(a.height,b.height)<p.bottom-radius-1||Math.min(a.height,b.height)>p.top+radius+1)return false;
        const lon=p.longitude*DEG,lat=p.latitude*DEG,sl=Math.sin(lon),cl=Math.cos(lon),sp=Math.sin(lat),cp=Math.cos(lat),mid=(p.top+p.bottom)/2;
        const e2=6.6943799901413165e-3;
        const ecef=(l,f,h)=>{const sf=Math.sin(f),cf=Math.cos(f),n=R/Math.sqrt(1-e2*sf*sf);return [(n+h)*cf*Math.cos(l),(n+h)*cf*Math.sin(l),(n*(1-e2)+h)*sf];};
        const origin=ecef(lon,lat,mid);
        const local=q=>{const [x,y,z]=ecef(q.longitude*DEG,q.latitude*DEG,q.height).map((v,i)=>v-origin[i]);return [-sl*x+cl*y,-sp*cl*x-sp*sl*y+cp*z,cp*cl*x+cp*sl*y+sp*z];};
        const u=local(a),v=local(b);let enter=0,exit=1;
        function clip(x,y,limit){const d=y-x;if(Math.abs(d)<1e-12)return x<=limit;if(d>0)exit=Math.min(exit,(limit-x)/d);else enter=Math.max(enter,(limit-x)/d);return enter<=exit;}
        const half=(p.top-p.bottom)/2+radius;
        if(!clip(u[2],v[2],half)||!clip(-u[2],-v[2],half))return false;
        const side=p.radius*Math.cos(Math.PI/12)+radius;
        for(let i=0;i<12;i++){const t=(i+.5)*Math.PI/6,x=Math.cos(t),y=Math.sin(t);if(!clip(x*u[0]+y*u[1],x*v[0]+y*v[1],side))return false;}
        return true;
    }
    // Structural tags are authoritative; names only qualify when they explicitly
    // name the bridge type. A generic footbridge or a road name is insufficient.
    function mappedOnlyBridge(value){
        const tags=value?.tags||value||{};
        const structure=`${tags.bridge||''} ${tags['bridge:structure']||''} ${tags.bridgeType||''} ${tags.structure||''}`;
        const name=String(value?.name||tags.name||'').normalize('NFKC');
        return value?.mappedOnly===true||
            /(?:^|[\s;,])(?:suspension|cable[-_ ]?stayed|arch|hanging|suspended)(?=$|[\s;,])/i.test(structure)||
            /\b(?:suspension|hanging|suspended|rope)[ -]+(?:foot[ -]?)?bridge\b|\b(?:Hängebrücke|Haengebruecke)\b|\b(?:pont|passerelle)\s+suspendu[e]?\b|\bponte\s+sospeso\b/i.test(name);
    }
    // An unclassified native/aviation deck can overlap a classified OSM span.
    // Exclude guesses only along that span, not on a road crossing underneath it.
    function onMappedOnlySpan(point,before,after,bridges){
        const scale=R*DEG*Math.cos(point.latitude*DEG),dy=R*DEG,
            vx=(after.longitude-before.longitude)*scale,vy=(after.latitude-before.latitude)*dy;
        for(const bridge of bridges){
            const line=bridge.coordinates;
            for(let i=1;i<line.length;i++){
                const a=line[i-1],b=line[i],dx=(b.longitude-a.longitude)*scale,by=(b.latitude-a.latitude)*dy,
                    length2=dx*dx+by*by;
                if(!length2)continue;
                const px=(point.longitude-a.longitude)*scale,py=(point.latitude-a.latitude)*dy,
                    t=(px*dx+py*by)/length2;
                if(t<0||t>1||Math.hypot(px-t*dx,py-t*by)>12)continue;
                const alignment=Math.abs(vx*dx+vy*by)/Math.sqrt((vx*vx+vy*vy)*length2);
                if(alignment>=.9)return true;
            }
        }
        return false;
    }
    const supportKind=tags=>/^(?:pier|lift_pier|pivot_pier|pylon)$/.test(String(tags?.['bridge:support']||''))||
        tags?.man_made==='bridge_pier';
    const metres=value=>{
        if(finite(value))return value;
        const match=typeof value==='string'&&value.trim().match(/^(\d+(?:\.\d+)?)\s*(?:m)?$/);
        return match?Number(match[1]):null;
    };
    const suppliedHeight=(properties,coordinate)=>{
        if(finite(properties?.deckMetersWgs84))return properties.deckMetersWgs84;
        if(['WGS84_ELLIPSOID','EPSG:4979'].includes(properties?.elevationReference||properties?.heightReference||
            properties?.coordinateReference)&&finite(coordinate?.[2]))return coordinate[2];
        return null;
    };
    function mappedPier(id,coordinates,tags={},properties={}){
        if(!coordinates.length||!coordinates.every(valid))return null;
        const ring=coordinates.length>2&&distance(coordinates[0],coordinates.at(-1))<.1?
            coordinates.slice(0,-1):coordinates;
        const center={longitude:ring.reduce((sum,p)=>sum+p.longitude,0)/ring.length,
            latitude:ring.reduce((sum,p)=>sum+p.latitude,0)/ring.length};
        const radius=Math.max(.4,Math.min(6,Math.max(...ring.map(p=>distance(center,p)))||
            metres(tags.diameter)/2||.8));
        const height=metres(tags.height??properties.heightMeters);
        return {...center,id:String(id),radius,mapped:true,source:properties.source||'OpenStreetMap',
            topMetersWgs84:suppliedHeight(properties),
            heightMeters:finite(height)&&height>=2.5&&height<=150?height:null};
    }
    function parseBridgeData(document){
        if(!document||!Array.isArray(document.elements))throw Error('Invalid bridge response');
        const bridges=[],piers=[],seen=new Set();let vertices=0;
        for(const element of document.elements.slice(0,512)){
            if(!element||!Number.isSafeInteger(element.id)||!element.tags)continue;
            const tags=element.tags,key=`${element.type}/${element.id}${element.part?`:${element.part}`:''}`;
            if(seen.has(key))continue;seen.add(key);
            const geometry=element.type==='node'?[element]:element.geometry;
            if(!Array.isArray(geometry)||geometry.length<1||geometry.length>256)continue;
            const coordinates=geometry.map(p=>({longitude:p?.lon,latitude:p?.lat}));
            if(!coordinates.every(valid)||(vertices+=coordinates.length)>8192)continue;
            if(supportKind(tags)){
                const pier=mappedPier(`osm-support:${key}`,coordinates,tags);
                if(pier&&piers.length<192)piers.push(pier);
                continue;
            }
            if(element.type!=='way'||(!tags.highway&&!tags.railway)||!tags.bridge||
                /^(?:no|false|0)$/i.test(tags.bridge)||coordinates.length<2||bridges.length>=48)continue;
            bridges.push({id:`osm-bridge:${element.id}${element.part?`:${element.part}`:''}`,coordinates,
                name:String(tags.name||'Bridge').slice(0,120),source:'OpenStreetMap',sourceId:`way/${element.id}`,
                mappedOnly:mappedOnlyBridge(tags),bridgeType:String(tags['bridge:structure']??tags.bridge??'').slice(0,80)});
        }
        return {bridges,piers};
    }
    function parseSourceFeatures(input,{sourceId='osint',elevationReference,source=sourceId}={}){
        const features=Array.isArray(input)?input:input?.type==='FeatureCollection'?input.features:[];
        const bridges=[],piers=[];
        if(!Array.isArray(features))return {bridges,piers};
        for(const [index,feature] of features.slice(0,3600).entries()){
            const properties={elevationReference,...(feature?.properties||{}),...(feature?.tags||{})},tags=properties.tags||properties;
            if(feature?.sourceType==='BRIDGE'&&feature.supportOnly!==true&&Array.isArray(feature.parts)){
                for(const [part,piece] of feature.parts.slice(0,16).entries()){
                    if(bridges.length>=48)break;
                    if(!['LineString','PolygonOuter'].includes(piece.kind)||piece.elevated!==true||!Array.isArray(piece.coordinates)||
                        piece.coordinates.length<2||piece.coordinates.length>512)continue;
                    let coordinates=piece.coordinates.map(p=>({longitude:p?.[0],latitude:p?.[1],
                        height:suppliedHeight(properties,p)}));
                    if(!coordinates.every(p=>valid(p)&&finite(p.height)))continue;
                    if(piece.kind==='PolygonOuter'){
                        if(distance(coordinates[0],coordinates.at(-1))<.1)coordinates=coordinates.slice(0,-1);
                        const n=coordinates.length;if(n<3)continue;
                        const lon=coordinates.reduce((sum,p)=>sum+p.longitude,0)/n,
                            lat=coordinates.reduce((sum,p)=>sum+p.latitude,0)/n,
                            scale=R*DEG*Math.cos(lat*DEG);
                        const points=coordinates.map(p=>({x:(p.longitude-lon)*scale,
                            y:(p.latitude-lat)*R*DEG,height:p.height}));
                        const xx=points.reduce((sum,p)=>sum+p.x*p.x,0),yy=points.reduce((sum,p)=>sum+p.y*p.y,0),
                            cross=points.reduce((sum,p)=>sum+p.x*p.y,0),angle=.5*Math.atan2(2*cross,xx-yy);
                        const projected=points.map(p=>({...p,d:p.x*Math.cos(angle)+p.y*Math.sin(angle)}));
                        const meanH=points.reduce((sum,p)=>sum+p.height,0)/n,
                            denominator=projected.reduce((sum,p)=>sum+p.d*p.d,0),
                            grade=denominator?projected.reduce((sum,p)=>sum+p.d*(p.height-meanH),0)/denominator:0;
                        if(Math.abs(grade)>.5)continue;
                        coordinates=[Math.min(...projected.map(p=>p.d)),Math.max(...projected.map(p=>p.d))].map(d=>({
                            longitude:lon+d*Math.cos(angle)/scale,latitude:lat+d*Math.sin(angle)/(R*DEG),height:meanH+grade*d}));
                    }
                    bridges.push({id:`${sourceId}:${feature.id??index}:${part}`,source,
                        sourceId:String(feature.id??index),coordinates,
                        mappedOnly:mappedOnlyBridge({...properties,...tags,name:feature.name||tags.name}),
                        profileMethod:'aviation-obstacle-profile',name:String(feature.name||'Bridge').slice(0,120)});
                }
                continue;
            }
            const geometry=feature?.geometry;
            if(!geometry)continue;
            const id=`${sourceId}:${feature.id??index}`;
            const asPoint=p=>({longitude:p?.[0],latitude:p?.[1]});
            if(supportKind(tags)){
                const raw=geometry.type==='Point'?[geometry.coordinates]:geometry.type==='Polygon'?
                    geometry.coordinates?.[0]:geometry.type==='LineString'?geometry.coordinates:[];
                if(!Array.isArray(raw)||raw.length>256)continue;
                const pier=mappedPier(id,raw.map(asPoint),tags,{...properties,source,
                    deckMetersWgs84:suppliedHeight(properties,raw[0])});
                if(pier)piers.push(pier);
                continue;
            }
            if(!tags.bridge||/^(?:no|false|0)$/i.test(tags.bridge))continue;
            const lines=geometry.type==='LineString'?[geometry.coordinates]:
                geometry.type==='MultiLineString'?geometry.coordinates:[];
            if(!Array.isArray(lines))continue;
            for(const [part,line] of lines.slice(0,16).entries()){
                if(!Array.isArray(line)||line.length<2||line.length>256)continue;
                const coordinates=line.map(p=>({...asPoint(p),height:suppliedHeight(properties,p)}));
                if(!coordinates.every(valid))continue;
                bridges.push({id:`${id}:${part}`,source,sourceId:id,coordinates,
                    name:String(feature.name||tags.name||'Bridge').slice(0,120),
                    mappedOnly:mappedOnlyBridge(tags)});
            }
        }
        return {bridges:bridges.slice(0,48).map(p=>({...p,sourceSetId:sourceId})),
            piers:piers.slice(0,192).map(p=>({...p,sourceSetId:sourceId}))};
    }
    function parseBridges(document){
        return parseBridgeData(document).bridges.filter(bridge=>!bridge.mappedOnly);
    }
    // Published Ganter bridge span sequence, south to north. Only this exact
    // offline OSM way is eligible; positions are chainage estimates, not surveyed.
    const ganterUuid='{5D51F25F-57AC-4574-9E4F-29BD4E724CCE}';
    const ganterSpans=[35,50,80,127,174,127,50,35];
    function reviewedGanterStations(bridge){
        if(bridge.source!=='OpenStreetMap'||bridge.sourceId!=='way/8115449'||bridge.bridgeType!=='cable-stayed')return [];
        const line=bridge.coordinates.slice();if(line.length<2||!line.every(valid))return [];
        if(line[0].latitude>line.at(-1).latitude)line.reverse();
        if(distance(line[0],{longitude:8.054888,latitude:46.2949856})>8||distance(line.at(-1),{longitude:8.0478045,latitude:46.2979185})>8)return [];
        const distances=[0];for(let i=1;i<line.length;i++)distances.push(distances.at(-1)+distance(line[i-1],line[i]));
        const total=distances.at(-1);if(Math.abs(total-678)>35)return [];
        const at=d=>{let i=0;while(i<distances.length-2&&distances[i+1]<d)i++;const a=line[i],b=line[i+1],t=(d-distances[i])/(distances[i+1]-distances[i]||1);return {longitude:a.longitude+(b.longitude-a.longitude)*t,latitude:a.latitude+(b.latitude-a.latitude)*t};};
        let chainage=0;return ganterSpans.slice(0,-1).map((span,i)=>{chainage+=span;const d=chainage*total/678,p=at(d);return {...p,id:`ganter-reviewed:8115449:${i+1}`,sourceId:ganterUuid,source:'ch.swisstopo.swisstlm3d.3d',positionSource:'OpenStreetMap',axisSourceId:'8115449',bridgeType:'cable-stayed',mapped:false,reviewedStation:true,expectedUuid:ganterUuid,chainageM:chainage,probes:[at(d-4),p,at(d+4)],radius: i===3||i===4?2.5:1.5};});
    }
    function stations(bridges,center,budget=96,piers=[]){
        const result=[],matched=new Set(),mappedOnly=bridges.filter(mappedOnlyBridge);
        const wayId=b=>/^(?:way\/|osm-way\/|osm-axis:)(\d+)(?:$|:)/.exec(b.nativeStationKey??b.sourceId??'')?.[1]??
            /(?:^|:)osm-way\/(\d+)(?:$|:)/.exec(b.nativeStationKey??'')?.[1];
        const native=bridges.filter(b=>b.profileMethod==='loaded-native-road'&&b.nativeIdentified&&wayId(b));
        const shadowed=(bridge,p,a,b)=>{const id=wayId(bridge);return !!id&&bridge.source==='OpenStreetMap'&&
            native.some(n=>wayId(n)===id&&onMappedOnlySpan(p,a,b,[n]));};
        for(const bridge of bridges){
            const line=bridge.coordinates,cumulative=[0];
            for(let i=1;i<line.length;i++)cumulative.push(cumulative.at(-1)+distance(line[i-1],line[i]));
            const total=cumulative.at(-1);
            if(total<(bridge.stableSection?23.9:24)||total>20000)continue;
            const at=d=>{
                let i=0;while(i<cumulative.length-2&&cumulative[i+1]<d)i++;
                const t=(d-cumulative[i])/(cumulative[i+1]-cumulative[i]||1);
                return {longitude:line[i].longitude+(line[i+1].longitude-line[i].longitude)*t,
                    latitude:line[i].latitude+(line[i+1].latitude-line[i].latitude)*t,
                    height:finite(line[i].height)&&finite(line[i+1].height)?
                        line[i].height+(line[i+1].height-line[i].height)*t:null};
            };
            const nearest=p=>{
                let best=null;
                for(let i=1;i<line.length;i++){
                    const a=line[i-1],b=line[i],scale=R*DEG*Math.cos(p.latitude*DEG),
                        dx=(b.longitude-a.longitude)*scale,dy=(b.latitude-a.latitude)*R*DEG,
                        px=(p.longitude-a.longitude)*scale,py=(p.latitude-a.latitude)*R*DEG,
                        t=Math.max(0,Math.min(1,(px*dx+py*dy)/(dx*dx+dy*dy||1))),
                        gap=Math.hypot(px-dx*t,py-dy*t);
                    if(!best||gap<best.gap)best={gap,along:cumulative[i-1]+(cumulative[i]-cumulative[i-1])*t};
                }
                return best;
            };
            const mapped=piers.map(pier=>({pier,near:nearest(pier)})).filter(({pier,near})=>
                !matched.has(pier.id)&&near&&near.gap<=12&&near.along>1&&near.along<total-1);
            if(mapped.length){
                for(const {pier,near} of mapped){
                    if(center&&distance(pier,center)>RADIUS+100)continue;
                    const profile=at(near.along);
                    result.push({...pier,positionSource:pier.source,sourceId:bridge.sourceId,source:bridge.source,
                        deckMetersWgs84:finite(pier.topMetersWgs84)?pier.topMetersWgs84:profile.height,
                        profileMethod:bridge.profileMethod,sourceSetId:bridge.sourceSetId,sourceFeatureId:bridge.id,
                        positionSourceSetId:pier.sourceSetId,positionFeatureId:pier.id,
                        probes:[at(Math.max(0,near.along-4)),{...pier,height:profile.height},at(Math.min(total,near.along+4))]});
                    matched.add(pier.id);if(result.length>=budget)return result;
                }
                continue;
            }
            if(mappedOnlyBridge(bridge)){
                for(const p of reviewedGanterStations(bridge)){
                    if(center&&distance(p,center)>RADIUS+100)continue;
                    if(!result.some(q=>distance(p,q)<2))result.push(p);
                    if(result.length>=budget)return result;
                }
                continue;
            }
            if(Array.isArray(bridge.nativeStations)){
                for(const p of bridge.nativeStations){
                    if(center&&distance(p,center)>RADIUS+100)continue;
                    if(onMappedOnlySpan(p,p.probes[0],p.probes[2],mappedOnly)||result.some(q=>distance(p,q)<2))continue;
                    result.push({...p,id:JSON.stringify(['native-axis-pier',bridge.nativeStationKey,bridge.sourceId,p.station,p.longitude.toFixed(7),p.latitude.toFixed(7)]),
                        sourceId:bridge.sourceId,source:bridge.source,...(bridge.positionSource?{positionSource:bridge.positionSource}:{}),mapped:false,deckMetersWgs84:p.height,profileMethod:bridge.profileMethod,nativeIdentified:bridge.nativeIdentified===true,axisSourceId:wayId(bridge),bridgeType:bridge.bridgeType});
                    if(result.length>=budget)return result;
                }
                continue;
            }
            const spacing=/^(?:beam|girder|viaduct)$/i.test(bridge.bridgeType??'')?36:28;
            const spans=Math.max(2,Math.ceil(total/spacing));
            for(let i=1;i<spans;i++){
                const along=total*i/spans,p=at(along);
                const before=at(Math.max(0,along-4)),after=at(Math.min(total,along+4));
                if(onMappedOnlySpan(p,before,after,mappedOnly)||shadowed(bridge,p,before,after))continue;
                if(center&&distance(p,center)>RADIUS+100)continue;
                if(result.some(q=>distance(p,q)<2))continue;
                result.push({...p,id:bridge.nativeStationKey?JSON.stringify(['native-pier',bridge.nativeStationKey,bridge.sourceId,p.longitude.toFixed(6),p.latitude.toFixed(6)]):`${bridge.id}:${i}`,sourceId:bridge.sourceId,
                    source:bridge.source,...(bridge.positionSource?{positionSource:bridge.positionSource}:{}),mapped:false,deckMetersWgs84:p.height,profileMethod:bridge.profileMethod,sourceSetId:bridge.sourceSetId,sourceFeatureId:bridge.id,axisSourceId:wayId(bridge),bridgeType:bridge.bridgeType,
                    probes:[at(along-4),p,at(along+4)]});
                if(result.length>=budget)return result;
            }
        }
        for(const pier of piers){
            if(matched.has(pier.id)||(!finite(pier.topMetersWgs84)&&!finite(pier.heightMeters))||
                (center&&distance(pier,center)>RADIUS+100))continue;
            result.push({...pier,sourceId:pier.id,sourceFeatureId:pier.id,deckMetersWgs84:pier.topMetersWgs84,probes:[pier,pier,pier]});
            if(result.length>=budget)break;
        }
        return result;
    }
    function create(C,viewer,{sampleTerrain=async()=>[],ready=()=>true,cachedOnly=false,
        isOnline=()=>globalThis.navigator?.onLine!==false,isNavigationActive=()=>false,
        getDeckTileset=null,discoverBridges=null,disposeDiscovery=()=>{},
        fetcher=(...args)=>fetch(...args),now=()=>Date.now(),yieldBatch=afterFrame,terrainIdentity=()=>null,
        mobile=false,reuseFlightDeck=false,sessionReuse=false,allowStandaloneSources=true,pickBudget=null,commitNative=()=>{},lookahead=()=>[],invalidateDiscovery=()=>{},discoveryDiagnostics=()=>null,setDiscoveryDiagnostics=()=>{},discoveryV2=false,scheduler=null,offlineIndex=null}={}){
        const scene=viewer.scene;
        let enabled=false,structuresEnabled=false,benchmarkSuppressed=false,disposed=false,profile='balanced',opacity=1,revision=0,controller=null;
        const sourceSets=new Map();let benchmarkFocusKey=null;
        // Exact coordinates only: no quantization/interpolation and no reuse
        // across terrain providers. In-memory, bounded, successful samples only.
        const groundCache=new Map(),GROUND_LIMIT=2048,GROUND_TTL=120000;
        let groundIdentity=terrainIdentity(),metrics=null;
        // Cache only coherent three-probe groups against the actual selected
        // native geometry. Never reuse a provisional/missing height or a
        // most-detailed result that may differ from the visible LOD.
        const deckCache=new Map(),observations=new Map(),detailedAttempts=new Map(),validatedSupports=new Map(),DECK_LIMIT=512,DECK_TTL=30000,FLIGHT_DECK_TTL=120000;
        const geometryIds=new WeakMap();let nextGeometryId=0,deckEpoch=0,visualEpoch=0,deckTileset=null;
        let partialRetryAt=null;
        // Optional promotion of a still-valid short cache hit is background work.
        // Movement, tile progress and partial scans must not multiply that budget.
        const DECK_PROMOTION_INTERVAL=30000;let nextDeckPromotionAt=-Infinity;
        function geometryId(object){
            if(!object||typeof object!=='object')return null;
            if(!geometryIds.has(object))geometryIds.set(object,++nextGeometryId);
            return geometryIds.get(object);
        }
        function invalidateDeckCache(notify=true){partialRetryAt=null;nextDeckPromotionAt=-Infinity;confirmedDecks.clear();deckCache.clear();observations.clear();detailedAttempts.clear();validatedSupports.clear();deckEpoch++;lastRefreshAt=-Infinity;if(notify)invalidateDiscovery();}
        // Portal uniforms/masks alter the visual pick pass, not the real
        // bridge source. Invalidate only LOD-bound observations, not confirmed
        // heights, world-space instances or in-progress native discovery.
        function invalidateVisualPicking(){
            if(disposed)return;
            visualEpoch++;
            for(const [key,entry] of deckCache)if(!entry.confirmed)deckCache.delete(key);
            if(metrics)metrics.deckVisualInvalidations++;
        }
        // A graphics budget changes selected LOD, not the source identity.
        // Abort only the unfinished sampling batch; keep source-scoped native
        // observations and independently confirmed decks. Actual source/terrain
        // changes still go through full invalidation.
        function invalidateLod(){
            if(disposed)return;
            deckCache.clear();observations.clear();detailedAttempts.clear();deckEpoch++;
            if(getDeckTileset?.()===deckTileset&&ready())supportEpoch=deckEpoch;
            ++revision;controller?.abort();pending=null;pendingCenter=null;lastRefreshAt=-Infinity;
            if(metrics)metrics.deckLodInvalidations++;
        }
        function deckSignature(candidate,base){
            const tileset=getDeckTileset?.();
            if(tileset!==deckTileset){deckTileset=tileset;invalidateDeckCache(false);}
            // Cesium 3D Tiles does not expose the selected tile array publicly.
            // Fail closed on unsupported versions, incomplete bounds or empty
            // selections. No general scene/terrain picks are ever cached.
            if(!tileset||tileset.show!==true||!Array.isArray(tileset._selectedTiles)||!finite(base))return null;
            const rays=candidate.probes.map(q=>{
                const a=C.Cartesian3.fromDegrees(q.longitude,q.latitude,base),b=C.Cartesian3.fromDegrees(q.longitude,q.latitude,base+1);
                const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,length=Math.hypot(dx,dy,dz);
                return {a,dx:dx/length,dy:dy/length,dz:dz/length,length};
            });
            if(rays.some(r=>!finite(r.length)||r.length<.5))return null;
            const relevant=[];
            for(const tile of tileset._selectedTiles){
                const sphere=tile?.boundingSphere,c=sphere?.center,r=sphere?.radius;
                if(!c||![c.x,c.y,c.z,r].every(finite)||r<0)return null;
                // A vertical pick can hit any height. Test perpendicular
                // distance to the entire vertical ray, not a height band.
                const near=rays.some(({a,dx,dy,dz})=>{
                    const x=c.x-a.x,y=c.y-a.y,z=c.z-a.z,t=x*dx+y*dy+z*dz;
                    return Math.hypot(x-t*dx,y-t*dy,z-t*dz)<=r+5;
                });
                if(!near)continue;
                const tileId=geometryId(tile),contentId=geometryId(tile.content);
                if(tile.contentReady!==true||!tileId||!contentId)return null;
                relevant.push(`${tileId}:${contentId}`);
            }
            return relevant.length?`${deckEpoch}/${visualEpoch}/${relevant.sort().join(',')}`:null;
        }
        const deckKey=(p,base)=>JSON.stringify([p.id,p.source,p.sourceId,p.deckMetersWgs84??null,p.heightMeters??null,base,p.probes.map(q=>[q.longitude,q.latitude])]);
        const flightDeckKey=p=>JSON.stringify([p.id,p.source,p.sourceId,p.deckMetersWgs84??null,p.heightMeters??null,p.probes.map(q=>[q.longitude,q.latitude])]);
        const confirmedDecks=new Map(),CONFIRMED_TTL=sessionReuse?Infinity:300000;
        const sessionNative=record=>sessionReuse&&record?.candidate.nativeIdentified===true&&record.candidate.profileMethod==='loaded-native-road'&&finite(record.candidate.observedAt);
        const sessionValidated=record=>{
            if(sessionNative(record))return true;
            if(!discoveryV2||!sessionReuse||!record)return false;
            const confirmed=confirmedDecks.get(flightDeckKey(record.candidate));
            return !!confirmed&&Math.abs(confirmed.base-record.base)<=.25&&plausibleDeck(record.candidate,confirmed.heights,record.base)&&
                Math.abs(confirmed.heights[1]-(record.support.top+.1))<=.25;
        };
        const usableRecord=record=>record&&(now()-record.at<FLIGHT_DECK_TTL||sessionValidated(record));
        const retainedPool=()=>{
            if(!sessionReuse)return supports;
            const seen=new Set(supports.map(p=>p.id)),pool=supports.slice();
            for(const r of validatedSupports.values())if(sessionValidated(r)&&!seen.has(r.support.id)){seen.add(r.support.id);pool.push(r.support);}
            return pool;
        };
        // Prioritize section endpoints and midpoint, not dozens of piers on
        // the same validated bridge. Coordinates are hints, not new evidence.
        function sectionHints(center,priority){
            const sections=new Map();
            for(const record of validatedSupports.values())if(sessionValidated(record)&&distance(record.support,center)<=RADIUS+100){
                const key=record.support.sourceId??record.support.id;
                if(!sections.has(key))sections.set(key,[]);sections.get(key).push(record.support);
            }
            const hints=[];for(const members of sections.values()){
                members.sort((a,b)=>a.longitude-b.longitude||a.latitude-b.latitude);
                for(const index of new Set([0,Math.floor(members.length/2),members.length-1]))hints.push(members[index]);
            }
            return hints.sort((a,b)=>priority(a)-priority(b)).slice(0,12);
        }
        function storeObservation(key,entry){observations.delete(key);observations.set(key,entry);while(observations.size>DECK_LIMIT)observations.delete(observations.keys().next().value);}
        function storeConfirmed(key,entry){confirmedDecks.delete(key);confirmedDecks.set(key,entry);
            while(confirmedDecks.size>DECK_LIMIT)confirmedDecks.delete(confirmedDecks.keys().next().value);}
        function plausibleDeck(p,heights,base){return coherentDeck(heights,base)&&
            (!finite(p.deckMetersWgs84)||Math.abs(heights[1]-p.deckMetersWgs84)<=.75)&&
            heights[1]<=((heights[0]+heights[2])/2)+.75;}

        function coherentDeck(heights,base){return finite(base)&&base>=-500&&base<=9000&&heights.length===3&&
            heights.every(finite)&&Math.max(...heights)-Math.min(...heights)<=2.8&&heights[1]-base>=2.5&&heights[1]-base<=150;}

        function syncGroundIdentity(){
            const identity=terrainIdentity();if(identity!==groundIdentity){groundIdentity=identity;groundCache.clear();invalidateDeckCache();lastRefreshAt=-Infinity;clear(false,'terrain-provider');}
            return identity;
        }
        async function sampleGround(candidates,signal){
            const identity=syncGroundIdentity(),instant=now(),missing=new Map(),result=[];
            for(const [i,p] of candidates.entries()){
                const key=`${p.longitude},${p.latitude}`,hit=groundCache.get(key);
                if(hit&&(instant-hit.at<GROUND_TTL||(sessionReuse&&p.nativeIdentified===true&&p.profileMethod==='loaded-native-road'))){
                    result[i]=hit.height;groundCache.delete(key);groundCache.set(key,hit);
                    if(metrics)metrics.groundHits++;
                }else{
                    groundCache.delete(key);if(metrics)metrics.groundMisses++;
                    if(!missing.has(key))missing.set(key,{point:{longitude:p.longitude,latitude:p.latitude},indices:[]});
                    missing.get(key).indices.push(i);
                }
            }
            if(missing.size){
                const started=now(),d=metrics;if(d){d.groundBatches++;d.groundPoints+=missing.size;}
                let values;try{await scheduler?.wait('bridgeTerrain',signal);const launch=now();let operation;
                    try{operation=sampleTerrain([...missing.values()].map(x=>x.point),signal);}
                    finally{scheduler?.record('bridgeTerrain',now()-launch);}
                    values=await operation;}
                finally{if(d)d.groundWallMs+=Math.max(0,now()-started);}
                signal.throwIfAborted?.();
                if(syncGroundIdentity()!==identity||!ready())throw Error('Bridge terrain changed during sampling');
                let j=0;for(const [key,entry] of missing){
                    const height=values?.[j++];for(const index of entry.indices)result[index]=height;
                    if(finite(height)&&height>=-500&&height<=9000)groundCache.set(key,{height,at:now()});
                }
                while(groundCache.size>GROUND_LIMIT)groundCache.delete(groundCache.keys().next().value);
            }
            return result;
        }
        let supportEpoch=-1,supports=[],cache=null,pending=null,pendingCenter=null,lastCenter=null,lastRefreshAt=-Infinity;
        let lastFrameAt=-Infinity,error=null,retryAt=-Infinity,credited=false;
        let remoteFailures=0,remoteError=null,offlineArea=null;
        let admission={candidates:0,rejected:{},reviewed:[]};
        function remoteFailure(err){remoteError=String(err?.message??err).slice(0,160);
            retryAt=now()+Math.min(300000,30000*2**Math.min(remoteFailures++,4));}
        let mapFocus=null;
        let sourceQuery=null,benchmarkMode=0,frozen=false,detailedActive=0,freezeContaminated=false;
        // 0 normal, 1 freeze after warmup, 2 compute without drawing.
        const hidden=()=>benchmarkMode===2;
        const creditDisplay=viewer.cesiumWidget?.creditDisplay;
        const sourceCredits=C.Credit?{
            osm:new C.Credit('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a>',true),
            aviation:new C.Credit('<a href="https://www.bazl.admin.ch/de/luftfahrthindernisdaten-schweiz" target="_blank" rel="noopener">BAZL / Skyguide · Luftfahrthindernisse</a>',false),
            native:new C.Credit('© swisstopo',false)
        }:{};
        const activeCredits=new Set();
        function credits(show){
            const needed=new Set();
            if(show&&!hidden())for(const support of supports){
                if(/OpenStreetMap/.test(support.source||'')||/OpenStreetMap/.test(support.positionSource||''))needed.add('osm');
                if(/BAZL|aviation/i.test(support.source||''))needed.add('aviation');
                if(/swisstopo/i.test(support.source||''))needed.add('native');
            }
            for(const key of activeCredits)if(!needed.has(key)){
                creditApi.releaseStaticCredit(creditDisplay,sourceCredits[key]);activeCredits.delete(key);
            }
            for(const key of needed)if(sourceCredits[key]&&!activeCredits.has(key)){
                creditApi.retainStaticCredit(creditDisplay,sourceCredits[key]);activeCredits.add(key);
            }
        }
        const status=()=>({enabled:enabled&&!disposed,count:supports.length,pending:!!pending,
            sourceCount:sourceSets.size,mappedCount:supports.filter(p=>p.mapped).length,
            quality:'simulation-only',admission:JSON.parse(JSON.stringify(admission)),error,remoteError,remoteFailures,offlineIndex:offlineIndex?.status?.()??null,offlineArea,remoteRetryAt:Number.isFinite(retryAt)?retryAt:null,supports:supports.map(p=>({...p}))});
        const audit=[];
        const idHash=value=>{let hash=2166136261;for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);return (hash>>>0).toString(16).padStart(8,'0');};
        function auditEvent(id,reason){if(!metrics)return;audit.push(`${idHash(id)}:${reason}`);if(audit.length>6)audit.shift();}
        // Fixed geographic grid independent of camera/viewport or source order.
        // Switzerland-only source coverage: local metric grid at 46.8°N.
        // The global support budget also caps the size of each individual chunk.
        const CHUNK_METERS=512,groups=new Map();
        const staged=!!(C.Primitive?.prototype?.update&&C.ShowGeometryInstanceAttribute&&scene.preUpdate?.addEventListener);
        let desired=new Map(),dirty=false;
        const signature=p=>JSON.stringify([p.id,p.longitude,p.latitude,p.bottom,p.top,p.radius]);
        const cell=p=>`${Math.floor((p.longitude-8.4)*DEG*R*Math.cos(46.8*DEG)/CHUNK_METERS+.5)}:${Math.floor((p.latitude-46.8)*DEG*R/CHUNK_METERS+.5)}`;
        const same=(batch,items)=>!!batch&&batch.opacity===opacity&&batch.items.length===items.length&&
            batch.items.every((p,i)=>signature(p)===signature(items[i]))&&!batch.hidden.size;
        const published=()=>[...groups.values()].flatMap(g=>g.active?.items.filter(p=>!g.active.hidden.has(p.id))??[]);
        const allBatches=()=>[...groups.values()].flatMap(g=>[g.active,g.pending].filter(Boolean));
        function removeBatch(batch){
            if(!batch)return;
            const d=metrics,start=d?now():0;
            scene.primitives.remove(batch.wrapper);
            if(d){d.primitiveDisposals++;d.primitiveDisposeMs+=Math.max(0,now()-start);}
        }
        function removeSupportPrimitive(){
            for(const batch of allBatches())removeBatch(batch);
            groups.clear();desired.clear();dirty=false;
        }
        function buildChunk(items){
            const started=now(),d=metrics,color=C.Color.fromBytes(137,139,133,Math.round(opacity*255));
            const instances=items.map(p=>new C.GeometryInstance({id:p.id,
                geometry:new C.CylinderGeometry({length:p.top-p.bottom,topRadius:p.radius,bottomRadius:p.radius,
                    slices:12,vertexFormat:C.PerInstanceColorAppearance.VERTEX_FORMAT}),
                modelMatrix:C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(p.longitude,p.latitude,(p.top+p.bottom)/2)),
                attributes:{color:C.ColorGeometryInstanceAttribute.fromColor(color),
                    ...(staged?{show:new C.ShowGeometryInstanceAttribute(true)}:{})}}));
            // Small cylinder batches are cheap to construct. Larger batches use
            // Cesium's worker path; publication is staged in either case.
            const primitive=new C.Primitive({geometryInstances:instances,asynchronous:staged&&items.length>=16,
                appearance:new C.PerInstanceColorAppearance({closed:true,translucent:opacity<1}),
                shadows:C.ShadowMode?.DISABLED});
            const batch={primitive,wrapper:primitive,items:items.slice(),opacity,hidden:new Set(),started,ready:!staged,failed:false};
            if(staged){
                // Execute Cesium's normal update to prepare GPU resources, but
                // do not submit pending commands before the atomic swap.
                batch.wrapper={update(frameState){if(batch.failed)return;const start=frameState.commandList.length;
                    try{primitive.update(frameState);if(!batch.ready)frameState.commandList.length=start;}
                    catch(_){frameState.commandList.length=start;batch.failed=true;dirty=true;scene.requestRender?.();}},
                    isDestroyed(){return primitive.isDestroyed();},destroy(){if(!primitive.isDestroyed())primitive.destroy();}};
            }
            try{scene.primitives.add(batch.wrapper);}catch(e){if(staged)batch.wrapper.destroy();else primitive.destroy?.();throw e;}
            if(d){d.geometryBuilds++;d.chunkBuilds++;d.builtInstances+=items.length;d.geometryBuildMs+=Math.max(0,now()-started);}
            return batch;
        }
        function publish(g,batch){
            if(metrics){
                const activeCount=[...groups.values()].filter(x=>x.active).length;
                if(g.active){metrics.primitiveReplacements++;if(activeCount===1&&desired.size===1)metrics.fullRebuilds++;else metrics.incrementalUpdates++;}
                else if(activeCount)metrics.incrementalUpdates++;
                metrics.chunkPublications++;metrics.chunkReadyWallMs+=Math.max(0,now()-batch.started);
            }
            batch.ready=true;removeBatch(g.active);g.active=batch;g.pending=null;g.failure=null;scene.requestRender?.();
        }
        function pumpGeometry(){
            if(!dirty||disposed||!enabled||hidden()||frozen||quiescent)return;
            // At most one pending replacement across the entire support layer.
            for(const g of groups.values()){
                const b=g.pending;
                if(g.active?.failed){removeBatch(g.active);g.active=null;if(metrics)metrics.chunkFailures++;}
                if(!b)continue;
                if(now()-b.started>15000&&!b.primitive.ready)b.failed=true;
                if(b.failed){removeBatch(b);g.pending=null;g.failure={items:b.items,opacity:b.opacity,at:now()};if(metrics)metrics.chunkFailures++;}
                else if(b.primitive.ready)publish(g,b);
                else{scene.requestRender?.();return;}
            }
            dirty=false;
            for(const [key,items] of desired){
                let g=groups.get(key);if(!g){g={active:null,pending:null,failure:null};groups.set(key,g);}
                if(same(g.active,items))continue;
                if(g.failure&&g.failure.opacity===opacity&&g.failure.items.length===items.length&&g.failure.items.every((p,i)=>signature(p)===signature(items[i]))&&now()-g.failure.at<5000)continue;
                if(staged&&scheduler&&!scheduler.admit('bridgeGeometry')){dirty=true;scene.requestRender?.();return;}
                const started=now();
                try{const batch=buildChunk(items);if(staged){g.pending=batch;dirty=true;scene.requestRender?.();return;}publish(g,batch);}
                catch(_){g.failure={items:items.slice(),opacity,at:now()};if(metrics)metrics.chunkFailures++;}
                finally{scheduler?.record('bridgeGeometry',now()-started);}
            }
        }
        function reconcile(next){
            const parts=new Map();for(const p of next){const k=cell(p);if(!parts.has(k))parts.set(k,[]);parts.get(k).push(p);}
            for(const items of parts.values())items.sort((a,b)=>a.id.localeCompare(b.id));
            // Prioritize the current validated admission order (nearest first),
            // without making identities or existing groups camera-dependent.
            desired=parts;
            for(const [key,g] of groups){
                const items=desired.get(key),nextById=new Map((items??[]).map(p=>[p.id,p]));
                if(g.pending&&(g.pending.opacity!==opacity||g.pending.items.some(p=>!nextById.has(p.id)||signature(nextById.get(p.id))!==signature(p)))){
                    removeBatch(g.pending);g.pending=null;if(metrics)metrics.chunkCancelled++;}
                if(g.active){if(same(g.active,items??[])){if(metrics){metrics.chunkReuses++;metrics.reusedInstances+=g.active.items.length;}}
                    else{if(staged&&items){
                        // Explicit removals are hidden immediately; unchanged and
                        // corrected members remain until their replacement is ready.
                        for(const p of g.active.items){const hide=!nextById.has(p.id);if(hide===g.active.hidden.has(p.id))continue;
                            try{const attr=g.active.primitive.getGeometryInstanceAttributes(p.id);
                                attr.show=C.ShowGeometryInstanceAttribute.toValue(!hide,attr.show);
                                if(hide)g.active.hidden.add(p.id);else g.active.hidden.delete(p.id);
                            }catch(_){removeBatch(g.active);g.active=null;break;}}
                    }}
                }
                if(!items){removeBatch(g.active);removeBatch(g.pending);groups.delete(key);}
            }
            dirty=true;scene.requestRender?.();if(!staged)pumpGeometry();
        }
        function clear(preserve=false,reason='reset'){
            if(metrics&&supports.length){metrics.supportCleared+=supports.length;metrics.lastRemovalReason=reason;for(const p of supports)auditEvent(p.id,reason);}
            removeSupportPrimitive();
            supports=[];if(!preserve)validatedSupports.clear();credits(false);scene.requestRender?.();
        }
        function focus(){
            const canvas=scene.canvas||viewer.canvas,camera=viewer.camera;
            // During flight the useful search area is around the aircraft.
            // A centre-of-screen ray can reach a distant mountainside and
            // initialize terrain pickers at every two-second refresh.
            const position=camera?.positionCartographic;
            const cameraPoint=position&&{longitude:position.longitude/DEG,latitude:position.latitude/DEG,height:position.height};
            if(isNavigationActive()){mapFocus=null;return valid(cameraPoint)?cameraPoint:null;}
            // Map orbit/heading changes must not move the search anchor. A
            // true pan/zoom may select a new area; use the original ground ray
            // only after actual camera translation or altitude change.
            if(mapFocus&&valid(cameraPoint)&&distance(cameraPoint,mapFocus.camera)<30&&
                Math.abs(cameraPoint.height-mapFocus.camera.height)<Math.max(20,Math.abs(mapFocus.camera.height)*.02))return mapFocus.target;
            try{
                if(canvas&&C.Cartesian2&&C.Cartographic?.fromCartesian){
                    const pixel=new C.Cartesian2((canvas.clientWidth||canvas.width)/2,(canvas.clientHeight||canvas.height)/2);
                    const ray=camera?.getPickRay?.(pixel),hit=ray&&scene.globe.pick?.(ray,scene);
                    const position=hit&&C.Cartographic.fromCartesian(hit);
                    if(position){const p={longitude:position.longitude/DEG,latitude:position.latitude/DEG};if(valid(p)){
                        if(valid(cameraPoint)&&finite(cameraPoint.height))mapFocus={camera:cameraPoint,target:p};return p;
                    }}
                }
            }catch(_){/* use camera coordinate when a visible ground pick is unavailable */}
            const p=camera?.positionCartographic;
            const result=p&&{longitude:p.longitude/DEG,latitude:p.latitude/DEG};
            return valid(result)?result:null;
        }
        // Hysteresis for already admitted supports only. New geometry still
        // enters within the 700 m discovery area. Retain visible distant piers
        // up to a hard cap, never grow the active geometry budget.
        function retainInArea(p,center){
            const gap=distance(p,center);
            if(gap<=RADIUS+100)return true;
            if(!sessionReuse)return false;
            const admitted=supports.some(q=>q.id===p.id),validated=sessionValidated(validatedSupports.get(p.id));
            const extent=p.top-p.bottom,tall=validated&&finite(extent)&&extent>=12;
            if(!admitted&&!tall)return false;
            if(admitted&&gap<=900)return true;
            const maxRange=tall?Math.min(6000,Math.max(1200,extent*100)):1200;
            if(gap>maxRange)return false;
            try{
                const camera=viewer.camera,frustum=camera.frustum;
                const volume=frustum?.computeCullingVolume?.(camera.positionWC,camera.directionWC,camera.upWC);
                if(!volume||!C.BoundingSphere||C.Intersect?.OUTSIDE===undefined)return false;
                const mid=C.Cartesian3.fromDegrees(p.longitude,p.latitude,(p.top+p.bottom)/2);
                const sphere=new C.BoundingSphere(mid,(p.top-p.bottom)/2+p.radius);
                return volume.computeVisibility(sphere)!==C.Intersect.OUTSIDE;
            }catch(_){return false;}
        }
        async function fetchRoutes(center,signal){
            if(cache&&distance(center,cache.center)<250&&now()-cache.time<300000)return cache.data;
            if(cachedOnly||!isOnline())return {bridges:[],piers:[]};
            const dy=RADIUS/(R*DEG),dx=dy/Math.cos(center.latitude*DEG);
            const box=[center.latitude-dy,center.longitude-dx,center.latitude+dy,center.longitude+dx].join(',');
            const query=`[out:json][timeout:8][maxsize:2097152];(way["highway"]["bridge"](${box});`+
                `way["railway"]["bridge"](${box});`+
                `nwr["bridge:support"~"^(pier|lift_pier|pivot_pier|pylon)$"](${box});`+
                `nwr["man_made"="bridge_pier"](${box}););out geom;`;
            let failure;
            for(const endpoint of ENDPOINTS){
                signal.throwIfAborted?.();
                const timeout=new AbortController(),cancel=()=>timeout.abort();
                signal.addEventListener('abort',cancel,{once:true});
                const timer=setTimeout(()=>timeout.abort(),10000);
                try{
                    const response=await fetcher(`${endpoint}?data=${encodeURIComponent(query)}`,{signal:timeout.signal,credentials:'omit'});
                    if(!response?.ok)throw Error(`Bridge data unavailable (${response?.status||'network'})`);
                    if(Number(response.headers?.get?.('content-length')||0)>MAX_BYTES)throw Error('Bridge response exceeds budget');
                    let document;
                    if(response.body?.getReader){
                        const reader=response.body.getReader(),decoder=new TextDecoder();
                        let body='',bytes=0;
                        try{
                            for(;;){
                                const part=await reader.read();signal.throwIfAborted?.();
                                if(part.done)break;
                                bytes+=part.value.byteLength;
                                if(bytes>MAX_BYTES){await reader.cancel();throw Error('Bridge response exceeds budget');}
                                body+=decoder.decode(part.value,{stream:true});
                            }
                            body+=decoder.decode();document=JSON.parse(body);
                        }finally{reader.releaseLock?.();}
                    }else if(typeof response.text==='function'){
                        const body=await response.text();
                        if(body.length>MAX_BYTES)throw Error('Bridge response exceeds budget');
                        document=JSON.parse(body);
                    }else{
                        document=await response.json();
                        if(JSON.stringify(document).length>MAX_BYTES)throw Error('Bridge response exceeds budget');
                    }
                    signal.throwIfAborted?.();
                    const data=parseBridgeData(document);
                    cache={center:{...center},time:now(),data};retryAt=-Infinity;remoteFailures=0;remoteError=null;return data;
                }catch(err){failure=err;if(signal.aborted)throw err;}
                finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);}
            }
            const err=failure||Error('Bridge data unavailable');remoteFailure(err);
            if(cache&&distance(center,cache.center)<250&&now()-cache.time<1800000)return cache.data;
            throw err;
        }
        function exclusions(){
            const selected=getDeckTileset?.(),excluded=[],collection=scene.primitives;
            if(selected){
                for(let i=0;i<(collection?.length||0);i++){
                    const p=typeof collection.get==='function'?collection.get(i):collection[i];
                    if(p&&p!==selected)excluded.push(p);
                }
            }
            for(const batch of allBatches())if(!excluded.includes(batch.wrapper))excluded.push(batch.wrapper);
            for(const batch of allBatches())if(batch.primitive!==batch.wrapper&&!excluded.includes(batch.primitive))excluded.push(batch.primitive);
            return excluded;
        }
        function draw(next,reason='refresh'){
            supportEpoch=deckEpoch;
            if(metrics){const ids=new Map(next.map(p=>[p.id,p]));
                for(const old of supports){const p=ids.get(old.id);
                    if(!p){metrics.supportRemovedDuringDraw++;
                        const why=reason==='refresh-admission'||reason==='refresh'?
                            (lastCenter&&!retainInArea(old,lastCenter)?'outside-area':
                             next.some(q=>distance(q,old)<(q.sourceId===old.sourceId&&!sessionReuse?8:2))?'near-replacement':
                             next.length>=BUDGETS[profile]?'render-budget':'refresh-omitted'):reason;
                        metrics.lastRemovalReason=why;auditEvent(old.id,why);continue;}
                    if(old.longitude!==p.longitude||old.latitude!==p.latitude){metrics.supportPositionChanged++;auditEvent(p.id,'position');}
                    if(Math.abs(old.top-p.top)>.01||Math.abs(old.bottom-p.bottom)>.01){metrics.supportHeightChanged++;auditEvent(p.id,'height');}
                    if(old.radius!==p.radius){metrics.supportRadiusChanged++;auditEvent(p.id,'radius');}
                }
                const oldIds=new Set(supports.map(p=>p.id));metrics.supportAdded+=next.filter(p=>!oldIds.has(p.id)).length;
            }
            if(!next.length){clear(sessionReuse,reason);return;}
            if(hidden()){
                removeSupportPrimitive();
                supports=next;credits(false);scene.requestRender?.();return;
            }
            if(!C.CylinderGeometry||!C.GeometryInstance||!C.Primitive||!C.Transforms?.eastNorthUpToFixedFrame||
                !C.PerInstanceColorAppearance||!C.ColorGeometryInstanceAttribute)return;
            supports=next;reconcile(next);credits(true);
        }
        async function deckSamples(candidates,ground,excluded,signal,onProgress=()=>{}){
            const groups=candidates.map(()=>[]),reused=new Map(),suspectIndices=new Set(),selected=getDeckTileset?.(),coherentProbes=new Map();
            const flight=reuseFlightDeck&&isNavigationActive()&&!!selected;
            // Sync the identity before consulting the long-lived visual cache.
            if(selected!==deckTileset){deckTileset=selected;invalidateDeckCache(false);}
            const generation=deckEpoch;
            const publish=(i)=>{
                if(reuseFlightDeck&&!signal.aborted&&generation===deckEpoch&&getDeckTileset?.()===selected)onProgress(i,groups[i]);
            };
            for(let i=0;i<candidates.length;i++){
                signal.throwIfAborted?.();
                if(generation!==deckEpoch)throw Error('Bridge deck changed during sampling');
                const p=candidates[i];
                // Discovery has already classified and sampled these heights
                // against the selected native tileset. Re-picking every pier's
                // three neighbours would repeat up to 384 GPU passes in quality.
                if(p.profileMethod==='loaded-native-road'&&finite(p.deckMetersWgs84)){publish(i);continue;}
                if(p.reviewedStation){
                    // Only exact UUID hits in the corrected native tileset. Do not
                    // use sampleHeightMostDetailed or interpolated source heights.
                    if(!isNavigationActive()&&selected?.fpvVerticalExperiment?.provider==='swissStructures'&&selected.fpvVerticalExperiment.scope==='swiss-grid-experiment'&&finite(ground[i])){
                        for(const q of p.probes){
                            await yieldBatch(signal);signal.throwIfAborted?.();
                            if(generation!==deckEpoch||getDeckTileset?.()!==selected)throw Error('Bridge deck changed during sampling');
                            const hit=globalThis.FPVVerticalReference?.probeStreamedSurface(C,scene,selected,{...q,featureProperty:'UUID',featureId:p.expectedUuid});
                            groups[i].push(hit?.status==='observed'?hit.renderedEllipsoidHeightM:null);
                        }
                    }
                    if(plausibleDeck(p,groups[i],ground[i]))publish(i);
                    continue;
                }
                if(!finite(ground[i])||ground[i]< -500||ground[i]>9000){if(metrics)metrics.deckInvalidGround++;continue;}
                const key=deckKey(p,ground[i]),stableKey=flightDeckKey(p),hit=deckCache.get(key);
                const confirmed=confirmedDecks.get(stableKey);
                if((flight||(discoveryV2&&sessionReuse&&selected))&&confirmed&&now()-confirmed.at<CONFIRMED_TTL&&Math.abs(confirmed.base-ground[i])<=.25&&plausibleDeck(p,confirmed.heights,ground[i])){
                    groups[i]=confirmed.heights.slice();storeConfirmed(stableKey,confirmed);
                    if(metrics){metrics.deckHits++;metrics.deckPersistentHits++;metrics.deckStableHits++;}publish(i);continue;
                }
                if(flight&&confirmed&&metrics){if(Math.abs(confirmed.base-ground[i])>.25)metrics.deckBaseChanged++;else metrics.deckExpired++;}
                const previousObservation=observations.get(stableKey);
                const shortReusable=flight&&hit?.confirmed&&now()-hit.at<FLIGHT_DECK_TTL&&plausibleDeck(p,hit.heights,ground[i]);
                const promotionEligible=sessionReuse&&shortReusable&&!confirmed&&previousObservation&&
                    previousObservation.revision!==revision&&now()-previousObservation.at>=DECK_PROMOTION_INTERVAL&&
                    now()-previousObservation.at<FLIGHT_DECK_TTL&&Math.abs(previousObservation.base-ground[i])<=.25;
                const verifyAgain=promotionEligible&&now()>=nextDeckPromotionAt;
                if(verifyAgain){nextDeckPromotionAt=now()+DECK_PROMOTION_INTERVAL;if(metrics)metrics.deckIndependentRechecks++;}
                else if(promotionEligible&&metrics)metrics.deckPromotionDeferred++;
                if(!verifyAgain&&shortReusable){
                    groups[i]=hit.heights.slice();deckCache.delete(key);deckCache.set(key,hit);
                    if(metrics){metrics.deckHits++;metrics.deckPersistentHits++;}publish(i);continue;
                }
                const signature=deckSignature(p,ground[i]);
                if(!verifyAgain&&signature&&hit?.signature===signature&&now()-hit.at<DECK_TTL){
                    groups[i]=hit.heights.slice();deckCache.delete(key);deckCache.set(key,hit);
                    if(metrics)metrics.deckHits++;reused.set(i,signature);continue;
                }
                deckCache.delete(key);if(metrics){metrics.deckMisses++;if(!signature)metrics.deckUnidentified++;}
                let stable=!!signature;
                for(const q of p.probes){
                    if(!scene.sampleHeight){groups[i].push(null);continue;}
                    await yieldBatch(signal);signal.throwIfAborted?.();
                    if(disposed||!enabled||!ready())return groups;
                    if(generation!==deckEpoch||(getDeckTileset&&getDeckTileset()!==selected))throw Error('Bridge deck changed during sampling');
                    if(stable&&deckSignature(p,ground[i])!==signature)stable=false;
                    const raySignature=stable&&!verifyAgain?deckSignature({probes:[q]},ground[i]):null;
                    const probeKey=raySignature?JSON.stringify([raySignature,q.longitude,q.latitude]):null;
                    const reusedHeight=probeKey===null?null:coherentProbes.get(probeKey);
                    if(finite(reusedHeight)){
                        groups[i].push(reusedHeight);if(metrics)metrics.deckCoherentProbeReuses++;continue;
                    }
                    const d=metrics;if(pickBudget){const waited=await pickBudget.wait(signal);if(d)d.deckAdaptiveWaitMs+=waited;}
                    signal.throwIfAborted?.();if(generation!==deckEpoch||(getDeckTileset&&getDeckTileset()!==selected))throw Error('Bridge deck changed during sampling');
                    if(disposed||!enabled||!ready())return groups;
                    if(stable&&deckSignature(p,ground[i])!==signature)stable=false;
                    const started=now();if(d)d.deckPicks++;
                    try{groups[i].push(scene.sampleHeight(C.Cartographic.fromDegrees(q.longitude,q.latitude),getDeckTileset?exclusions():excluded,.7));}
                    catch(_){groups[i].push(null);}
                    const cost=Math.max(0,now()-started);if(d)d.deckPickMs+=cost;pickBudget?.record(cost);
                    const sampledHeight=groups[i].at(-1);
                    if(probeKey!==null&&stable&&finite(sampledHeight)&&deckSignature(p,ground[i])===signature&&deckSignature({probes:[q]},ground[i])===raySignature){
                        coherentProbes.set(probeKey,sampledHeight);
                        if(coherentProbes.size>512)coherentProbes.delete(coherentProbes.keys().next().value);
                    }
                    // At most one synchronous pick per frame (already the
                    // existing limit). Expensive picks get an extra frame of
                    // recovery rather than saturating every animation frame.
                    if(!pickBudget&&cost>=8&&isNavigationActive()){
                        if(d)d.deckCooldownFrames++;
                        await yieldBatch(signal);signal.throwIfAborted?.();
                    }
                }
                let coherent=plausibleDeck(p,groups[i],ground[i]);
                if(verifyAgain&&!coherent&&groups[i].every(h=>!finite(h)||Math.abs(h-ground[i])<2.5)){
                    // Missing resident geometry is not a contradictory measurement.
                    // Do not renew the old TTL or count this as independent evidence.
                    groups[i]=hit.heights.slice();deckCache.set(key,hit);
                    if(metrics)metrics.deckPromotionMisses++;publish(i);continue;
                }
                // On revalidation, a sudden upward jump must be corroborated
                // by a separate pass. A coherent but wrong upper surface is
                // not enough to replace previously known deck geometry.
                const earlier=observations.get(stableKey);
                if(flight&&coherent&&confirmed&&groups[i][1]>confirmed.heights[1]+.75&&
                    !(earlier&&earlier.revision!==revision&&now()-earlier.at<FLIGHT_DECK_TTL&&Math.abs(earlier.base-ground[i])<=.25&&
                        earlier.heights.every((h,k)=>Math.abs(h-groups[i][k])<=.25))){
                    storeObservation(stableKey,{heights:groups[i].slice(),base:ground[i],at:now(),revision});
                    groups[i]=[];coherent=false;suspectIndices.add(i);if(metrics)metrics.deckHeightRejected++;continue;
                }
                if(!coherent&&groups[i].length===3&&groups[i].every(finite)&&metrics)metrics.deckHeightRejected++;
                if(!coherent&&metrics)metrics.deckIncoherent++;
                if(generation===deckEpoch&&coherent){
                    const verified=stable&&deckSignature(p,ground[i])===signature;
                    const previous=observations.get(stableKey);
                    // If Cesium does not expose stable selected bounds (common
                    // on mobile), require two independent coherent resident
                    // observations agreeing within 25 cm before reuse.
                    const repeated=flight&&previous&&previous.revision!==revision&&now()-previous.at<FLIGHT_DECK_TTL&&Math.abs(previous.base-ground[i])<=.25&&
                        previous.heights.every((height,j)=>Math.abs(height-groups[i][j])<=.25);
                    if(verified||repeated){
                        deckCache.set(key,{signature:verified?signature:null,confirmed:true,heights:groups[i].slice(),at:now()});
                        while(deckCache.size>DECK_LIMIT)deckCache.delete(deckCache.keys().next().value);
                        // Only independent agreement qualifies for longer
                        // source-scoped reuse; a single selected LOD is not proof.
                        if(repeated)storeConfirmed(stableKey,{heights:groups[i].slice(),base:ground[i],at:now(),revision});
                    }
                    if(flight)storeObservation(stableKey,{heights:groups[i].slice(),base:ground[i],at:now(),revision});
                }else if(!flight)observations.delete(stableKey);
                // A resident miss must not discard a previous successful
                // detailed observation. That would prevent confirmation on
                // devices whose resident LOD is consistently too coarse.
                if(coherent||finite(p.deckMetersWgs84)||finite(p.heightMeters))publish(i);
            }
            const missing=[];
            for(let i=0;i<candidates.length;i++){
                const p=candidates[i],base=ground[i];
                if(!p.reviewedStation&&!suspectIndices.has(i)&&finite(base)&&base>=-500&&base<=9000&&!finite(p.deckMetersWgs84)&&
                    !finite(p.heightMeters)&&!plausibleDeck(p,groups[i],base)){
                    // A resident pick can return the terrain instead of the
                    // unloaded bridge. Finite values alone do not validate a deck.
                    if(metrics&&groups[i].length===3&&groups[i].every(h=>finite(h)&&Math.abs(h-base)<2.5))metrics.deckGroundOnly++;
                    missing.push(i);
                }
            }
            if(missing.length&&scene.sampleHeightMostDetailed&&(!getDeckTileset||getDeckTileset())){
                // Cesium's most-detailed sampler also performs picking. Keep
                // each request to one pier instead of a scene-wide GPU burst.
                const deadline=Date.now()+8000;
                // Retain the wall-clock deadline and single-flight guard, but
                // don't impose a two-pier limit which can starve entire bridges.
                if(flight)missing.sort((a,b)=>(detailedAttempts.get(deckKey(candidates[a],ground[a]))??-Infinity)-
                    (detailedAttempts.get(deckKey(candidates[b],ground[b]))??-Infinity)||0);
                const detailed=missing;
                for(const [index,i] of detailed.entries()){
                    await yieldBatch(signal);signal.throwIfAborted?.();
                    if(disposed||!enabled||!ready()||Date.now()>=deadline){if(metrics)metrics.detailedDeferred+=detailed.length-index;break;}
                    // Promise.race cannot cancel Cesium's underlying picker.
                    // Do not start another request while it is still working.
                    if(detailedActive){if(metrics)metrics.detailedDeferred+=detailed.length-index;break;}
                    if(generation!==deckEpoch||(getDeckTileset&&getDeckTileset()!==selected))throw Error('Bridge deck changed during sampling');
                    let timer,abort;
                    const started=now(),d=metrics;if(d)d.detailedRequests++;
                    const key=deckKey(candidates[i],ground[i]);detailedAttempts.delete(key);detailedAttempts.set(key,started);
                    while(detailedAttempts.size>DECK_LIMIT)detailedAttempts.delete(detailedAttempts.keys().next().value);
                    try{
                        const positions=candidates[i].probes.map(q=>C.Cartographic.fromDegrees(q.longitude,q.latitude));
                        const underlying=scene.sampleHeightMostDetailed(positions,getDeckTileset?exclusions():excluded,.7);
                        detailedActive++;
                        const tracked=Promise.resolve(underlying).finally(()=>{detailedActive--;});
                        const sampled=await Promise.race([
                            tracked,
                            new Promise((_,reject)=>{
                                timer=setTimeout(()=>reject(Error('Bridge deck sampling timed out')),Math.max(1,deadline-Date.now()));
                                abort=()=>reject(Error('Bridge deck sampling cancelled'));
                                signal.addEventListener('abort',abort,{once:true});
                            })
                        ]);
                        signal.throwIfAborted?.();
                        if(generation!==deckEpoch||(getDeckTileset&&getDeckTileset()!==selected))throw Error('Bridge deck changed during sampling');
                        const heights=Array.from({length:3},(_,k)=>sampled?.[k]?.height);
                        // Do not merge heights from two different sampling passes.
                        if(plausibleDeck(candidates[i],heights,ground[i])){
                            const p=candidates[i],stableKey=flightDeckKey(p),previous=confirmedDecks.get(stableKey),earlier=observations.get(stableKey);
                            if(flight&&previous&&heights[1]>previous.heights[1]+.75&&
                                !(earlier&&earlier.revision!==revision&&now()-earlier.at<FLIGHT_DECK_TTL&&Math.abs(earlier.base-ground[i])<=.25&&earlier.heights.every((h,k)=>Math.abs(h-heights[k])<=.25))){
                                storeObservation(stableKey,{heights:heights.slice(),base:ground[i],at:now(),revision});if(d)d.deckHeightRejected++;continue;
                            }
                            if(flight){
                                if(earlier&&earlier.revision!==revision&&now()-earlier.at<FLIGHT_DECK_TTL&&
                                    Math.abs(earlier.base-ground[i])<=.25&&earlier.heights.every((h,k)=>Math.abs(h-heights[k])<=.25)){
                                    storeConfirmed(stableKey,{heights:heights.slice(),base:ground[i],at:now(),revision});
                                    if(d)d.deckDetailedConfirmed++;
                                }
                                storeObservation(stableKey,{heights:heights.slice(),base:ground[i],at:now(),revision});
                            }
                            groups[i]=heights;if(d)d.detailedResolved++;publish(i);
                        }
                    }catch(_){/* explicit source profiles still remain usable */}
                    finally{if(d)d.detailedWallMs+=Math.max(0,now()-started);clearTimeout(timer);if(abort)signal.removeEventListener('abort',abort);}
                }
            }
            if(generation!==deckEpoch||(getDeckTileset&&getDeckTileset()!==selected))throw Error('Bridge deck changed during sampling');
            // Other candidates can take several frames to resolve. Never
            // publish a cache hit whose selected geometry changed meanwhile.
            for(const [i,signature] of reused){
                if(deckSignature(candidates[i],ground[i])!==signature){groups[i]=[];if(metrics)metrics.deckStaleHits++;}
            }
            return groups;
        }
        function refineMappedPositions(center,signal){
            if(offlineArea?.available||sourceQuery||cachedOnly||!isOnline()||now()<retryAt||
                (cache&&distance(center,cache.center)<250&&now()-cache.time<300000))return;
            sourceQuery=fetchRoutes(center,signal).then(()=>{
                if(!disposed&&enabled&&!signal.aborted){lastRefreshAt=-Infinity;void refresh(lastCenter||center);}
            }).catch(()=>{}).finally(()=>{sourceQuery=null;});
        }
        let quiescent=false;
        function setQuiescent(value){quiescent=value;if(value){++revision;controller?.abort();pending=null;pendingCenter=null;}else{lastRefreshAt=-Infinity;}}
        function refresh(center=focus()){
            if(disposed||!enabled||quiescent)return Promise.resolve(status());
            if(!ready()){groundCache.clear();invalidateDeckCache();++revision;controller?.abort();pending=null;pendingCenter=null;clear(false,'terrain-not-ready');return Promise.resolve(status());}
            if(!valid(center))return Promise.resolve(status());
            syncGroundIdentity();if(frozen)return Promise.resolve(status());
            // Detect source replacement before waiting for discovery/terrain.
            const currentTileset=getDeckTileset?.();
            if(currentTileset!==deckTileset){deckTileset=currentTileset;invalidateDeckCache(false);
                ++revision;controller?.abort();pending=null;pendingCenter=null;
                if(supports.length)clear(false,'tileset-replacement');}
            const flight=isNavigationActive()&&reuseFlightDeck;
            const elapsed=now()-lastRefreshAt,moved=lastCenter?distance(center,lastCenter):Infinity;
            // Tile load-progress events can fire several times per second.
            // Throttle them even when discovery has not found a bridge yet.
            // A slow GPU probe batch must be allowed to make progress while
            // the aircraft moves through the same discovery area. Abort only
            // when the old search area is genuinely behind the aircraft.
            if(pending&&pendingCenter&&distance(center,pendingCenter)<(flight?700:120))return pending;
            const previewDue=partialRetryAt!==null&&now()>=partialRetryAt;
            if(lastCenter&&moved<(flight?350:80)&&
                ((partialRetryAt!==null&&!previewDue)||(!previewDue&&elapsed<(flight&&supports.length?8000:1500)&&(flight||supports.length)))){
                if(metrics)metrics.refreshDeferred++;return Promise.resolve(status());
            }
            partialRetryAt=null;
            if(metrics)metrics.refreshes++;
            const previousCenter=lastCenter;
            // Aim the candidate ordering a short distance along recent
            // movement, not the tilted FPV camera's viewing direction.
            const movedMeters=previousCenter?distance(previousCenter,center):0;
            const lead=flight&&movedMeters>1?Math.min(1,120/movedMeters):0;
            const ahead=lead?{longitude:center.longitude+(center.longitude-previousCenter.longitude)*lead,
                latitude:center.latitude+(center.latitude-previousCenter.latitude)*lead}:center;
            const routeAhead=(lookahead()||[]).filter(p=>valid(p)&&distance(p,center)<=RADIUS).slice(0,3);
            const priority=p=>p.id===benchmarkFocusKey?-1:Math.min(distance(p,center),distance(p,ahead)+40,...routeAhead.map(q=>distance(p,q)+40));
            const token=++revision;controller?.abort();controller=new AbortController();
            const signal=controller.signal;pendingCenter={...center};lastRefreshAt=now();lastCenter={...center};
            let samplingEpoch=null;
            const operation=(async()=>{
                try{
                    const local={bridges:[],piers:[]};
                    for(const data of sourceSets.values()){
                        local.bridges.push(...data.bridges);local.piers.push(...data.piers);
                    }
                    let indexed=null;
                    if(offlineIndex){
                        try{indexed=await offlineIndex.query(center);signal.throwIfAborted?.();}
                        catch(err){if(signal.aborted)throw err;}
                    }
                    if(token!==revision||disposed||!enabled)return status();
                    if(indexed){const data=parseBridgeData(indexed);local.bridges.push(...data.bridges);local.piers.push(...data.piers);
                        offlineArea={available:true,bridges:data.bridges.length,piers:data.piers.length,incomplete:indexed.incomplete===true};}
                    else offlineArea={available:false,bridges:0,piers:0};
                    // Restore source-validated station transforms before waiting for new
                    // road or GPU queries. Honor known structural exclusions.
                    if(discoveryV2&&sessionReuse&&supportEpoch===deckEpoch&&getDeckTileset?.()===deckTileset){
                        const mappedOnly=[...local.bridges,...(cache&&distance(center,cache.center)<250?cache.data.bridges:[])].filter(mappedOnlyBridge);
                        const reused=retainedPool().filter(p=>{const record=validatedSupports.get(p.id);return usableRecord(record)&&retainInArea(p,center)&&
                            !(!p.mapped&&!record.candidate.reviewedStation&&onMappedOnlySpan(p,record.candidate.probes[0],record.candidate.probes[2],mappedOnly));});
                        const existing=new Set(supports.map(p=>p.id)),admitted=reused.sort((a,b)=>priority(a)-priority(b)).slice(0,BUDGETS[profile]);
                        if(admitted.some(p=>!existing.has(p.id))){if(metrics)metrics.sessionReadmitted+=admitted.filter(p=>!existing.has(p.id)).length;
                            draw(admitted,'session-revisit');}
                    }
                    let native={bridges:[],piers:[]},remote={bridges:[],piers:[]};
                    if(structuresEnabled&&discoverBridges&&(!getDeckTileset||getDeckTileset())){
                        try{
                            const hintBridges=discoveryV2?[...local.bridges,...(cache&&distance(center,cache.center)<250?cache.data.bridges:[])].filter(b=>!mappedOnlyBridge(b)):[];
                            const hints=[...sectionHints(center,priority),...hintBridges.flatMap(b=>b.coordinates.filter((_,i)=>i===0||i===Math.floor(b.coordinates.length/2)||i===b.coordinates.length-1))]
                                .filter(p=>distance(p,center)<=RADIUS+100).sort((a,b)=>priority(a)-priority(b)).slice(0,24);
                            native=await discoverBridges(center,signal,{ahead,hints})||native;
                        }
                        catch(err){if(signal.aborted)throw err;}
                    }
                    signal.throwIfAborted?.();
                    if(token!==revision||disposed||!enabled)return status();
                    const invalidatedSections=new Set(native.invalidatedSections||[]);
                    for(const id of invalidatedSections)validatedSupports.delete(id);
                    if(invalidatedSections.size)draw(supports.filter(p=>!invalidatedSections.has(p.id)),'source-contradiction');
                    const available=stations([...native.bridges,...local.bridges],center,BUDGETS[profile],
                        [...native.piers,...local.piers]);
                    // Local OSINT profiles work offline and are never held up
                    // by an optional public-service request or its backoff.
                    // A source entry elsewhere in Switzerland must not prevent
                    // discovery of bridges in the current camera area.
                    if(!indexed&&!available.length&&structuresEnabled&&
                        (!getDeckTileset||getDeckTileset())&&now()>=retryAt){
                        try{remote=await fetchRoutes(center,signal);}catch(err){if(signal.aborted)throw err;error=String(err?.message??err).slice(0,160);}
                    }else if(!indexed&&cache&&distance(center,cache.center)<250&&now()-cache.time<1800000)remote=cache.data;
                    if(token!==revision||disposed||!enabled)return status();
                    const candidates=stations([...native.bridges,...local.bridges,...remote.bridges],center,BUDGETS[profile],
                        [...native.piers,...local.piers,...remote.piers]);
                    // Keep the existing admission budget but resolve nearby
                    // supports first; retain the previous primitive until done.
                    candidates.sort((a,b)=>priority(a)-priority(b));
                    admission={candidates:candidates.length,rejected:{},reviewed:candidates.filter(p=>p.reviewedStation).map(p=>({id:p.id,chainageM:p.chainageM,status:'pending'}))};
                    const mappedOnly=[...local.bridges,...remote.bridges].filter(mappedOnlyBridge);
                    if(!candidates.length){
                        // An empty native scan is not evidence that a previously
                        // validated deck vanished. Do not retain across a source
                        // change, an explicit mapped-only exclusion or outside
                        // the local search area. Age never renews on a miss.
                        const selectedNow=getDeckTileset?.();
                        const retained=reuseFlightDeck&&supportEpoch===deckEpoch&&selectedNow===deckTileset?
                            retainedPool().filter(p=>{const record=validatedSupports.get(p.id);return usableRecord(record)&&retainInArea(p,center)&&
                                !(!p.mapped&&!record.candidate.reviewedStation&&onMappedOnlySpan(p,record.candidate.probes[0],record.candidate.probes[2],mappedOnly));}):[];
                        if(retained.length){if(metrics)metrics.retainedSupports+=retained.length;draw(retained.sort((a,b)=>priority(a)-priority(b)).slice(0,BUDGETS[profile]),'refresh-admission');}
                        else draw([],'outside-search-area');
                        if(metrics)metrics.refreshCompleted++;return status();
                    }
                    const ground=await sampleGround(candidates,signal);
                    signal.throwIfAborted?.();
                    if(token!==revision||disposed||!enabled)return status();
                    if(!ready()){clear(false,'terrain-not-ready');return status();}
                    const excluded=exclusions();
                    // A missing production tileset cannot justify sampling
                    // arbitrary building roofs for an OSINT source profile.
                    const canProbe=!getDeckTileset||!!getDeckTileset();
                    const selected=getDeckTileset?.();
                    if(selected!==deckTileset){deckTileset=selected;invalidateDeckCache(false);}
                    const progressEpoch=deckEpoch;samplingEpoch=progressEpoch;
                    const rejectionByCandidate=new Map();
                    const makeSupport=(i,heights)=>{
                        const p=candidates[i],base=ground?.[i];
                        const reject=reason=>{const previous=rejectionByCandidate.get(p.id);if(previous!==reason){if(previous)admission.rejected[previous]--;admission.rejected[reason]=(admission.rejected[reason]??0)+1;rejectionByCandidate.set(p.id,reason);}const row=admission.reviewed.find(r=>r.id===p.id);if(row)row.status=reason;return null;};
                        if(!finite(base)||base< -500||base>9000)return reject('invalid-ground');
                        const coherent=plausibleDeck(p,heights,base);
                        if(p.reviewedStation&&!coherent)return reject('uuid-deck-unconfirmed');
                        let deck=coherent&&heights[1]-base>=2.5?heights[1]:null;
                        let heightMethod='loaded-deck';
                        if(!finite(deck)&&finite(p.deckMetersWgs84)){
                            deck=p.deckMetersWgs84;heightMethod=p.profileMethod==='loaded-native-road'?
                                'loaded-native-deck':'source-profile-estimate';
                        }
                        if(!finite(deck)&&finite(p.heightMeters)){
                            deck=base+p.heightMeters;heightMethod='mapped-height-estimate';
                        }
                        const gap=deck-base;
                        if(!finite(deck)||gap<2.5||gap>150)return reject(!finite(deck)?'deck-unavailable':'clearance-outside-budget');
                        const previousRejection=rejectionByCandidate.get(p.id);if(previousRejection){admission.rejected[previousRejection]--;rejectionByCandidate.delete(p.id);}
                        const reviewedRow=admission.reviewed.find(r=>r.id===p.id);if(reviewedRow)reviewedRow.status='accepted';
                        let support={id:p.id,sourceId:p.sourceId,source:p.source||'OpenStreetMap',
                            sourceSetId:p.sourceSetId,sourceFeatureId:p.sourceFeatureId,
                            positionSourceSetId:p.positionSourceSetId,positionFeatureId:p.positionFeatureId,
                            positionSource:p.positionSource||p.source||'OpenStreetMap',axisSourceId:p.axisSourceId,bridgeType:p.bridgeType,mapped:!!p.mapped,heightMethod:p.reviewedStation?'uuid-matched-deck':heightMethod,reviewedStation:p.reviewedStation===true,
                            longitude:p.longitude,latitude:p.latitude,bottom:base-.3,top:deck-.1,
                            radius:p.radius||(gap>45?1:.7),quality:'simulation-only'};
                        // Record only newly validated source-backed geometry.
                        if(reuseFlightDeck){const cached=confirmedDecks.get(flightDeckKey(p))??deckCache.get(deckKey(p,base));
                            const at=cached&&coherentDeck(heights,base)&&cached.heights.every((h,k)=>h===heights[k])?cached.at:now();
                            const previous=validatedSupports.get(p.id),old=previous?.support;
                            // Native heights are sampled from different resident
                            // LODs. A cache replay isn't a new observation. Keep
                            // the actual world transform until a change is
                            // independently corroborated at the same station.
                            let record={candidate:p,base,at,support},acceptedNativeObservation=true;
                            if(p.profileMethod==='loaded-native-road'&&finite(p.observedAt)){
                                record.at=p.observedAt;
                                if(old&&previous.candidate.sourceId===p.sourceId&&old.longitude===p.longitude&&old.latitude===p.latitude){
                                    const delta=Math.max(Math.abs(old.top-support.top),Math.abs(old.bottom-support.bottom));
                                    if(delta<=.25){support=old;record={...record,support,at:Math.max(previous.at,p.observedAt)};}
                                    else {
                                        const proposal=previous.proposal;
                                        const confirmed=proposal&&p.observedAt>proposal.observedAt&&
                                            Math.abs(proposal.support.top-support.top)<=.25&&Math.abs(proposal.support.bottom-support.bottom)<=.25;
                                        if(!confirmed){
                                            record={...previous,proposal:p.observedAt>(proposal?.observedAt??previous.at)?{support,observedAt:p.observedAt}:proposal};
                                            support=old;acceptedNativeObservation=false;if(metrics)metrics.supportHeightHeld++;
                                        }
                                    }
                                }
                            }
                            if(sessionReuse&&acceptedNativeObservation&&p.nativeIdentified===true&&p.profileMethod==='loaded-native-road')commitNative(p);
                            validatedSupports.delete(p.id);validatedSupports.set(p.id,record);
                            while(validatedSupports.size>DECK_LIMIT)validatedSupports.delete(validatedSupports.keys().next().value);}
                        return support;
                    };
                    // Do not wait for every station (potentially hundreds of
                    // GPU passes) to finish before publishing the first pier.
                    // Keep previously validated candidates until this batch is
                    // complete, but never carry them across source/terrain changes.
                    const partial=new Map(),candidateKeys=new Map(candidates.map(p=>[p.id,p]));
                    // The candidate list is a bounded observation, not an authoritative
                    // inventory. A partially rediscovered source must not delete
                    // its unobserved piers. Only a validated replacement can do so.
                    const samePosition=(a,b)=>a.id===b.id&&a.sourceId===b.sourceId&&
                        a.longitude===b.longitude&&a.latitude===b.latitude;
                    const mergeRetained=(fresh,retained)=>{
                        const ids=new Set(fresh.map(p=>p.id));
                        return [...fresh,...retained.filter(old=>!ids.has(old.id)&&!fresh.some(p=>
                            distance(p,old)<(p.sourceId===old.sourceId&&!sessionReuse?8:2)&&(!old.mapped||p.mapped)&&
                            Math.abs(p.top-old.top)<=2.8)&&!(!old.mapped&&old.source==='OpenStreetMap'&&old.axisSourceId&&fresh.some(p=>p.axisSourceId===old.axisSourceId&&p.source!==old.source)&&native.bridges.some(b=>b.nativeIdentified&&
                            b.nativeStationKey?.includes(`osm-way/${old.axisSourceId}:`)&&onMappedOnlySpan(old,validatedSupports.get(old.id)?.candidate?.probes?.[0]??old,validatedSupports.get(old.id)?.candidate?.probes?.[2]??old,[b]))))];
                    };
                    // A bounded scan can miss one of several nearby bridges.
                    // Retain nearby validated piers even if another portion of
                    // their source was rediscovered. Mapped-only spans remain authoritative.
                    const unobserved=supportEpoch===progressEpoch?retainedPool().filter(p=>{
                        const record=validatedSupports.get(p.id);
                        return usableRecord(record)&&retainInArea(p,center)&&
                            !samePosition(candidateKeys.get(p.id)||{},p)&&
                            !(!p.mapped&&!record.candidate.reviewedStation&&onMappedOnlySpan(p,record.candidate.probes[0],record.candidate.probes[2],mappedOnly));
                    }):[];
                    const previous=supportEpoch===progressEpoch?retainedPool().filter(p=>{
                        const candidate=candidateKeys.get(p.id);
                        const record=validatedSupports.get(p.id);
                        return candidate&&usableRecord(record)&&
                            candidate.longitude===p.longitude&&candidate.latitude===p.latitude&&
                            candidate.sourceId===p.sourceId&&retainInArea(p,center);
                    }):[];
                    let lastPublish=-Infinity,dirty=false;
                    const canPublish=()=>reuseFlightDeck&&token===revision&&!signal.aborted&&!disposed&&enabled&&!frozen&&ready()&&
                        progressEpoch===deckEpoch&&getDeckTileset?.()===selected;
                    const flushProgress=(force=false)=>{
                        if(!canPublish()||!dirty||(!force&&now()-lastPublish<(discoveryV2&&supports.length?1000:250)))return;
                        const merged=mergeRetained([...partial.values()],[...unobserved,...previous]);
                        draw(merged.sort((a,b)=>priority(a)-priority(b)).slice(0,BUDGETS[profile]));
                        lastPublish=now();dirty=false;if(metrics)metrics.progressPublishes++;
                    };
                    const publish=(i,heights)=>{
                        if(!canPublish())return;
                        const support=makeSupport(i,heights);if(!support)return;
                        partial.set(support.id,support);dirty=true;if(candidates[i].profileMethod!=='loaded-native-road')flushProgress();
                    };
                    // Source-identified native heights need no additional GPU picks.
                    if(reuseFlightDeck){
                        for(let i=0;i<candidates.length;i++){
                            if(candidates[i].profileMethod==='loaded-native-road'&&finite(candidates[i].deckMetersWgs84))publish(i,[]);
                        }
                        flushProgress(true);
                    }
                    const sampled=canProbe?await deckSamples(candidates,ground,excluded,signal,publish):candidates.map(()=>[]);
                    if(token!==revision||signal.aborted||disposed||!enabled)return status();
                    if(!ready()){clear(false,'terrain-not-ready');return status();}
                    if(progressEpoch!==deckEpoch||getDeckTileset?.()!==selected)return status();
                    const next=candidates.map((candidate,i)=>{
                        const heights=sampled[i],support=makeSupport(i,heights);if(support)return support;
                        const old=previous.find(p=>p.id===candidate.id),record=validatedSupports.get(candidate.id);
                        // Reuse a previously validated visual pier only when
                        // the same candidate is temporarily unobservable.
                        // Finite contradictory data still removes it immediately.
                        if(!old||!usableRecord(record))return null;
                        if(finite(ground[i])&&Math.abs(ground[i]-record.base)>.25){validatedSupports.delete(candidate.id);return null;}
                        if(!finite(ground[i])){if(metrics)metrics.retainedSupports++;return old;}
                        // Ground-only hits with no identifiable loaded deck are
                        // also a visibility miss, not a new measured deck height.
                        const unloaded=heights.length>0&&heights.every(h=>!finite(h)||Math.abs(h-ground[i])<2.5);
                        if(!unloaded&&((heights.length===3&&heights.every(finite))||
                            heights.some(h=>finite(h)&&Math.abs(h-(old.top+.1))>2.8))){validatedSupports.delete(candidate.id);return null;}
                        if(metrics)metrics.retainedSupports++;return old;
                    }).filter(Boolean);
                    const combined=mergeRetained(next,unobserved).sort((a,b)=>priority(a)-priority(b)).slice(0,BUDGETS[profile]);
                    if(metrics){const retained=combined.filter(p=>unobserved.includes(p));metrics.retainedSupports+=retained.length;
                        metrics.supportRetainedSameSource+=retained.filter(p=>candidates.some(c=>c.sourceId===p.sourceId)).length;}
                    draw(combined,'refresh-admission');error=null;if(metrics)metrics.refreshCompleted++;
                    // A first local preview is not a complete scan. Permit a
                    // prompt follow-up once that geometry has been admitted.
                    if(native.partial&&combined.length)partialRetryAt=now()+2100;
                    if(native.bridges.length||local.bridges.length||local.piers.length)refineMappedPositions(center,signal);
                    return status();
                }catch(err){
                    if(token===revision&&!signal.aborted){
                        if(samplingEpoch!==null&&samplingEpoch!==deckEpoch){
                            if(metrics)metrics.refreshInvalidated++;lastRefreshAt=-Infinity;
                        }else{error=String(err?.message||err).slice(0,160);if(now()>=retryAt)retryAt=now()+30000;}
                        if(!ready())clear(false,'terrain-not-ready');
                    }
                    return status();
                }finally{if(token===revision){pending=null;pendingCenter=null;}}
            })();
            pending=operation;return operation;
        }
        const removeFrame=scene.preUpdate?.addEventListener?.(()=>{
            if(disposed||!enabled||quiescent)return;
            if(!ready()){groundCache.clear();invalidateDeckCache();if(supports.length||pending){++revision;controller?.abort();pending=null;clear(false,'terrain-not-ready');}return;}
            if(terrainIdentity()!==groundIdentity)syncGroundIdentity();
            if(getDeckTileset&&getDeckTileset()!==deckTileset&&groups.size&&!frozen){void refresh();return;}
            if(dirty&&!frozen)pumpGeometry();
            if(now()-lastFrameAt<2000)return;lastFrameAt=now();
            const center=focus();
            if(frozen)return;
            const flight=isNavigationActive()&&reuseFlightDeck,elapsed=now()-lastRefreshAt;
            if(center&&(!lastCenter||(partialRetryAt!==null&&now()>=partialRetryAt)||distance(center,lastCenter)>(flight?250:120)||
                (!supports.length&&elapsed>2000)||elapsed>(flight?30000:15000)))void refresh(center);
        });
        function updateEnabled(preserve=false){
            enabled=!benchmarkSuppressed&&(structuresEnabled||(allowStandaloneSources&&sourceSets.size>0));
            if(!enabled){++revision;controller?.abort();pending=null;pendingCenter=null;clear(preserve,'disabled');}
        }
        function setEnabled(value){
            if(typeof value!=='boolean')throw Error('Invalid bridge support preference');
            if(disposed||structuresEnabled===value)return {enabled:enabled&&!disposed,count:supports.length,pending:!!pending};
            const sameSource=discoveryV2&&!!deckTileset&&getDeckTileset?.()===deckTileset&&terrainIdentity()===groundIdentity;
            structuresEnabled=value;
            if(!sameSource){invalidateDeckCache();if(!value)deckTileset=null;}
            lastRefreshAt=-Infinity;updateEnabled(sameSource);return status();
        }
        function invalidateSource(){
            // Explicit release/destruction, unlike temporary camera visibility.
            ++revision;controller?.abort();pending=null;pendingCenter=null;invalidateDeckCache();deckTileset=null;clear(false,'source-release');
        }
        function setBenchmarkSuppressed(value){
            if(typeof value!=='boolean')throw Error('Invalid benchmark support preference');
            if(disposed||benchmarkSuppressed===value)return;
            benchmarkSuppressed=value;invalidateDeckCache();updateEnabled();
            lastRefreshAt=-Infinity;
            if(enabled)void refresh();
        }
        function setSourceFeatures(features,{sourceId='osint',visible=true,...options}={}){
            if(disposed)return status();
            const data=visible?parseSourceFeatures(features,{...options,sourceId}):{bridges:[],piers:[]};
            const signature=JSON.stringify(data),previous=sourceSets.get(sourceId);
            if(previous?JSON.stringify(previous)===signature:!data.bridges.length&&!data.piers.length)return status();
            if(discoveryV2&&previous&&data.bridges.length===previous.bridges.length&&data.piers.length===previous.piers.length){
                const equivalent=(a,b)=>{const byId=new Map(b.map(p=>[p.id,JSON.stringify(p)]));return byId.size===b.length&&new Set(a.map(p=>p.id)).size===a.length&&a.every(p=>byId.get(p.id)===JSON.stringify(p));};
                if(equivalent(data.bridges,previous.bridges)&&equivalent(data.piers,previous.piers))return status();
            }
            const unchanged=new Set(),nextFeatures=new Map([...data.bridges,...data.piers].map(p=>[p.id,JSON.stringify(p)]));
            for(const p of [...(previous?.bridges||[]),...(previous?.piers||[])])if(nextFeatures.get(p.id)===JSON.stringify(p))unchanged.add(p.id);
            if(data.bridges.length||data.piers.length)sourceSets.set(sourceId,data);
            else sourceSets.delete(sourceId);
            ++revision;controller?.abort();pending=null;pendingCenter=null;retryAt=-Infinity;remoteFailures=0;remoteError=null;lastRefreshAt=-Infinity;
            // This is a viewport-scoped auxiliary source, not a replacement
            // of the native Structures tileset. Preserve unrelated piers.
            const affected=p=>(p.sourceSetId===sourceId&&!unchanged.has(p.sourceFeatureId))||
                (p.positionSourceSetId===sourceId&&!unchanged.has(p.positionFeatureId));
            for(const [id,record] of validatedSupports)if(affected(record.candidate))validatedSupports.delete(id);
            const kept=supports.filter(p=>!affected(p));
            if(kept.length!==supports.length)draw(kept,'source-update');
            updateEnabled();
            if(enabled)void refresh();
            return status();
        }
        function performance(value='balanced'){
            if(!Object.hasOwn(BUDGETS,value))throw Error('Unknown bridge graphics profile');
            if(profile===value||disposed)return;profile=value;lastRefreshAt=-Infinity;
            if(supports.length>BUDGETS[profile])draw(supports.slice(0,BUDGETS[profile]),'profile-budget');
            if(enabled)void refresh();
        }
        function setOpacity(value){
            if(!finite(value)||value<.2||value>1)throw Error('Invalid bridge support opacity');
            if(opacity===value||disposed)return;opacity=value;if(supports.length)draw(supports);
        }
        function setBenchmarkMode(value=0){
            if(![0,1,2].includes(value))throw Error('Invalid benchmark support mode');
            if(benchmarkMode===value&&!frozen)return;
            frozen=false;freezeContaminated=false;benchmarkMode=value;++revision;controller?.abort();pending=null;pendingCenter=null;
            clear(false,'benchmark-mode');lastRefreshAt=-Infinity;if(enabled)void refresh();
        }
        function beginBenchmarkMeasurement(){
            if(benchmarkMode!==1)return;
            freezeContaminated=detailedActive>0||[...desired].some(([key,items])=>!same(groups.get(key)?.active,items));
            for(const g of groups.values())if(g.pending){removeBatch(g.pending);g.pending=null;}dirty=false;frozen=true;++revision;controller?.abort();pending=null;pendingCenter=null;
        }
        let lastPhysicalSupport=null;
        function collision(a,b,radius=.25){
            lastPhysicalSupport=null;
            if(disposed||!enabled||hidden()||!a||!b)return false;
            if(metrics)metrics.physicalQueries++;
            for(const g of groups.values()){
                const batch=g.active;if(!batch?.ready||batch.failed)continue;
                for(const p of batch.items){if(batch.hidden.has(p.id))continue;
                    if(supportIntersects(p,a,b,radius)){lastPhysicalSupport=p;if(metrics)metrics.physicalContacts++;return true;}
                }
            }
            return false;
        }
        const lastContactEvidence=()=>lastPhysicalSupport?{source:'generated-bridge-support',kind:'bridge',key:lastPhysicalSupport.id,signature:signature(lastPhysicalSupport),sourceId:lastPhysicalSupport.sourceId??null}:null;
        function physicalSupports(){if(disposed||!enabled||hidden())return [];return [...groups.values()].flatMap(g=>g.active?.ready&&!g.active.failed?g.active.items.filter(p=>!g.active.hidden.has(p.id)):[]);}
        function benchmarkTargets(origin){
            const out=[];
            for(const p of physicalSupports()){
                if(p.top-p.bottom<5||distance(p,origin)>420)continue;
                const height=(p.top+p.bottom)/2,center=C.Cartesian3.fromDegrees(p.longitude,p.latitude,height),frame=C.Transforms.eastNorthUpToFixedFrame(center),r=p.radius*Math.cos(Math.PI/12);
                for(const side of [0,3,6,9]){
                    const angle=(side+.5)*Math.PI/6,x=Math.cos(angle),y=Math.sin(angle),world=C.Matrix4.multiplyByPoint(frame,new C.Cartesian3(r*x,r*y,0),new C.Cartesian3()),normal=C.Matrix4.multiplyByPointAsVector(frame,new C.Cartesian3(x,y,0),new C.Cartesian3()),geo=C.Cartographic.fromCartesian(world);
                    if(!geo)continue;const target={kind:'bridge',key:p.id,triangle:null,side,signature:signature(p),world:{x:world.x,y:world.y,z:world.z},normal:{x:normal.x,y:normal.y,z:normal.z},latitude:C.Math.toDegrees(geo.latitude),longitude:C.Math.toDegrees(geo.longitude),height:geo.height,source:'generated-bridge-support',sourceId:p.sourceId??null};
                    const gap=Math.hypot(distance(origin,target),origin.height-target.height);if(gap>=10&&gap<=420)out.push({...target,score:gap});
                }
            }
            return out.sort((a,b)=>a.score-b.score||a.key.localeCompare(b.key)||a.side-b.side).slice(0,48);
        }
        function benchmarkContact(from,to,target){return {verified:physicalSupports().some(p=>p.id===target?.key&&signature(p)===target.signature&&supportIntersects(p,from,to))};}
        function revalidateBenchmarkTarget(target){
            if(target?.kind!=='bridge'||![0,3,6,9].includes(target.side))return null;
            let old;try{old=JSON.parse(target.signature);}catch(_){return null;}
            if(!Array.isArray(old)||old.length!==6||old[0]!==target.key||!old.slice(1).every(Number.isFinite))return null;
            for(const p of physicalSupports()){
                // The horizontal face must be identical and the original
                // aim point must remain safely within the current side wall.
                if(p.id!==target.key||(p.sourceId??null)!==(target.sourceId??null)||
                    p.longitude!==old[1]||p.latitude!==old[2]||p.radius!==old[5]||
                    target.height<Math.max(old[3],p.bottom)+.5||target.height>Math.min(old[4],p.top)-.5||
                    !supportIntersects(p,target,target,.25))continue;
                return {...target,signature:signature(p)};
            }
            return null;
        }
        return {collision,lastContactEvidence,benchmarkTargets,benchmarkContact,revalidateBenchmarkTarget,
            setBenchmarkFocus(target){benchmarkFocusKey=target?.kind==='bridge'?target.key:null;},setQuiescent,benchmarkCoverage(){
                const describe=items=>items.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(p=>({id:p.id,source:p.source,sourceId:p.sourceId,longitude:p.longitude,latitude:p.latitude,top:p.top,bottom:p.bottom,radius:p.radius}));
                return {computed:describe(supports),published:describe(published())};
            },hasGeometry:()=>hidden()?supports.length>0:[...groups.values()].some(g=>g.active&&g.active.items.length>g.active.hidden.size),setEnabled,invalidateSource,setBenchmarkSuppressed,setBenchmarkMode,beginBenchmarkMeasurement,invalidateDeckCache,invalidateVisualPicking,invalidateLod,setSourceFeatures,refresh,performance,setOpacity,status,
            setDiagnosticsEnabled(value){if(value)metrics??={physicalQueries:0,physicalContacts:0,groundHits:0,groundMisses:0,groundBatches:0,groundPoints:0,groundWallMs:0,deckPicks:0,deckPickMs:0,deckHits:0,deckMisses:0,deckStaleHits:0,deckCooldownFrames:0,deckPersistentHits:0,deckStableHits:0,deckLodInvalidations:0,deckVisualInvalidations:0,supportHeightHeld:0,deckDetailedConfirmed:0,deckBaseChanged:0,deckExpired:0,deckHeightRejected:0,deckUnidentified:0,deckIncoherent:0,deckInvalidGround:0,deckGroundOnly:0,deckRetryDeferred:0,detailedRequests:0,detailedResolved:0,detailedWallMs:0,detailedDeferred:0,geometryBuilds:0,geometryBuildMs:0,fullRebuilds:0,incrementalUpdates:0,chunkBuilds:0,chunkReuses:0,chunkPublications:0,chunkCancelled:0,chunkFailures:0,builtInstances:0,reusedInstances:0,chunkReadyWallMs:0,primitiveDisposals:0,primitiveDisposeMs:0,primitiveReplacements:0,refreshes:0,refreshDeferred:0,refreshCompleted:0,refreshInvalidated:0,progressPublishes:0,retainedSupports:0,supportRemovedDuringDraw:0,supportRetainedSameSource:0,supportAdded:0,supportCleared:0,supportPositionChanged:0,supportHeightChanged:0,supportRadiusChanged:0,lastRemovalReason:null,deckAdaptiveWaitMs:0,deckIndependentRechecks:0,deckPromotionDeferred:0,deckPromotionMisses:0,deckCoherentProbeReuses:0,sessionReadmitted:0};else {metrics=null;audit.length=0;}setDiscoveryDiagnostics(value);},
            diagnostics(){if(!metrics)return null;const shown=published(),batches=allBatches(),owners=new Set(batches.map(b=>b.primitive)),active=[...groups.values()].filter(g=>g.active);
                const hash=items=>idHash([...items].sort((a,b)=>a.id.localeCompare(b.id)).map(p=>JSON.stringify([p.id,p.longitude,p.latitude,p.top,p.bottom,p.radius])).join(''));
                const readyById=new Map(shown.map(p=>[p.id,signature(p)]));const current=supports.filter(p=>readyById.get(p.id)===signature(p)).length;
                const resident=batches.reduce((n,b)=>n+b.items.length,0);
                return {...metrics,supportTransformHash:hash(supports),publishedTransformHash:hash(shown),sessionSupportEntries:validatedSupports.size,sessionSections:new Set([...validatedSupports.values()].filter(sessionValidated).map(r=>r.support.sourceId??r.support.id)).size,supportAudit:audit.join(";").slice(-200),groundCacheEntries:groundCache.size,deckCacheEntries:deckCache.size,deckConfirmedEntries:confirmedDecks.size,deckObservations:observations.size,benchmarkSuppressed,benchmarkMode,frozen,freezeContaminated,detailedActive,visibleSupports:shown.length,computedSupports:supports.length,primitives:batches.length,instances:shown.length,
                spatialChunks:active.length,desiredChunks:desired.size,pendingChunks:batches.length-active.length,
                queuedChunks:[...desired].filter(([k,items])=>!same(groups.get(k)?.active,items)&&!same(groups.get(k)?.pending,items)).length,
                currentSupports:current,unpublishedSupports:supports.length-current,geometryReady:hidden()||(current===supports.length&&[...desired].every(([k,items])=>same(groups.get(k)?.active,items))),
                // Source geometry estimate includes pending and hidden resident instances.
                vertices:resident*48,triangles:resident*44,estimatedBytes:resident*1992,
                commands:Array.isArray(scene.frameState?.commandList)&&scene.frameState.commandList.length<=8192?
                    scene.frameState.commandList.filter(c=>owners.has(c.owner)).length:null,
                rendered:null,culled:null,gpuMs:null,...discoveryDiagnostics()};},
            dispose(){if(disposed)return;disposed=true;enabled=false;++revision;controller?.abort();pending=null;
                removeFrame?.();clear();cache=null;groundCache.clear();invalidateDeckCache();deckTileset=null;metrics=null;sourceSets.clear();disposeDiscovery();}};
    }
    return {create,supportIntersects,parseBridges,parseBridgeData,parseSourceFeatures,stations,reviewedGanterStations,BUDGETS};
});
