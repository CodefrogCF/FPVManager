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
        // Bound angular derivatives of each bilinear cell by its adjacent
        // valid sample differences. At Swiss latitudes/heights conservative
        // lower metric factors are 3.9e6 m/rad east and 6e6 m/rad north.
        let dx=0,dy=0;for(let y=0;y<height;y++)for(let x=0;x<width;x++){
            const a=at(x,y);if(!valid(a))continue;
            if(x+1<width&&valid(at(x+1,y)))dx=Math.max(dx,Math.abs(a-at(x+1,y)));
            if(y+1<height&&valid(at(x,y+1)))dy=Math.max(dy,Math.abs(a-at(x,y+1)));
        }
        const angular=step*Math.PI/180,meshSlopeBound=(dx/angular+60)/3.9e6+(dy/angular+60)/6e6;
        return Object.freeze({reference:"ln02", model:"CHGeo2004+HTRANS", offset,covers,meshSlopeBound});
    }

    // Experimental streaming fallback for static embedded b3dm/glTF 2.0.
    // Keep the source batch tables and feature IDs, nodes, index buffers and
    // all non-geometric attributes byte-for-byte. Changed accessors are appended
    // instead of editing potentially shared/interleaved buffers in place.
    async function correctStructureB3dm(C,grid,buffer,byteOffset,job,{signal,yieldTask=()=>new Promise(r=>setTimeout(r,0)),upAxis='Y'}={}){
        const fail=message=>{throw Error(message);},require=(value,message)=>{if(!value)fail(message);};
        require(C.VERSION==='1.145.0'&&grid?.reference==='ln02'&&Number.isFinite(grid.meshSlopeBound),'Unsupported vertex correction environment');
        require(['Y','Z'].includes(upAxis),'Unsupported glTF up axis');
        const limit=16*1024*1024,vertexLimit=100000,triangleLimit=200000;
        const view=new DataView(buffer,byteOffset),magic=(v,o)=>String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset+o,4));
        require(view.byteLength>=28&&magic(view,0)==='b3dm'&&view.getUint32(4,true)===1,'Unsupported b3dm header');
        const length=view.getUint32(8,true),fj=view.getUint32(12,true),fb=view.getUint32(16,true),bj=view.getUint32(20,true),bb=view.getUint32(24,true),start=28+fj+fb+bj+bb;
        require(length<=view.byteLength&&length<=limit&&fj>0&&start+28<=length,'Invalid b3dm length or byte budget');
        const decode=(offset,size)=>JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,byteOffset+offset,size)).replace(/\0+$/g,''));
        const ft=decode(28,fj);require(ft&&Number.isSafeInteger(ft.BATCH_LENGTH)&&ft.BATCH_LENGTH>=0&&Object.keys(ft).every(k=>['BATCH_LENGTH','RTC_CENTER'].includes(k)),'Unsupported b3dm feature table');
        let rtc=ft.RTC_CENTER??[0,0,0];
        if(!Array.isArray(rtc)&&Number.isInteger(rtc?.byteOffset)&&rtc.byteOffset>=0&&rtc.byteOffset+12<=fb)rtc=[0,4,8].map(n=>view.getFloat32(28+fj+rtc.byteOffset+n,true));
        require(Array.isArray(rtc)&&rtc.length===3&&rtc.every(Number.isFinite),'Unsupported RTC_CENTER');
        require(magic(view,start)==='glTF'&&view.getUint32(start+4,true)===2&&view.getUint32(start+8,true)===length-start,'Expected embedded glTF 2.0');
        const jsonLength=view.getUint32(start+12,true),binHeader=start+20+jsonLength;
        require(jsonLength>0&&jsonLength%4===0&&binHeader+8<=length&&view.getUint32(start+16,true)===0x4e4f534a,'Invalid GLB JSON chunk');
        const binLength=view.getUint32(binHeader,true),binStart=binHeader+8;
        require(binLength%4===0&&binStart+binLength===length&&view.getUint32(binHeader+4,true)===0x004e4942,'Expected single embedded GLB BIN chunk');
        const doc=decode(start+20,jsonLength),allowedExtensions=new Set(['KHR_materials_unlit','KHR_texture_transform']);
        require(doc.asset?.version==='2.0'&&!doc.extensions&&!doc.extensionsRequired?.length&&!doc.animations?.length&&!doc.skins?.length&&
            (doc.extensionsUsed??[]).every(e=>allowedExtensions.has(e))&&doc.buffers?.length===1&&!doc.buffers[0].uri&&doc.buffers[0].byteLength<=binLength&&
            (doc.images??[]).every(image=>!image.uri)&&doc.scenes?.length===1&&(doc.scene??0)===0,'Unsupported static glTF layout or extension');
        require(Array.isArray(doc.accessors)&&Array.isArray(doc.bufferViews)&&Array.isArray(doc.meshes)&&Array.isArray(doc.nodes),'Missing glTF mesh tables');
        const P=C.Cartesian3,M=C.Matrix4,Q=C.Matrix3,cart=C.Cartographic,raw=M.unpack(job.sourceToEcef),region=job.region;
        require(Array.isArray(region)&&region.length===6&&region.every(Number.isFinite),'Missing source content bounds');
        const deg=180/Math.PI,margin=.002; // covers chord interior for <=100m triangles
        require(grid.covers([region[0]*deg-margin,region[1]*deg-margin,region[2]*deg+margin,region[3]*deg+margin]),'Mesh grid margin not covered');
        const base=M.multiply(M.multiply(raw,M.fromTranslation(new P(...rtc)),new M()),upAxis==='Y'?C.Axis.Y_UP_TO_Z_UP:M.IDENTITY,new M());
        const binView=new DataView(buffer,byteOffset+binStart,binLength),parts=[],seenNodes=new Set(),seenMeshes=new Set(),used=new Set();
        let newBytes=binLength,vertices=0,triangles=0,maxEncoding=0,maxBound=0,work=0;
        const tick=async()=>{signal?.throwIfAborted();if(++work%256===0){await yieldTask();signal?.throwIfAborted();}};
        const finiteArray=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
        function nodeMatrix(node){
            require(node.skin===undefined&&!node.weights&&!node.extensions,'Unsupported skinned/animated node');
            if(node.matrix){require(finiteArray(node.matrix,16)&&!node.translation&&!node.rotation&&!node.scale,'Invalid node matrix');const m=M.unpack(node.matrix);require(m[3]===0&&m[7]===0&&m[11]===0&&m[15]===1,'Non-affine node');return m;}
            const t=node.translation??[0,0,0],q=node.rotation??[0,0,0,1],s=node.scale??[1,1,1];
            require(finiteArray(t,3)&&finiteArray(q,4)&&finiteArray(s,3)&&s.every(x=>Math.abs(x)>1e-8)&&Math.abs(q.reduce((a,x)=>a+x*x,0)-1)<1e-5,'Invalid node TRS');
            return M.fromTranslationQuaternionRotationScale(new P(...t),new C.Quaternion(...q),new P(...s));
        }
        function readAccessor(index,type,components,position=false){
            const a=doc.accessors[index],v=doc.bufferViews[a?.bufferView],size=({5121:1,5123:2,5125:4,5126:4})[a?.componentType];
            require(a&&v&&size&&a.type===type&&!a.sparse&&!a.normalized&&(position?a.componentType===5126:a.componentType!==5126)&&!v.extensions&&v.buffer===0,'Unsupported accessor layout');
            const offset=(v.byteOffset??0)+(a.byteOffset??0),stride=v.byteStride??components*size,end=offset+(a.count-1)*stride+components*size;
            require(Number.isSafeInteger(a.count)&&a.count>0&&a.count<=triangleLimit*3&&Number.isSafeInteger(offset)&&Number.isSafeInteger(stride)&&offset>=0&&stride>=components*size&&offset%size===0&&stride%size===0&&end<=binLength&&end<=(v.byteOffset??0)+v.byteLength,'Invalid accessor bounds');
            const read=(i,j=0)=>{const o=offset+i*stride+j*size;return position?binView.getFloat32(o,true):size===1?binView.getUint8(o):size===2?binView.getUint16(o,true):binView.getUint32(o,true);};
            return {a,read};
        }
        // Ensure a transformed accessor is not shared with another mesh or
        // semantic; otherwise a node-local warp would silently change both.
        const usage=new Map();for(const mesh of doc.meshes)for(const primitive of mesh.primitives??[])for(const index of [...Object.values(primitive.attributes??{}),...(primitive.indices===undefined?[]:[primitive.indices])])usage.set(index,(usage.get(index)??0)+1);
        function writeAccessor(index,values,components){
            require(usage.get(index)===1&&!used.has(index),'Shared transformed accessor');used.add(index);
            const a=doc.accessors[index],data=new Float32Array(values),bytes=new Uint8Array(data.buffer);
            require(data.every(Number.isFinite)&&newBytes+bytes.byteLength<=limit,'Corrected mesh byte budget');
            const v={buffer:0,byteOffset:newBytes,byteLength:bytes.byteLength,target:34962};
            a.bufferView=doc.bufferViews.length;a.byteOffset=0;doc.bufferViews.push(v);parts.push(bytes);newBytes+=bytes.byteLength;
            if(a.min||a.max||components===3){const min=Array(components).fill(Infinity),max=Array(components).fill(-Infinity);for(let i=0;i<data.length;i++){const j=i%components;min[j]=Math.min(min[j],data[i]);max[j]=Math.max(max[j],data[i]);}a.min=min;a.max=max;}
        }
        const geo=p=>{const g=cart.fromCartesian(p);require(g&&[g.longitude,g.latitude,g.height].every(Number.isFinite)&&g.height>=-1000&&g.height<=10000,'Invalid world vertex');return g;};
        const warp=p=>{const g=geo(p),h=grid.offset(g.longitude*deg,g.latitude*deg);require(Number.isFinite(h),'Missing vertex grid sample');return P.fromRadians(g.longitude,g.latitude,g.height+h);};
        const apply=(m,p)=>M.multiplyByPoint(m,p,new P());
        const vec=(values,i)=>new P(values[i*3],values[i*3+1],values[i*3+2]);
        async function visit(index,parent,depth){
            require(Number.isInteger(index)&&index>=0&&index<doc.nodes.length&&!seenNodes.has(index)&&depth<=64,'Shared/cyclic/deep glTF node');seenNodes.add(index);
            const node=doc.nodes[index],world=M.multiply(parent,nodeMatrix(node),new M()),inverse=M.inverse(world,new M());
            if(node.mesh!==undefined){
                require(!seenMeshes.has(node.mesh)&&doc.meshes[node.mesh]&&!doc.meshes[node.mesh].weights,'Unsupported instanced mesh');seenMeshes.add(node.mesh);
                for(const primitive of doc.meshes[node.mesh].primitives){
                    const attrs=primitive.attributes??{};require((primitive.mode??4)===4&&!primitive.targets&&!primitive.extensions&&attrs.POSITION!==undefined&&!Object.keys(attrs).some(k=>/^(JOINTS|WEIGHTS)/.test(k)),'Only static uncompressed triangles supported');
                    const pos=readAccessor(attrs.POSITION,'VEC3',3,true),n=pos.a.count;vertices+=n;require(vertices<=vertexLimit,'Vertex budget');
                    const fixed=new Float32Array(n*3),sourceWorld=new Float64Array(n*3),encodedWorld=new Float64Array(n*3);
                    const normal=attrs.NORMAL===undefined?null:readAccessor(attrs.NORMAL,'VEC3',3,true),tangent=attrs.TANGENT===undefined?null:readAccessor(attrs.TANGENT,'VEC4',4,true);
                    require((!normal||normal.a.count===n)&&(!tangent||tangent.a.count===n),'Normal or tangent count mismatch');
                    const normals=normal?new Float32Array(n*3):null,tangents=tangent?new Float32Array(n*4):null;
                    const basis=M.getMatrix3(world,new Q()),invBasis=M.getMatrix3(inverse,new Q());
                    for(let i=0;i<n;i++){
                        const p=apply(world,new P(pos.read(i,0),pos.read(i,1),pos.read(i,2))),g=geo(p),tol=.5e-6;
                        require(g.longitude>=region[0]-tol&&g.longitude<=region[2]+tol&&g.latitude>=region[1]-tol&&g.latitude<=region[3]+tol&&g.height>=region[4]-.5&&g.height<=region[5]+.5,'Vertex outside declared source region: verify RTC and transforms');
                        const corrected=warp(p),local=apply(inverse,corrected);fixed.set([local.x,local.y,local.z],i*3);
                        const encoded=apply(world,vec(fixed,i)),err=P.distance(encoded,corrected);require(Number.isFinite(err)&&err<=.02,'Float32 error exceeds 2 cm; rebase required');maxEncoding=Math.max(maxEncoding,err);
                        sourceWorld.set([p.x,p.y,p.z],i*3);encodedWorld.set([encoded.x,encoded.y,encoded.z],i*3);
                        if(normal||tangent){
                            const cols=[];for(let k=0;k<3;k++){const v=Q.getColumn(basis,k,new P()),step=.25/P.magnitude(v),d=P.multiplyByScalar(v,step,new P());
                                const a=warp(P.add(p,d,new P())),b=warp(P.subtract(p,d,new P())),diff=P.divideByScalar(P.subtract(a,b,new P()),2*step,new P());
                                const col=Q.multiplyByVector(invBasis,diff,new P());cols.push(col.x,col.y,col.z);}
                            const J=Q.fromArray(cols);require(Q.determinant(J)>0,'Invalid warp derivative');
                            if(normal){const m=Q.transpose(Q.inverse(J,new Q()),new Q()),v=Q.multiplyByVector(m,new P(normal.read(i,0),normal.read(i,1),normal.read(i,2)),new P());require(P.magnitude(v)>1e-8,'Invalid normal');P.normalize(v,v);normals.set([v.x,v.y,v.z],i*3);}
                            if(tangent){const v=Q.multiplyByVector(J,new P(tangent.read(i,0),tangent.read(i,1),tangent.read(i,2)),new P()),w=tangent.read(i,3);require(P.magnitude(v)>1e-8&&Math.abs(w)===1,'Invalid tangent');P.normalize(v,v);tangents.set([v.x,v.y,v.z,w],i*4);}
                        }
                        await tick();
                    }
                    const indices=primitive.indices===undefined?null:readAccessor(primitive.indices,'SCALAR',1,false),count=indices?.a.count??n;require(count%3===0,'Invalid triangle count');triangles+=count/3;require(triangles<=triangleLimit,'Triangle budget');
                    for(let i=0;i<count;i+=3){
                        const ids=[0,1,2].map(j=>indices?indices.read(i+j):i+j);require(ids.every(id=>id>=0&&id<n),'Invalid triangle index');
                        const [a,b,c]=ids.map(id=>vec(sourceWorld,id)),diam=Math.max(P.distance(a,b),P.distance(a,c),P.distance(b,c));
                        // Convex interpolation of the displacement field: for any
                        // point inside a triangle, error <= L * diameter + max
                        // position encoding error. Global Swiss grid Lipschitz
                        // bound is evaluated when the grid loads; margin above
                        // ensures the entire small chord lies in valid cells.
                        const bound=grid.meshSlopeBound*diam+maxEncoding+1e-6;
                        require(diam<=100&&bound<=.1,'Triangle chord bound exceeds budget; subdivide mesh');maxBound=Math.max(maxBound,bound);
                        await tick();
                    }
                    writeAccessor(attrs.POSITION,fixed,3);if(normal)writeAccessor(attrs.NORMAL,normals,3);if(tangent)writeAccessor(attrs.TANGENT,tangents,4);
                }
            }
            for(const child of node.children??[])await visit(child,world,depth+1);
        }
        for(const node of doc.scenes[0].nodes??[])await visit(node,base,0);
        require(vertices>0&&seenMeshes.size===doc.meshes.length,'Missing or inactive meshes');
        doc.buffers[0].byteLength=newBytes;
        const text=new TextEncoder().encode(JSON.stringify(doc));let padded=(text.length+3)&~3;
        if((start+28+padded+newBytes)%8===4)padded+=4;
        const newLength=start+28+padded+newBytes;
        require(newLength<=limit,'Corrected tile byte budget');
        const out=new Uint8Array(newLength),dv=new DataView(out.buffer);
        out.set(new Uint8Array(buffer,byteOffset,start),0);dv.setUint32(8,newLength,true);
        out.set([103,108,84,70],start);dv.setUint32(start+4,2,true);dv.setUint32(start+8,newLength-start,true);dv.setUint32(start+12,padded,true);dv.setUint32(start+16,0x4e4f534a,true);
        out.fill(32,start+20,start+20+padded);out.set(text,start+20);
        const header=start+20+padded;dv.setUint32(header,newBytes,true);dv.setUint32(header+4,0x004e4942,true);out.set(new Uint8Array(buffer,byteOffset+binStart,binLength),header+8);
        let offset=header+8+binLength;for(const part of parts){out.set(part,offset);offset+=part.byteLength;}
        return {buffer:out.buffer,vertices,triangles,maxEncodingM:maxEncoding,maxBoundM:maxBound};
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
    function createLocalGeometryExperiment(C,grid,kind,{nationwide=false,meshCorrection=false}={}){
        if(C.VERSION!=='1.145.0'||grid?.reference!=='ln02'||!grid.covers)throw Error('Unsupported streamed datum experiment');
        const vegetation=kind==='vegetation',structures=kind==='structures';
        if(!['buildings','vegetation','structures'].includes(kind))throw Error('Unknown geometry provider');
        const bounds=nationwide?Object.freeze([5.85,45.75,10.5,47.85]):lenzburgExperiment;
        const stats={provider:structures?'swissStructures':vegetation?'swissVegetation':'swissBuildings',scope:nationwide?'swiss-grid-experiment':'lenzburg-local-experiment',bounds,corrected:0,skipped:0,external:0,manifests:0,sourceVersions:[],skipReasons:{},skippedSamples:[],failedManifests:[],visitedHeaders:0,attemptedHeaders:0,rewriteWallMs:0,affineCorrected:0,cartesianContainers:0,maxAffineBoundM:0,quarantined:0,oversizeAttempted:0};
        const officialRoot=structures?'https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/':vegetation?'https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/':'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/';
        const directPattern=vegetation||structures?/\.(?:i3dm|b3dm|cmpt|glb)(?:[?#]|$)/i:/\.(?:b3dm|glb)(?:[?#]|$)/i;
        const officialUrl=(uri,base=officialRoot)=>{try{return new URL(uri,base).href.startsWith(officialRoot);}catch(_){return false;}};
        const seen=new WeakMap(),quarantineRegions=[],meshJobs=new Map();let coverageUnknown=false;
        const meshEnabled=structures&&nationwide&&meshCorrection&&Number.isFinite(grid.meshSlopeBound);
        if(meshEnabled)Object.assign(stats,{meshCandidates:0,meshAccepted:0,meshFailed:0,meshAttempts:0,meshVertices:0,meshMaxBoundM:0,meshErrors:[]});
        const meshKey=(uri,base=officialRoot)=>{const u=new URL(uri,base);return u.origin+u.pathname;};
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
            const reasons={},samples=[],rejectedRegions=[],newMeshJobs=new Map();
            const version=/\/v1\/(\d{8})\//.exec(sourceUrl)?.[1]??json?.asset?.tilesetVersion??'unversioned';
            const shortUrl=String(sourceUrl).split(/[?#]/)[0].slice(0,300);
            const fail=reason=>{throw Error(reason);};
            const safeKeys=v=>Object.keys(v??{}).slice(0,12).map(k=>k.slice(0,80));
            function sample(reason,r,uri,raw){
                reasons[reason]=(reasons[reason]??0)+1;
                if(samples.length<64)samples.push({reason,manifest:shortUrl,path:context.path,uri:String(uri??'').split(/[?#]/)[0].slice(0,200),region:r?.slice(0,6),...(structures&&raw?{sourceToEcef:M.pack(raw,[]),gltfUpAxis:json.asset?.gltfUpAxis??'Y'}:{})});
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
                let rejection=null;
                const delta=direct?correction(contentRegion,reason=>{rejection=reason;return intersects(contentRegion)?sample(reason,contentRegion,uri,raw):null;},bound=>{affineCount++;maxBound=Math.max(maxBound,bound);}):null;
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
                let deferredMesh=false;
                if(quarantine){
                    quarantined++;
                    if(meshEnabled&&rejection==='affine-budget'&&version==='20260520'&&/\.b3dm(?:[?#]|$)/i.test(uri)&&newMeshJobs.size+meshJobs.size<8192){
                        const key=meshKey(uri,sourceUrl),job={key,region:contentRegion.slice(0,6),sourceToEcef:M.pack(raw,[]),state:'pending'};
                        if(!meshJobs.has(key)&&!newMeshJobs.has(key)){
                            newMeshJobs.set(key,job);deferredMesh=true;out.extras={...node.extras,fpvStructureMeshCorrection:true};
                        }
                    }
                    if(!deferredMesh){delete out.content;if(rejectedRegions.length<8192)rejectedRegions.push(contentRegion.slice(0,6));}
                }
                let bounds=delta||deferredMesh||childJson&&intersects(region)?envelope(region):region;
                if((delta||deferredMesh||childJson&&intersects(contentRegion))&&content){out.content={...content};if(content.boundingVolume)out.content.boundingVolume={...content.boundingVolume,region:envelope(contentRegion)};bounds=union(bounds,envelope(contentRegion));}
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
            if(quarantineRegions.length+meshJobs.size+quarantined>8192||rejectedRegions.length+newMeshJobs.size!==quarantined)coverageUnknown=true;
            else quarantineRegions.push(...rejectedRegions);
            for(const [key,job] of newMeshJobs)meshJobs.set(key,job);
            if(meshEnabled)stats.meshCandidates+=newMeshJobs.size;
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
            const inside=r=>x>=r[0]-pad&&x<=r[2]+pad&&y>=r[1]-pad&&y<=r[3]+pad;
            if(quarantineRegions.some(inside))return 'quarantined';for(const j of meshJobs.values())if(j.state!=='accepted'&&inside(j.region))return 'quarantined';return 'not-quarantined';
        }
        let meshQueue=Promise.resolve();
        function prepareMesh(tile,resource,buffer,offset,{signal,kind,upAxis}={}){
            if(tile?._header?.extras?.fpvStructureMeshCorrection!==true)return null;
            const key=meshKey(resource.url),job=meshJobs.get(key);
            if(!job||!meshEnabled||kind!=='b3dm')throw Error('Unqualified structure mesh content');
            if(job.state==='failed')throw Error('Previously rejected structure mesh: '+job.reason);
            const run=async()=>{
                signal?.throwIfAborted();if(job.state==='failed')throw Error('Previously rejected structure mesh: '+job.reason);stats.meshAttempts++;
                try{
                    if(!M.equalsEpsilon(tile.computedTransform,M.unpack(job.sourceToEcef),1e-6))throw Error('Source matrix changed during mesh loading');
                    return await correctStructureB3dm(C,grid,buffer,offset,job,{signal,upAxis});
                }catch(error){if(!signal?.aborted)finishMesh(resource,null,error);throw error;}
            };
            const task=meshQueue.then(run);meshQueue=task.catch(()=>{});return task;
        }
        function finishMesh(resource,result,error){
            const job=meshJobs.get(meshKey(resource.url));if(!job)return;
            if(error){
                if(job.state==='accepted'){stats.meshAccepted--;stats.quarantined++;}
                if(job.state!=='failed'){stats.meshFailed++;job.state='failed';job.reason=String(error.message??error).slice(0,200);if(stats.meshErrors.length<64)stats.meshErrors.push({uri:job.key,reason:job.reason});}
                return;
            }
            if(job.state==='pending'){job.state='accepted';stats.meshAccepted++;stats.quarantined--;stats.meshVertices+=result.vertices;stats.meshMaxBoundM=Math.max(stats.meshMaxBoundM,result.maxBoundM);}
        }
        return {stats,rewrite,rootResource,coverageAt,prepareMesh,finishMesh};
    }
    const createBuildingExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'buildings',options);
    const createVegetationExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'vegetation',options);
    const createStructuresExperiment=(C,grid,options)=>createLocalGeometryExperiment(C,grid,'structures',options);
    function describe(id){return providers[id]??providers.custom;}
    return Object.freeze({canonical,transform,fromAGL,swissHeightGrid,providers,describe,normalizeUuid,matchesFeature,createBuildingExperiment,createVegetationExperiment,createStructuresExperiment,tilesetObservation,probeStreamedSurface,observeStreamedSurface,observeSurfaceBatch,bridgeProfileControls,compareStreamedControls,correctStructureB3dm});
});
