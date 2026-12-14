/* FPVManager bundled Swiss tunnel centerlines (ODbL; source: OSM/Geofabrik).
 * Generated at release preparation time from a full-country extract.
 * Never sends map coordinates to an external service. A missing generated
 * catalogue is explicitly reported, not treated as 'no tunnels'. */
(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.FPVTunnelOfflineIndex=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
    'use strict';
    const URL='data/tunnels/ch_tunnels_v1.json';
    const WEST=5.8,SOUTH=45.6,STEP=.25,MAX_BYTES=24*1024*1024,MAX_RESULTS=160;
    const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&
        p[0]>=5.6&&p[0]<=11&&p[1]>=45.4&&p[1]<=48;
    const key=(lon,lat)=>`${Math.floor((lon-WEST)/STEP)}:${Math.floor((lat-SOUTH)/STEP)}`;
    function cells(box){
        if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||
            box[0]>=box[2]||box[1]>=box[3])throw Error('Invalid offline tunnel viewport');
        const startX=Math.floor((box[0]-WEST)/STEP),endX=Math.floor((box[2]-WEST)/STEP);
        const startY=Math.floor((box[1]-SOUTH)/STEP),endY=Math.floor((box[3]-SOUTH)/STEP);
        if((endX-startX+1)*(endY-startY+1)>100)
            throw Error('Offline tunnel viewport exceeds search budget');
        const result=[];
        for(let x=startX;x<=endX;x++)for(let y=startY;y<=endY;y++)result.push(`${x}:${y}`);
        return result;
    }
    function segmentHits(a,b,box){
        // Liang-Barsky: includes a segment crossing the viewport even if
        // neither endpoint is inside it (e.g. long Alpine rail tunnels).
        let lo=0,hi=1;
        const dx=b[0]-a[0],dy=b[1]-a[1];
        const p=[-dx,dx,-dy,dy],q=[a[0]-box[0],box[2]-a[0],a[1]-box[1],box[3]-a[1]];
        for(let i=0;i<4;i++){
            if(p[i]===0){if(q[i]<0)return false;continue;}
            const t=q[i]/p[i];
            if(p[i]<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
            if(lo>hi)return false;
        }
        return true;
    }
    function intersects(points,box){
        for(let i=1;i<points.length;i++)if(segmentHits(points[i-1],points[i],box))return true;
        return false;
    }
    const tagKeys=new Set(['highway','railway','tunnel','covered','indoor','location','layer','width',
        'maxwidth:physical','maxheight:physical','maxwidth','maxheight','lanes','tracks','tunnel:shape']);
    const lower=v=>String(v??'').trim().toLowerCase();
    function classify(tags={}){
        const tunnel=lower(tags.tunnel),covered=lower(tags.covered),highway=lower(tags.highway);
        if(tunnel==='building_passage'||['arcade','colonnade'].includes(covered)||highway==='corridor'||tunnel==='culvert')return null;
        const transport=tags.railway?'railway':tags.highway?'road':null;
        if(!transport)return null;
        if(['yes','true','1'].includes(tunnel))return {kind:'tunnel',transport,
            generationAllowed:true,nonMotorized:!tags.railway&&['footway','pedestrian','path','steps','cycleway','bridleway'].includes(highway),
            explicitlySubsurface:lower(tags.location)==='underground'};
        // A roof is not evidence of a closed tube. Keep these axes for discovery
        // but never fabricate closed walls, apertures or collision exemptions.
        if(tunnel==='avalanche_protector'||covered==='yes')return {kind:'underpass',transport,generationAllowed:false,
            exclusionReason:tunnel==='avalanche_protector'?'open-gallery-unqualified':'covered-not-a-bore'};
        return null;
    }
    function metres(value){
        if(typeof value==='number')return Number.isFinite(value)&&value>0?value:null;
        if(typeof value!=='string')return null;
        const v=value.trim();
        let m=/^(\d+(?:[.,]\d+)?)\s*(m|cm|ft)?$/i.exec(v);
        if(m){const n=Number(m[1].replace(',','.')),unit=lower(m[2]);return n*(unit==='cm'?.01:unit==='ft'?.3048:1);}
        m=/^(\d+)'\s*(\d+(?:\.\d+)?)?"?$/.exec(v);
        return m?Number(m[1])*.3048+Number(m[2]||0)*.0254:null;
    }
    const validSize=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
    function dimensions(tags={},transport='road',classification={},officialWidth=null){
        const nonMotorized=classification.nonMotorized===true;
        const count=k=>/^[1-4]$/.test(String(tags[k]??''))?Number(tags[k]):null;
        const lanes=count('lanes'),tracks=count('tracks');
        const choose=(candidates,min,max)=>{
            for(const [value,source,quality] of candidates)if(validSize(value,min,max))return {value,source,quality};
            return null;
        };
        const width=choose([[metres(tags['maxwidth:physical']),'maxwidth:physical','physical-tag'],
            [metres(tags.width),'width','mapped-way-width'],[officialWidth,'swissTLM3D road class','road-width-class'],
            [metres(tags.maxwidth),'maxwidth','legal-clearance-estimate'],
            [transport==='railway'&&tracks?tracks*4.5:lanes?lanes*3.25+1:null,transport==='railway'?'tracks':'lanes','inferred'],
            [nonMotorized?2.5:transport==='railway'?5:6,'transport default','estimated']],1.5,15);
        const height=choose([[metres(tags['maxheight:physical']),'maxheight:physical','physical-tag'],
            [metres(tags.maxheight),'maxheight','legal-clearance-estimate'],[nonMotorized?2.7:transport==='railway'?6:5,'transport default','estimated']],1.5,12);
        const shape=lower(tags['tunnel:shape']);
        const profile=['rectangular','box','rectangle'].includes(shape)?'rectangular':
            shape==='circular'?'circular':['arch','vaulted'].includes(shape)?'vaulted':nonMotorized?'rectangular':'vaulted';
        return {widthMeters:width.value,heightMeters:height.value,profile,
            dimensionSources:{width:width.source,height:height.source,widthQuality:width.quality,heightQuality:height.quality,
                profile:shape&&['rectangular','box','rectangle','arch','vaulted','circular'].includes(shape)?'mapped-shape-approximation':'type-estimate'}};
    }
    function routeMetadata(tags){
        const type=classify(tags);if(!type)return null;
        const w=metres(tags['maxwidth:physical']),h=metres(tags['maxheight:physical']);
        const unsupported=(w!==null&&!validSize(w,1.5,15))||(h!==null&&!validSize(h,1.5,12));
        return {...type,...dimensions(tags,type.transport,type),...(unsupported?{generationAllowed:false,exclusionReason:'physical-clearance-outside-model-budget'}:{})};
    }
    function verify(document){
        if(!document||document.schemaVersion!==1||document.generated!==true||
            document.tileDegrees!==STEP||!Array.isArray(document.routes)||
            typeof document.tiles!=='object'||!document.tiles||
            typeof document.source!=='string'||document.source!=='OpenStreetMap (Geofabrik Switzerland extract)'||
            typeof document.snapshotDateUtc!=='string')
            throw Error('Bundled Swiss tunnel index missing or not generated. Run tool/data/build_ch_tunnel_index.py --download before release.');
        if(document.routes.length>120000||Object.keys(document.tiles).length>2000)
            throw Error('Bundled tunnel index exceeds memory budget');
        const attrs=document.routeAttributes;
        if(attrs!==undefined&&(!attrs||typeof attrs!=='object'||Array.isArray(attrs)||Object.keys(attrs).length>120000||
            Object.entries(attrs).some(([id,tags])=>!/^\d+$/.test(id)||!tags||typeof tags!=='object'||Array.isArray(tags)||
                Object.entries(tags).some(([k,v])=>!tagKeys.has(k)||typeof v!=='string'||v.length>80))))throw Error('Invalid tunnel source attributes');
        if(document.classificationPolicy==='classified-cross-sections-v2'&&!attrs)throw Error('Missing tunnel source attributes');
        for(const r of document.routes){
            if(!Array.isArray(r)||![6,7,8].includes(r.length)||!Number.isSafeInteger(r[0])||r[0]<1||
                !Number.isInteger(r[1])||r[1]<0||r[1]>1000||
                !['tunnel','underpass'].includes(r[2])||!['road','railway'].includes(r[3])||
                typeof r[4]!=='string'||r[4].length>120||!Array.isArray(r[5])||
                r[5].length<2||r[5].length>512||!r[5].every(validPoint))
                throw Error('Invalid coordinates or metadata in bundled tunnel index');
            if(document.classificationPolicy==='classified-cross-sections-v2'&&!Object.hasOwn(attrs,String(r[0])))throw Error('Missing per-way attributes');
            if(r.length>=7){
                const approaches=r[6];
                if(!Array.isArray(approaches)||approaches.length!==2||
                    !approaches.every(path=>path===null||
                        (Array.isArray(path)&&path.length===5&&path.every(validPoint))))
                    throw Error('Invalid connected-road approach geometry in tunnel index');
                if(r.length===8 && (!Array.isArray(r[7])||r[7].length!==2 ||
                    !r[7].every((kind,i)=>kind===null ||
                        (approaches[i]!==null && ['road','bridge'].includes(kind)))))
                    throw Error('Invalid road/bridge approach metadata in tunnel index');
            }
        }
        for(const [tile,ids] of Object.entries(document.tiles)){
            if(!/^-?\d+:-?\d+$/.test(tile)||!Array.isArray(ids)||ids.length>12000||
                !ids.every(n=>Number.isInteger(n)&&n>=0&&n<document.routes.length))
                throw Error('Invalid tile lookup in bundled tunnel index');
        }
        return document;
    }
    function create({fetcher=(...args)=>fetch(...args),url=URL}={}){
        let promise=null;
        async function load(){
            if(!promise)promise=(async()=>{
                const response=await fetcher(url,{cache:'force-cache'});
                if(!response?.ok)throw Error(`Bundled Swiss tunnel index cannot be loaded (HTTP ${response?.status??'unknown'}).`);
                const declared=Number(response.headers?.get?.('content-length')||0);
                if(declared>MAX_BYTES)throw Error('Bundled tunnel index exceeds size limit');
                const text=await response.text();
                if(text.length>MAX_BYTES)throw Error('Bundled tunnel index exceeds size limit');
                return verify(JSON.parse(text));
            })().catch(error=>{promise=null;throw error;});
            return promise;
        }
        async function query(box){
            const document=await load(),found=new Set();
            for(const tile of cells(box))for(const idx of document.tiles[tile]||[])found.add(idx);
            const routes=[];
            for(const idx of found){
                const [osmId,part,kind,transport,name,coordinates,roadApproaches,roadApproachKinds]=document.routes[idx];
                // Old generated indices inferred a 3D tunnel from every
                // grade-separated highway/railway bridge crossing. A free
                // bridge has open space underneath and must not fabricate
                // a surrounding tube. Filter legacy synthetic records too,
                // so the old binary index is safe until it is rebuilt.
                if(osmId>=1e12 && name==='Possible underpass (OSM bridge crossing)')continue;
                if(!intersects(coordinates,box))continue;
                const tags=document.routeAttributes?.[String(osmId)];
                const metadata=tags?routeMetadata(tags):null;
                if(tags&&(!metadata||metadata.kind!==kind||metadata.transport!==transport))continue;
                // Old indices dropped the original tags. Do not infer closed
                // tubes from legacy covered axes; short ambiguous bores need terrain evidence.
                const legacy=document.classificationPolicy==='exclude-building-passages-v1'&&!tags;
                routes.push({id:`osm:${osmId}:${part}`,name,kind,transport,coordinates,...(metadata??{}),
                    ...(legacy?{legacyAttributesMissing:true,...(kind==='underpass'?{generationAllowed:false,exclusionReason:'legacy-covered-unqualified'}:{})}:{}),
                    // Present only when a genuinely connected road way was
                    // found during offline index generation; never extrapolate
                    // a made-up 'real road' from the mapped tunnel line.
                    roadApproaches:roadApproaches||null,
                    roadApproachKinds:roadApproachKinds||null,
                    endpointsVerified:false,heightReference:'unavailable',
                    source:document.source,sourceId:`way/${osmId}`});
            }
            // Stable, geographical sort. The camera is usually near box center;
            // ordering by bounding-envelope distance prevents arbitrary PBF order
            // deciding which six structures are actually displayed.
            const cx=(box[0]+box[2])/2,cy=(box[1]+box[3])/2;
            const distance=r=>Math.min(...r.coordinates.map(p=>
                Math.hypot((p[0]-cx)*Math.cos(cy*Math.PI/180),p[1]-cy)));
            routes.sort((a,b)=>distance(a)-distance(b)||a.id.localeCompare(b.id));
            const incomplete=routes.length>MAX_RESULTS;
            return {routes:routes.slice(0,MAX_RESULTS),incomplete,
                source:document.source,snapshotDateUtc:document.snapshotDateUtc,
                totalIndexRoutes:document.routes.length};
        }
        return {load,query};
    }
    return {create,verify,intersects,cells,key,URL,classify,metres,dimensions,routeMetadata};
});
