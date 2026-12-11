(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.FPVMapProviders = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";
    const Swiss=typeof module==='object'&&module.exports?require('../../core/swiss_geospatial_sources.generated.js'):globalThis.FPVSwissSources;

    const Vertical=typeof module==='object'&&module.exports?require('../../core/vertical_reference.js'):globalThis.FPVVerticalReference;

    // Cesium deduplicates equal static credits on add, but removes by object
    // identity. Keep one registered representative until all our layer owners
    // release it, so hiding labels cannot remove a still-visible model's source.
    const staticOwners = new WeakMap(), configuredDisplays = new WeakMap();
    function retainStaticCredit(display, value) {
        if (!display?.addStaticCredit || !value) return;
        let state = staticOwners.get(display);
        if (!state) { state = {owners:new Map(), entries:new Map()}; staticOwners.set(display,state); }
        if (state.owners.has(value)) return;
        const key = typeof value.html === 'string' ? JSON.stringify([value.html,value.showOnScreen??value.onScreen??false]) : value;
        let entry = state.entries.get(key);
        if (!entry) {
            entry = {credit:value, owners:new Set(), key}; state.entries.set(key,entry);
            display.addStaticCredit(value);
        }
        entry.owners.add(value); state.owners.set(value,entry);
    }
    function releaseStaticCredit(display, value) {
        const state = display && staticOwners.get(display), entry = state?.owners.get(value);
        if (!entry) return;
        state.owners.delete(value); entry.owners.delete(value);
        if (!entry.owners.size) { display.removeStaticCredit(entry.credit); state.entries.delete(entry.key); }
        if (!state.owners.size) staticOwners.delete(display);
    }
    function prepareCredits(C, {usesIon = false} = {}) {
        if (usesIon || !C?.CreditDisplay || !C?.Credit) return false;
        // The current scene streams direct provider data, not ion assets.
        // Only replace the optional default logo. Cesium's actual ion credits
        // and providers' non-collapsible credits keep their native handling.
        C.CreditDisplay.cesiumCredit = new C.Credit('');
        return true;
    }
    function weatherCredits(C) {
        return [new C.Credit('<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>',true),
            new C.Credit('<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> · Für die Kartendarstellung aufbereitet; Wind räumlich interpoliert.',false)];
    }
    // Resize only when the native credit bar actually changes size. The HUD
    // must not cover required notices even on a narrow screen or in capture mode.
    function observeCreditHeight(container, Observer=globalThis.ResizeObserver) {
        const root=container?.ownerDocument?.documentElement;
        if(!root?.style || !container?.getBoundingClientRect) return ()=>{};
        let previous=-1;
        const update=()=>{const height=Math.ceil(container.getBoundingClientRect().height);
            if(height!==previous){previous=height;root.style.setProperty('--fpv-credit-height',`${height}px`);}};
        update();
        const observer=typeof Observer==='function'?new Observer(update):null;
        observer?.observe(container);
        return ()=>{observer?.disconnect();root.style.removeProperty('--fpv-credit-height');};
    }
    function configureCredits(C, viewer) {
        const display = viewer?.cesiumWidget?.creditDisplay ?? viewer?.creditDisplay;
        if (!display) return {open(){},dispose(){}};
        if (configuredDisplays.has(display)) return configuredDisplays.get(display);
        const container = display.container, viewport = display.viewport ?? container?.ownerDocument;
        const expand = container?.querySelector?.('.cesium-credit-expand-link');
        if (expand) {
            expand.textContent = 'Quellen'; expand.setAttribute('aria-label','Quellen und Lizenzen');
            expand.setAttribute('title','Quellen und Lizenzen');
        }
        const dialog = viewport?.querySelector?.('.cesium-credit-lightbox');
        if (dialog) {
            dialog.setAttribute('aria-label','Quellen und Lizenzen');
            const title = dialog.querySelector('.cesium-credit-lightbox-title');
            if (title) title.textContent = 'Quellen und Lizenzen';
            const close = dialog.querySelector('.cesium-credit-lightbox-close');
            if (close) { close.setAttribute('aria-label','Quellen schließen'); close.setAttribute('title','Schließen'); }
        }
        const renderer = C?.Credit ? new C.Credit('<a href="https://cesium.com/platform/cesiumjs/" target="_blank" rel="noopener">CesiumJS</a> · <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache-2.0</a>',false) : null;
        if (renderer) retainStaticCredit(display,renderer);
        const stopHeight=observeCreditHeight(container);
        let disposed = false;
        const controls = {open(){ if (!disposed) display.showLightbox?.(); },dispose(){
            if (disposed) return; disposed = true;
            stopHeight();
            if (renderer) releaseStaticCredit(display,renderer);
            configuredDisplays.delete(display);
        }};
        configuredDisplays.set(display,controls);
        return controls;
    }

    const terms = Swiss.services.swisstopoTerms;
    function source(id, name, attribution, metadataUri) {
        return Object.freeze({ id, name, publisher: "swisstopo", attribution,
            licenseName: "swisstopo OGD terms (with product-specific notices)",
            licenseUri: terms, metadataUri, validity: null });
    }
    const productPage = Swiss.datasets.satellite.metadataEndpoint;
    const imagery = Object.freeze({
        satellite: Object.freeze({
            source: source(Swiss.datasets.satellite.datasetId, "SWISSIMAGE Background",
                "© swisstopo · © CNES, Spot Image, NPOC · " +
                "Includes material © (2016-2018) Planet. All rights reserved", productPage),
            url: (Swiss.datasets.satellite.services.wmts+"{z}/{x}/{y}.jpeg"),
            maximumLevel: 19
        }),
        topographic: Object.freeze({
            source: source(Swiss.datasets.topographic.datasetId, "National map", "© swisstopo",
                (Swiss.services.mapViewer+"?layers=ch.swisstopo.pixelkarte-farbe")),
            url: (Swiss.datasets.topographic.services.wmts+"{z}/{x}/{y}.jpeg"),
            maximumLevel: 19
        }),
        relief: Object.freeze({
            source: source(Swiss.datasets.relief.datasetId, "swissALTI3D hillshade", "© swisstopo",
                (Swiss.services.mapViewer+"?layers=ch.swisstopo.swissalti3d-reliefschattierung")),
            url: (Swiss.datasets.relief.services.wmts+"{z}/{x}/{y}.png"),
            maximumLevel: 18
        })
    });
    const terrain = Object.freeze({
        source: source(Swiss.datasets.terrain.datasetId, "swisstopo 3D terrain", "© swisstopo",
            "https://docs.geo.admin.ch/visualize-data/terrain-service.html"),
        url: Swiss.datasets.terrain.services.terrain
    });

    // Official LGB WMS services cover Berlin AND Brandenburg. Rectangles keep
    // these regional layers from replacing the existing Swiss providers. WMS
    // is imagery only: DGM hillshade does NOT supply terrain elevations.
    const regionalCredit = '© GeoBasis-DE/LGB, dl-de/by-2-0; © Geoportal Berlin, dl-de/zero-2-0';
    const regionalBounds = Object.freeze([11.1528, 51.2635, 14.8390, 53.6099]);
    const regionalImagery = Object.freeze({
        satellite: Object.freeze({
            url: 'https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms?',
            layers: 'bebb_dop20c',
            source: Object.freeze({id:'de.bb.be.dop20c', name:'Berlin/Brandenburg DOP20c (20 cm)',
                publisher:'GeoBasis-DE/LGB / Geoportal Berlin',attribution:regionalCredit,
                licenseName:'Datenlizenz Deutschland BY 2.0 / Berlin Zero 2.0',
                licenseUri:'https://www.govdata.de/dl-de/by-2-0',
                metadataUri:'https://geoportal.brandenburg.de/detailansichtdienst/render?url=https%3A%2F%2Fgeoportal.brandenburg.de%2Fgs-json%2Fxml%3Ffileid%3D7a503f0f-db46-4772-80e3-b27733fd7acd',validity:null})
        }),
        topographic: Object.freeze({
            url: 'https://isk.geobasis-bb.de/mapproxy/basemapde-bebb_2025/service/wms?',
            layers: 'basemapde_farbe_2025',
            source: Object.freeze({id:'de.bb.be.basemapde.2025',name:'Berlin/Brandenburg basemap.de 2025',
                publisher:'GeoBasis-DE/LGB / Geoportal Berlin',attribution:regionalCredit,
                licenseName:'Datenlizenz Deutschland BY 2.0 / Berlin Zero 2.0',
                licenseUri:'https://www.govdata.de/dl-de/by-2-0',
                metadataUri:'https://geoportal.brandenburg.de/detailansichtdienst/render?url=https%3A%2F%2Fgeoportal.brandenburg.de%2Fgs-json%2Fxml%3Ffileid%3De4989df9-4ad1-4e06-b023-63af4727c2bc',validity:null})
        }),
        relief: Object.freeze({
            url: 'https://isk.geobasis-bb.de/mapproxy/dgm/service/wms?',
            layers: 'dgmshade',
            source: Object.freeze({id:'de.bb.be.dgmshade',name:'Berlin/Brandenburg DGM1 hillshade',
                publisher:'GeoBasis-DE/LGB / Geoportal Berlin',attribution:regionalCredit,
                licenseName:'Datenlizenz Deutschland BY 2.0 / Berlin Zero 2.0',
                licenseUri:'https://www.govdata.de/dl-de/by-2-0',
                metadataUri:'https://geoportal.brandenburg.de/detailansichtdienst/render?url=https%3A%2F%2Fgeoportal.brandenburg.de%2Fgs-json%2Fxml%3Ffileid%3D414f568f-639b-4b5a-ba92-57fdac396799',validity:null})
        })
    });

    // Official nationwide basemap.de Web Raster is open CC BY 4.0, unlike
    // basemap.de 3D test services. These WMS images are never prepared offline
    // by FPVManager; offline is deliberately handled by the Swiss package path.
    const germanyBounds = Object.freeze([5.98865,47.30248,15.01700,54.98311]);
    const germanyLicense = 'https://sgx.geodatenzentrum.de/web_public/gdz/lizenz/deu/nutzungsbedingungen_basemapde.pdf';
    const germanyCredit = () => `© GeoBasis-DE / <a href="https://www.bkg.bund.de" target="_blank" rel="noopener">BKG</a> (2026) · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> · verändert`;
    const germanyImagery = Object.freeze({
        // No nationwide aerial-photo WMS has been licensed/configured. Show the
        // official topographic map outside the detailed BB ortho-photo region
        // rather than mislabelling Swiss satellite imagery as German imagery.
        satellite: Object.freeze({url:'https://sgx.geodatenzentrum.de/wms_basemapde?',layers:'de_basemapde_web_raster_farbe'}),
        topographic: Object.freeze({url:'https://sgx.geodatenzentrum.de/wms_basemapde?',layers:'de_basemapde_web_raster_farbe'}),
        relief: Object.freeze({url:'https://sgx.geodatenzentrum.de/wms_basemapde_schummerung?',layers:'de_basemapde_web_raster_combshade'})
    });
    const germanImagerySource = Object.freeze({
        id:'de.basemapde.web.raster',name:'basemap.de Web Raster (Deutschland)',
        publisher:'GeoBasis-DE / BKG',attribution:`© GeoBasis-DE / BKG (2026), CC BY 4.0; verändert`,
        licenseName:'CC BY 4.0',licenseUri:'https://creativecommons.org/licenses/by/4.0/',
        metadataUri:'https://basemap.de/produkte-und-dienste/web-raster/',validity:null
    });

    function requireSource(value) {
        if (!value || ["id", "name", "publisher", "attribution", "metadataUri"]
            .some(key => typeof value[key] !== "string" || !value[key].trim())) {
            throw new Error("Invalid map source metadata");
        }
    }
    function credit(Cesium, metadata, collapsible = false) {
        requireSource(metadata);
        return new Cesium.Credit(escapeCredit(metadata.attribution), !collapsible);
    }
    function escapeCredit(value) {
        if (typeof value !== "string" || !value.trim() || value.length > 2000) {
            throw new Error("Invalid source attribution");
        }
        return value.replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    }
    // A metadata request is shared across imagery instances. It never blocks
    // creation of the Cesium base layer or changes custom/offline providers.
    const satelliteCapabilitiesUrl='https://wmts.geo.admin.ch/EPSG/3857/1.0.0/WMTSCapabilities.xml';
    const metadataTtlMs=6*60*60*1000, metadataRetryMs=60*1000;
    let satelliteMetadataCache=null;
    const children=(node,name)=>Array.from(node?.children??[]).filter(n=>n.localName===name);
    const child=(node,name)=>children(node,name)[0];
    const value=(node,name)=>child(node,name)?.textContent?.trim();
    function parseSatelliteCapabilities(doc){
        if(doc?.documentElement?.localName!=='Capabilities')throw Error('Invalid WMTS capabilities');
        const contents=child(doc.documentElement,'Contents');
        const layer=children(contents,'Layer').find(n=>value(n,'Identifier')===Swiss.datasets.satellite.datasetId);
        if(!layer)throw Error('SWISSIMAGE missing from WMTS capabilities');
        const is3857=id=>/^(?:EPSG:)?3857$/i.test(id??'');
        const isMercatorCrs=id=>/(?:^|[:/])3857$/i.test(id??'');
        const sets=children(contents,'TileMatrixSet'),links=children(layer,'TileMatrixSetLink');
        const matrixSet=sets.find(n=>links.some(l=>value(l,'TileMatrixSet')===value(n,'Identifier'))&&
            (value(n,'SupportedCRS')?isMercatorCrs(value(n,'SupportedCRS')):is3857(value(n,'Identifier'))));
        const link=links.find(n=>value(n,'TileMatrixSet')===value(matrixSet,'Identifier'));
        if(!matrixSet||!link)throw Error('SWISSIMAGE WebMercator matrix set unavailable');
        const levels=new Map();
        for(const matrix of children(matrixSet,'TileMatrix')){
            const id=value(matrix,'Identifier'),match=/^(?:[^:]+:)*(\d+)$/.exec(id??'');
            if(!match)continue;
            const z=Number(match[1]),w=Number(value(matrix,'MatrixWidth')),h=Number(value(matrix,'MatrixHeight'));
            if(!Number.isInteger(z)||z<0||z>30||w!==2**z||h!==2**z)continue;
            levels.set(z,{minX:0,maxX:w-1,minY:0,maxY:h-1,matrixId:id});
        }
        const limits=child(link,'TileMatrixSetLimits');
        if(limits){
            const limited=new Map();
            for(const entry of children(limits,'TileMatrixLimits')){
                const identifier=value(entry,'TileMatrix'),z=[...levels].find(([,m])=>m.matrixId===identifier)?.[0],full=levels.get(z);
                if(!full)continue;
                const raw=['MinTileCol','MaxTileCol','MinTileRow','MaxTileRow'].map(k=>value(entry,k));
                if(!raw.every(v=>/^\d+$/.test(v??'')))continue;
                const [minX,maxX,minY,maxY]=raw.map(Number);
                if(minX<=maxX&&minY<=maxY&&maxX<=full.maxX&&maxY<=full.maxY)limited.set(z,{minX,maxX,minY,maxY,matrixId:full.matrixId});
            }
            levels.clear();for(const [z,range] of limited)levels.set(z,range);
        }
        if(!levels.size)throw Error('No compatible SWISSIMAGE tile matrices');
        const time=children(layer,'Dimension').find(n=>value(n,'Identifier')?.toLowerCase()==='time');
        const times=children(time,'Value').map(n=>n.textContent.trim());
        const defaultTime=value(time,'Default')??null;
        const formats=children(layer,'Format').map(n=>n.textContent.trim());
        const jpeg=formats.some(f=>/^(?:image\/jpeg|image\/jpg)$/i.test(f));
        const styles=children(layer,'Style').map(n=>value(n,'Identifier'));
        const xyzChecks={jpeg,defaultStyle:styles.includes('default'),currentTime:!time||defaultTime==='current'||times.includes('current')};
        // Prefer the advertised default style and image format if the fixed
        // historical XYZ URL is not compatible. Never substitute another layer,
        // CRS, arbitrary host, or historical imagery date.
        const matrixSetId=value(matrixSet,'Identifier');
        const defaultStyle=children(layer,'Style').find(n=>n.getAttribute?.('isDefault')==='true');
        const chosenStyle=value(defaultStyle,'Identifier')??(styles.includes('default')?'default':styles.length===1?styles[0]:null);
        let restTemplate=null,restFormat=null;
        if(chosenStyle&&xyzChecks.currentTime){
            for(const node of children(layer,'ResourceURL').sort((a,b)=>Number(!/jpeg/i.test(a.getAttribute?.('format')??''))-Number(!/jpeg/i.test(b.getAttribute?.('format')??'')))){
                const format=node.getAttribute?.('format'),template=node.getAttribute?.('template');
                if(node.getAttribute?.('resourceType')!=='tile'||!['image/jpeg','image/jpg','image/png','image/webp'].includes(format)||!formats.includes(format)||typeof template!=='string')continue;
                if(!template.startsWith('https://wmts.geo.admin.ch/1.0.0/'+Swiss.datasets.satellite.datasetId+'/')||template.includes('..')||/[?#\\]/.test(template))continue;
                const converted=template.replace(/\{Style\}/gi,encodeURIComponent(chosenStyle)).replace(/\{Time\}/gi,'current').replace(/\{TileMatrixSet\}/gi,encodeURIComponent(matrixSetId)).replace(/\{TileMatrix\}/gi,'{wmtsMatrix}').replace(/\{TileCol\}/gi,'{x}').replace(/\{TileRow\}/gi,'{y}');
                if(!['{wmtsMatrix}','{x}','{y}'].every(tag=>converted.split(tag).length===2)||/[{}]/.test(converted.replace(/\{(?:wmtsMatrix|x|y)\}/g,'')))continue;
                restTemplate=converted;restFormat=format;break;
            }
        }
        return {levels,defaultTime,formats,styles,matrixSet:matrixSetId,xyzChecks,xyzCompatible:Object.values(xyzChecks).every(Boolean),restTemplate,restFormat,chosenStyle,minimumLevel:Math.min(...levels.keys()),maximumLevel:Math.max(...levels.keys())};
    }
    function satelliteMetadata(){
        // Node and native mocks must not issue implicit live requests.
        if(typeof window==='undefined'||typeof DOMParser!=='function'||typeof fetch!=='function')return null;
        const now=Date.now();
        if(satelliteMetadataCache&&now<satelliteMetadataCache.expires)return satelliteMetadataCache.promise;
        const entry={expires:now+metadataRetryMs,promise:null};satelliteMetadataCache=entry;
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
        entry.promise=Promise.resolve().then(()=>fetch(satelliteCapabilitiesUrl,{signal:controller.signal,credentials:'omit',redirect:'error'})).then(async response=>{
            if(!response.ok)throw Error('WMTS capabilities HTTP '+response.status);
            const limit=32*1024*1024;
            if(Number(response.headers.get('content-length'))>limit)throw Error('WMTS metadata too large');
            // Bound decompressed bytes too; a compressed response may omit its size.
            if(!response.body?.getReader)throw Error('Streaming metadata unavailable');
            const reader=response.body.getReader(),decoder=new TextDecoder(),parts=[];let size=0;
            try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
                if(size>limit){await reader.cancel();throw Error('WMTS metadata too large');}parts.push(decoder.decode(value,{stream:true}));}}
            finally{reader.releaseLock();}
            parts.push(decoder.decode());
            const metadata=parseSatelliteCapabilities(new DOMParser().parseFromString(parts.join(''),'application/xml'));
            entry.expires=Date.now()+metadataTtlMs;return metadata;
        }).catch(error=>({error:String(error?.message??error).slice(0,200)})).finally(()=>clearTimeout(timer));
        return entry.promise;
    }
    function satelliteIntersectsCoverage(x,y,z){
        if(!Number.isInteger(z)||z<0||z>30)return false;
        const n=2**z;if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=n||y>=n)return false;
        const lat=row=>Math.atan(Math.sinh(Math.PI*(1-2*row/n)))*180/Math.PI;
        const west=x/n*360-180,east=(x+1)/n*360-180;
        // Generous envelope of Switzerland and its immediate surroundings, not a national boundary.
        return east>5.5&&west<11&&lat(y)>45.5&&lat(y+1)<48.5;
    }
    function satelliteTileRoute(metadata,x,y,level){
        // The live log showed HTTP 400 for level 1. Use WMS at the two
        // coarsest levels without claiming the authoritative minimum zoom.
        if(level<=1)return 'coarse-wms';
        if(!metadata||metadata.error)return 'xyz';
        if(!metadata.xyzCompatible&&!metadata.restTemplate)return 'metadata-format-wms';
        const r=metadata.levels.get(level);
        if(!r)return 'metadata-level-wms';
        if(x<r.minX||x>r.maxX||y<r.minY||y>r.maxY)return 'metadata-coverage-wms';
        return metadata.xyzCompatible?'xyz':'metadata-wmts';
    }
    function withSwissSatelliteFallback(C,primary,sourceCredit,maximumLevel){
        if(typeof primary.requestImage!=='function'||typeof C.WebMapServiceImageryProvider!=='function')return primary;
        let fallback=null,metadata=null,blank=null,advertised=null;
        const levelFailures=new Map(),levelRetryAt=new Map();
        const badTiles=new Map(),BAD_TILE_LIMIT=2048,BAD_TILE_TTL=600000;
        const stats={xyzFailures:0,xyzRequests:0,wmtsRequests:0,wmtsFailures:0,wmsRequests:0,wmsFailures:0,usingWms:false,coarseWms:0,metadataWms:0,metadataState:'unavailable',lastRoute:null,retryAt:null,negativeTileHits:0,negativeTiles:0,metadataDeferred:0,outsideCoverage:0,levelBackoff:{}};
        const pendingMetadata=satelliteMetadata();
        if(pendingMetadata){stats.metadataState='loading';pendingMetadata.then(result=>{
            metadata=result;
            stats.metadataState=result.error?'unavailable':'ready';
            if(result.error)stats.metadataError=result.error;
            else Object.assign(stats,{minimumLevel:result.minimumLevel,maximumLevel:result.maximumLevel,defaultTime:result.defaultTime,xyzCompatible:result.xyzCompatible,formats:result.formats,styles:result.styles,matrixSet:result.matrixSet,xyzChecks:result.xyzChecks,restTemplate:result.restTemplate,restFormat:result.restFormat,chosenStyle:result.chosenStyle});
        });}
        const requestImage=primary.requestImage.bind(primary);
        function wms(x,y,level,request,originalError){
            fallback??=new C.WebMapServiceImageryProvider({url:Swiss.services.wms,
                layers:Swiss.datasets.satellite.datasetId,tilingScheme:primary.tilingScheme,
                maximumLevel,tileWidth:primary.tileWidth,tileHeight:primary.tileHeight,
                parameters:{version:'1.3.0',styles:'default',format:'image/jpeg',transparent:false},credit:sourceCredit,
                enablePickFeatures:false});
            stats.wmsRequests++;
            const pending=fallback.requestImage(x,y,level,request);
            if(pending===undefined){if(originalError)throw originalError;return undefined;}
            return Promise.resolve(pending).catch(error=>{stats.wmsFailures++;throw error;});
        }
        primary.requestImage=(x,y,level,request)=>{
            // Cesium retries an undefined request on a later frame. Wait for the
            // bounded capabilities request before attempting uncertain XYZ tiles.
            if(level>1&&stats.metadataState==='loading'){stats.metadataDeferred++;return undefined;}
            // Independent conservative coverage envelope, even without capabilities.
            // The entire failed tile must be disjoint; border tiles stay eligible.
            if(!satelliteIntersectsCoverage(x,y,level)){
                stats.outsideCoverage=(stats.outsideCoverage??0)+1;stats.lastRoute='outside-coverage';
                if(typeof document!=='undefined'){if(!blank){blank=document.createElement('canvas');blank.width=blank.height=1;}return Promise.resolve(blank);}
                return Promise.resolve({width:1,height:1});
            }
            const route=satelliteTileRoute(metadata,x,y,level);stats.lastRoute=route;
            if(route!=='xyz'&&route!=='metadata-wmts'){
                if(route==='coarse-wms')stats.coarseWms++;else stats.metadataWms++;
                return wms(x,y,level,request);
            }
            const key=`${level}/${x}/${y}`,until=badTiles.get(key);
            if(until!==undefined){if(Date.now()<until){stats.negativeTileHits++;stats.lastRoute='negative-tile-wms';return wms(x,y,level,request);}badTiles.delete(key);stats.negativeTiles=badTiles.size;}
            const now=Date.now();for(const [z,until] of levelRetryAt)if(now>=until){levelRetryAt.delete(z);levelFailures.delete(z);delete stats.levelBackoff[z];}
            stats.usingWms=levelRetryAt.size>0;stats.retryAt=stats.usingWms?Math.max(...levelRetryAt.values()):null;
            if(levelRetryAt.has(level)){stats.lastRoute='failure-wms';return wms(x,y,level,request);}
            let pending;
            if(route==='metadata-wmts'){
                try{
                    advertised??=new C.UrlTemplateImageryProvider({url:metadata.restTemplate,tilingScheme:primary.tilingScheme,maximumLevel,tileWidth:primary.tileWidth,tileHeight:primary.tileHeight,credit:sourceCredit,customTags:{wmtsMatrix:(_p,_x,_y,z)=>metadata.levels.get(z)?.matrixId??String(z)}});
                    pending=advertised.requestImage(x,y,level,request);
                }catch(error){stats.wmtsFailures++;stats.lastRoute='advertised-wmts-construction-wms';return wms(x,y,level,request);}
                if(pending!==undefined)stats.wmtsRequests++;
            }else {pending=requestImage(x,y,level,request);if(pending!==undefined)stats.xyzRequests++;}
            if(pending===undefined)return undefined;
            return Promise.resolve(pending).then(image=>image,error=>{
                if(request?.cancelled||error?.name==='AbortError'||globalThis.navigator?.onLine===false||
                    (Number.isFinite(error?.statusCode)&&error.statusCode!==400))throw error;
                if(route==='metadata-wmts')stats.wmtsFailures++;else stats.xyzFailures++;
                if(error?.statusCode===400){badTiles.delete(key);badTiles.set(key,Date.now()+BAD_TILE_TTL);while(badTiles.size>BAD_TILE_LIMIT)badTiles.delete(badTiles.keys().next().value);stats.negativeTiles=badTiles.size;}
                const current=Date.now(),recent=levelFailures.get(level),count=recent&&current-recent.at<60000?recent.count+1:1;
                levelFailures.set(level,{count,at:current});if(count>=3){const retryAt=current+60000;levelRetryAt.set(level,retryAt);stats.levelBackoff[level]=retryAt;stats.usingWms=true;stats.retryAt=Math.max(...levelRetryAt.values());}
                stats.lastRoute='retry-wms';return wms(x,y,level,undefined,error);
            });
        };
        primary.fpvImageryFallback=stats;return primary;
    }
    function createAdapters(Cesium, configuration = {}) {
        const styles = configuration.imagery ?? imagery;
        const elevation = configuration.terrain ?? terrain;
        const cached=()=>configuration.cacheOnly===true||globalThis.navigator?.onLine===false;
        const cacheRoot=typeof configuration.cacheRoot==='string'?configuration.cacheRoot:null;
        const prepared=configuration.prepared;
        if(prepared&&(!/^[0-9a-f]{64}$/.test(prepared.packageId)||!cacheRoot))throw new Error('Invalid prepared provider');
        const contains=(lon,lat)=>!prepared||(lon>=prepared.west&&lon<=prepared.east&&lat>=prepared.south&&lat<=prepared.north&&
            (prepared.scope!=='radius'||Math.hypot((lon-prepared.centerLongitude)*111.195*Math.cos(prepared.centerLatitude*Math.PI/180),(lat-prepared.centerLatitude)*111.195)<=prepared.radiusKm));
        return {
            terrainProbe:prepared?[1,0,0]:[0,0,0],
            containsTerrainPoint:contains,
            imagery(style, offline = false) {
                if(configuration.preparedUnavailable) return new Cesium.GridImageryProvider();
                if(prepared){
                    if(!(prepared.maps??['topographic']).includes(style))return new Cesium.GridImageryProvider();
                    return new Cesium.UrlTemplateImageryProvider({
                        url:`${cacheRoot}prepared/${prepared.packageId}/imagery/${style}/{z}/{x}/{y}.png`,
                        maximumLevel:prepared.imageryLevel,tilingScheme:new Cesium.WebMercatorTilingScheme(),
                        rectangle:Cesium.Rectangle.fromDegrees(prepared.west,prepared.south,prepared.east,prepared.north),
                        credit:credit(Cesium,{...imagery.topographic.source,attribution:'© swisstopo · Abgeleitete Offline-Karte · '+prepared.preparedAtUtc},true)});
                }
                const config = Object.hasOwn(styles, style) ? styles[style] : null;
                if (!config) throw new Error(`Unknown map style: ${style}`);
                const supported=cacheRoot&&['topographic','relief'].includes(style)&&config.url===imagery[style].url;
                if (offline&&!supported) return new Cesium.GridImageryProvider();
                if (typeof config.url !== "string" || !Number.isInteger(config.maximumLevel) ||
                    config.maximumLevel < 0 || config.maximumLevel > 30) {
                    throw new Error("Invalid imagery provider configuration");
                }
                const local=supported;
                const official=config.url===imagery[style]?.url&&config.source?.id===imagery[style]?.source.id;
                const url=local?`${cacheRoot}imagery/${style}/{z}/{x}/{y}.${style==='relief'?'png':'jpeg'}?cacheOnly=${cached()?'1':'0'}`:config.url;
                if(cached()&&!local)return new Cesium.GridImageryProvider();
                const sourceCredit=credit(Cesium, config.source, official);
                const provider=new Cesium.UrlTemplateImageryProvider({ url,
                    maximumLevel: config.maximumLevel,
                    tilingScheme: new Cesium.WebMercatorTilingScheme(),
                    credit: sourceCredit });
                return official&&style==='satellite'&&!local?withSwissSatelliteFallback(Cesium,provider,sourceCredit,config.maximumLevel):provider;
            },
            // Country-wide base WMS, then higher-detail Berlin/Brandenburg
            // ortho/relief overlays. All remote-only and unavailable offline.
            regionalImagery(style, offline = false) {
                if (!Object.hasOwn(germanyImagery, style)) throw new Error(`Unknown regional map style: ${style}`);
                if (offline || cached() || prepared || configuration.preparedUnavailable ||
                    configuration.regionalImagery === false ||
                    (configuration.imagery != null && configuration.regionalImagery !== true)) return [];
                if (typeof Cesium.WebMapServiceImageryProvider !== 'function') return [];
                const webMercator=new Cesium.WebMercatorTilingScheme();
                const wms=(item, rectangle, tileCredit)=>new Cesium.WebMapServiceImageryProvider({
                    url:item.url,layers:item.layers,rectangle,
                    tilingScheme:webMercator,parameters:{format:'image/png',transparent:true,version:'1.3.0'},
                    maximumLevel:19,credit:tileCredit
                });
                const base=germanyImagery[style];
                const providers=[wms(base,Cesium.Rectangle.fromDegrees(...germanyBounds),
                    new Cesium.Credit(germanyCredit(),true))];
                // LGB DOP20c is licensed for Brandenburg/Berlin only, not for
                // Germany as a whole. Keep it as the actual satellite source.
                if(style==='satellite'||style==='relief'){
                    const local=regionalImagery[style];
                    providers.push(wms(local,Cesium.Rectangle.fromDegrees(...regionalBounds),
                        new Cesium.Credit(`<a href="${local.source.metadataUri}" target="_blank" rel="noopener">${escapeCredit(local.source.name)}</a> · © GeoBasis-DE/LGB, <a href="https://www.govdata.de/dl-de/by-2-0" target="_blank" rel="noopener">dl-de/by-2-0</a> (verändert); © Geoportal Berlin, <a href="https://www.govdata.de/dl-de/zero-2-0" target="_blank" rel="noopener">dl-de/zero-2-0</a>`,false)));
                }
                return providers;
            },
            describeRegionalImagery(style) { return germanyImagery[style] ? germanImagerySource : null; },
            describeLocalRegionalImagery(style) { return regionalImagery[style]?.source ?? null; },
            terrain() {
                if(configuration.preparedUnavailable)throw new Error('Offline package metadata unavailable');
                if(prepared){
                    if(prepared.includeTerrain===false)throw new Error('No offline terrain selected; elevation unavailable');
                    return Cesium.CesiumTerrainProvider.fromUrl(`${cacheRoot}prepared/${prepared.packageId}/terrain/`,{
                        ellipsoid:Cesium.Ellipsoid.WGS84,credit:credit(Cesium,{...terrain.source,attribution:'© swisstopo · Abgeleitetes Offline-Gelände · '+prepared.preparedAtUtc},true)
                    }).then(provider=>{
                        provider.fpvVerticalReference=Vertical?.describe("swissOfflineTerrain");
                        const read=provider.requestTileGeometry.bind(provider);
                        provider.requestTileGeometry=(...args)=>{
                            const result=read(...args);if(result===undefined)return undefined;
                            return Promise.resolve(result).then(tile=>{
                                const interpolate=tile.interpolateHeight.bind(tile);
                                tile.interpolateHeight=(rectangle,lon,lat)=>contains(lon*180/Math.PI,lat*180/Math.PI)?interpolate(rectangle,lon,lat):undefined;
                                return tile;
                            });
                        };
                        return provider;
                    });
                }
                if (typeof elevation.url !== "string") throw new Error("Invalid terrain provider configuration");
                const local=cacheRoot&&elevation.url===terrain.url;
                const official=elevation.url===terrain.url&&elevation.source?.id===terrain.source.id;
                if(cached()&&!local)throw new Error('Offline caching unavailable for this terrain provider');
                const url=local?new Cesium.Resource({url:cacheRoot+'terrain/',queryParameters:{cacheOnly:cached()?'1':'0'}}):elevation.url;
                const datumTest=official&&configuration.swissTerrainDatumTest===true;
                const source=datumTest?{...elevation.source,attribution:elevation.source.attribution+' · CHGeo2004/Htrans (LN02 datum experiment; modified)'}:elevation.source;
                const promise=Cesium.CesiumTerrainProvider.fromUrl(url,
                    { ellipsoid: Cesium.Ellipsoid.WGS84, credit: credit(Cesium, source, official) });
                if(!datumTest)return promise.then(provider=>{provider.fpvVerticalReference=Vertical?.describe(official?"swissLiveTerrain":"custom");return provider;});
                const adapter=typeof module==='object'&&module.exports?require('../terrain/terrain_service.js'):globalThis.FPVTerrain;
                return Promise.all([promise,adapter.loadSwissHeightGrid()]).then(([provider,grid])=>{provider.fpvVerticalReference=Vertical?.describe("swissLiveTerrainTest");return adapter.wrapSwissTerrainProvider(Cesium,provider,grid);});
            },
            // Descriptors have no fabricated download/validity timestamps: a
            // tile service is not a fetched whole-dataset snapshot.
            describeImagery(style) { return styles[style]?.source ?? null; },
            describeTerrain() { return elevation.source; }
        };
    }
    // Cesium 1.145 chooses imagery LOD from the terrain provider's geometric
    // error. Scope the adjustment to this imagery layer and this synchronous
    // skeleton call; never change the terrain provider, mesh or globe SSE.
    // One extra zoom level costs up to four child images per original image.
    // Leave very coarse horizon tiles and provider maximumLevel untouched.
    function createImageryDetailController({version,requestRender=()=>{},residentCount=()=>Infinity}={}) {
        const compatible=/^1\.145(?:\.0)?$/.test(String(version));
        let layer=null,original=null,wrapper=null,boost=false,last=null,windowStart=null,
            evaluated=null,gaps=[],good=0,bad=0,blockedUntil=0,refreshed=false,
            promotions=0,demotions=0,refinements=0,reloads=0,maxRequestedLevel=null,lastResidentCount=null,
            p50=null,p95=null,reason='inactive';
        const clearWindow=()=>{last=windowStart=evaluated=null;gaps=[];good=bad=0;p50=p95=null;};
        function setBoost(value,why,time){
            reason=why;if(boost===value)return;
            boost=value;
            if(value)promotions++;else {demotions++;blockedUntil=time+20000;}
            requestRender();
        }
        function detach(){
            if(layer&&layer._createTileImagerySkeletons===wrapper)layer._createTileImagerySkeletons=original;
            layer=original=wrapper=null;boost=false;refreshed=false;blockedUntil=0;
            maxRequestedLevel=lastResidentCount=null;clearWindow();
        }
        function attach(next){
            if(next===layer)return;
            detach();
            if(!compatible||!next||typeof next._createTileImagerySkeletons!=='function'||
                !Number.isInteger(next.imageryProvider?.maximumLevel)||next.imageryProvider.maximumLevel<1)return;
            layer=next;original=next._createTileImagerySkeletons;
            wrapper=function(tile,terrainProvider,index){
                if(!boost||!Number.isInteger(tile?.level)||tile.level<10||typeof terrainProvider?.getLevelMaximumGeometricError!=='function')
                    return original.call(this,tile,terrainProvider,index);
                // The pinned Cesium method reads only this terrain-provider
                // method. A scoped facade cannot modify live terrain errors.
                const facade={getLevelMaximumGeometricError:level=>terrainProvider.getLevelMaximumGeometricError(level)*.5};
                const start=index??tile.data?.imagery?.length??0;
                const result=original.call(this,tile,facade,index);
                if(result){
                    refinements++;
                    // Record demand, not downloaded/rendered texture quality.
                    for(let i=start;i<(tile.data?.imagery?.length??0);i++){
                        const item=tile.data.imagery[i].loadingImagery;
                        if(item?.imageryLayer!==this)break;
                        if(Number.isInteger(item.level))maxRequestedLevel=Math.max(maxRequestedLevel??0,item.level);
                    }
                }
                return result;
            };
            layer._createTileImagerySkeletons=wrapper;
        }
        function observe(time,{layer:next,eligible=false,forced=false,loading=false,thermalPressure=0,targetFps=60}={}){
            if(!Number.isFinite(time))return;
            attach(next);
            if(!eligible||!layer||(!forced&&thermalPressure>0)){
                setBoost(false,thermalPressure>0&&!forced?'thermal-pressure':layer?'inactive':'unsupported',time);
                clearWindow();return;
            }
            if(forced){
                // Explicit Quality is a user choice, not an adaptive promotion.
                // Loading, measured FPS and thermal pressure cannot revoke it.
                setBoost(true,'fixed-quality',time);clearWindow();
            }else{
                if(reason==='fixed-quality'){setBoost(false,'adaptive-recheck',time);blockedUntil=0;clearWindow();}
                if(last===null||time<=last){last=windowStart=evaluated=time;return;}
                const gap=time-last;last=time;
                if(gap>250){setBoost(false,'frame-stall',time);clearWindow();return;}
                gaps.push({time,gap});while(gaps.length>360||gaps[0].time<time-3000)gaps.shift();
                if(time-windowStart<3000||time-evaluated<1000||gaps.length<30)return;
                evaluated=time;
                const sorted=gaps.map(v=>v.gap).sort((a,b)=>a-b);
                p50=sorted[Math.floor((sorted.length-1)*.5)];p95=sorted[Math.ceil((sorted.length-1)*.95)];
                const budget=1000/Math.max(30,Math.min(120,Number(targetFps)||60));
                // At a display cap, frame pacing is only a proxy for headroom.
                const fast=p50<=budget*1.05&&p95<=budget*1.15&&!loading;
                const slow=p50>budget*1.15||p95>budget*1.6;
                good=fast?good+1:0;bad=slow?bad+1:0;
                if(boost&&bad>=2){setBoost(false,'frame-pressure',time);good=0;return;}
                if(!boost&&good>=3&&time>=blockedUntil){setBoost(true,'headroom',time);bad=0;}
            }
            // Native Cesium reload retains old imagery until replacement is
            // ready. Bound the synchronous resident traversal and do it once
            // per attached flight/layer; later tiles refine automatically.
            // On demotion keep resident images, but stop issuing finer LODs.
            if(boost&&!refreshed&&!loading&&typeof layer.imageryProvider?._reload==='function'){
                const count=residentCount();lastResidentCount=Number.isFinite(count)?count:null;
                if(!Number.isInteger(count)||count<0||count>256)return;
                refreshed=true;
                try{layer.imageryProvider._reload();reloads++;requestRender();}
                catch(_){if(!forced)setBoost(false,'reload-failed',time);}
            }
        }
        return {observe,reset:detach,status:()=>({supported:compatible,active:boost,fixedQuality:boost&&reason==='fixed-quality',levelBias:boost?1:0,
            promotions,demotions,refinements,reloads,maxRequestedLevel,lastResidentCount,p50Ms:p50,p95Ms:p95,reason})};
    }
    return { createAdapters, parseSatelliteCapabilities, satelliteTileRoute,satelliteIntersectsCoverage, createImageryDetailController, escapeCredit, defaultImagery: imagery, defaultTerrain: terrain,
        defaultRegionalImagery:regionalImagery, regionalBounds,germanyBounds,germanyImagery,
        prepareCredits,configureCredits,observeCreditHeight,retainStaticCredit,releaseStaticCredit,weatherCredits };
});
