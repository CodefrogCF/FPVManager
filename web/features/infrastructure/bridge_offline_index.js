/* ODbL Swiss bridge axes / mapped supports. No inferred absolute elevations. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./tunnel_offline_index.js'):root.FPVTunnelOfflineIndex);
    if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVBridgeOfflineIndex=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(T){
    'use strict';
    const URL='data/bridges/ch_bridges_v1.json',MAX_BYTES=20*1024*1024,MAX_RESULTS=512;
    const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=5.6&&p[0]<=11&&p[1]>=45.4&&p[1]<=48;
    const keys=new Set(['highway','railway','bridge','bridge:structure','bridge:support','man_made','name','height','diameter','width','layer']);
    function verify(d,{allowFixture=false}={}){
        if(!d||d.schemaVersion!==1||d.generated!==true||(!allowFixture&&d.fixture!==false)||d.tileDegrees!==.25||d.source!=='OpenStreetMap (Geofabrik Switzerland extract)'||d.license!=='ODbL-1.0'||!/^[0-9a-f]{64}$/.test(d.sourceSha256??'')||!Number.isFinite(Date.parse(d.snapshotDateUtc))||!Array.isArray(d.entries)||!d.entries.length||d.entries.length>250000||!d.tiles||Object.keys(d.tiles).length>2000)throw Error('Swiss bridge index missing or invalid; run build_ch_bridge_index.py --download');
        for(const e of d.entries){if(!Array.isArray(e)||e.length!==5||!['node','way'].includes(e[0])||!Number.isSafeInteger(e[1])||e[1]<=0||!Number.isSafeInteger(e[2])||e[2]<0||!e[3]||typeof e[3]!=='object'||Array.isArray(e[3])||Object.entries(e[3]).some(([k,v])=>!keys.has(k)||typeof v!=='string'||v.length>120)||!Array.isArray(e[4])||!e[4].length||e[4].length>256||!e[4].every(valid))throw Error('Invalid bridge entry');}
        for(const [k,ids] of Object.entries(d.tiles))if(!/^-?\d+:-?\d+$/.test(k)||!Array.isArray(ids)||ids.some(i=>!Number.isInteger(i)||i<0||i>=d.entries.length))throw Error('Invalid bridge tile references');
        return d;
    }
    function create({fetcher=(...args)=>fetch(...args),url=URL,now=()=>Date.now(),allowFixture=false}={}){
        let document=null,pending=null,state='unloaded',error=null,retryAt=0;
        const status=()=>({state,error,entries:document?.entries.length??0,snapshotDateUtc:document?.snapshotDateUtc??null,sourceSha256:document?.sourceSha256??null});
        async function load(){
            if(document)return document;if(pending)return pending;if(now()<retryAt)return null;
            state='loading';const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
            pending=Promise.resolve().then(async()=>{
                const response=await fetcher(url,{signal:controller.signal,credentials:'same-origin'});
                if(!response?.ok||Number(response.headers?.get?.('content-length')||0)>MAX_BYTES)throw Error('Bridge index unavailable or oversized');
                let data;
                if(response.body?.getReader){const reader=response.body.getReader(),decoder=new TextDecoder(),parts=[];let size=0;
                    try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('Bridge index exceeds budget');}parts.push(decoder.decode(r.value,{stream:true}));}}
                    finally{reader.releaseLock?.();}parts.push(decoder.decode());data=JSON.parse(parts.join(''));}
                else{const text=await response.text();if(text.length>MAX_BYTES)throw Error('Bridge index exceeds budget');data=JSON.parse(text);}
                document=verify(data,{allowFixture});state='ready';error=null;return document;
            }).catch(err=>{state='unavailable';error=String(err.message??err);retryAt=now()+60000;return null;}).finally(()=>{clearTimeout(timer);pending=null;});
            return pending;
        }
        async function query(center){
            if(!center||!valid([center.longitude,center.latitude])||center.longitude<5.8||center.longitude>10.7||center.latitude<45.6||center.latitude>47.9)return null;
            const d=await load();if(!d)return null;
            const dy=700/111319.49,dx=dy/Math.cos(center.latitude*Math.PI/180),box=[center.longitude-dx,center.latitude-dy,center.longitude+dx,center.latitude+dy];
            const ids=new Set(T.cells(box).flatMap(k=>d.tiles[k]??[])),matches=[];
            for(const i of ids){const e=d.entries[i],points=e[4];if(points.length===1?points[0][0]>=box[0]&&points[0][0]<=box[2]&&points[0][1]>=box[1]&&points[0][1]<=box[3]:T.intersects(points,box)){
                const scale=Math.cos(center.latitude*Math.PI/180);let gap=Infinity;
                for(let j=0;j<Math.max(1,points.length-1);j++){const a=points[j],b=points[j+1]??a,ax=(a[0]-center.longitude)*scale,ay=a[1]-center.latitude,dx=(b[0]-a[0])*scale,dy=b[1]-a[1],t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));gap=Math.min(gap,Math.hypot(ax+t*dx,ay+t*dy));}matches.push({e,gap});}}
            matches.sort((a,b)=>a.gap-b.gap||a.e[1]-b.e[1]||a.e[2]-b.e[2]);
            // Preserve OSM source identity and unique part identity separately.
            const elements=matches.slice(0,MAX_RESULTS).map(({e:[type,id,part,tags,points]})=>({type,id,part,tags,geometry:points.map(([lon,lat])=>({lon,lat})),...(type==='node'?{lon:points[0][0],lat:points[0][1]}:{})}));
            return {elements,incomplete:matches.length>MAX_RESULTS,source:d.source};
        }
        return {load,query,status};
    }
    return {create,verify,URL};
});
