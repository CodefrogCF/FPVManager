/* Offline, versioned reference workload. Not a real-world flight or RF test.
 * No asset I/O, adaptive quality, user settings or device-pixel-ratio scaling.
 * Measures synchronous render + GPU completion, not display refresh FPS. */
(function(root){
    'use strict';
    const fixture=Object.freeze({
        id:'fpv-offline-city-720p-v1',width:1280,height:720,msaa:1,
        warmupFrames:60,measuredFrames:180,verticalFovDegrees:65,
        timeUtc:'2026-06-21T12:00:00Z',plan:'city-s-curve-180-v1',
        geometry:'terrain-grid-48-city-districts-16-v1',method:'render-plus-webgl-finish-v1'
    });
    function pose(i){
        const t=i/(fixture.measuredFrames-1);
        return {x:-680+1360*t,y:110*Math.sin(t*Math.PI*4),z:95+25*Math.sin(t*Math.PI*2),
            heading:Math.PI/2+.24*Math.cos(t*Math.PI*4),pitch:-.23+.07*Math.sin(t*Math.PI*2),roll:.16*Math.sin(t*Math.PI*4)};
    }
    function metrics(values){
        const a=[...values].sort((x,y)=>x-y),n=a.length,total=values.reduce((s,v)=>s+v,0);
        const median=n%2?a[(n-1)/2]:(a[n/2-1]+a[n/2])/2;
        return {frames:n,totalRenderMs:total,throughputFps:n*1000/total,medianRenderMs:median,
            p95RenderMs:a[Math.ceil(n*.95)-1],maxRenderMs:a[n-1]};
    }
    function createFixture(C,scene,enu){
        const V=C.Cartesian3,M=C.Matrix4,appearance=()=>new C.PerInstanceColorAppearance({flat:true,translucent:false,closed:false});
        const paint=(r,g,b)=>C.ColorGeometryInstanceAttribute.fromColor(new C.Color(r,g,b,1));
        const matrix=(x,y,z)=>M.multiply(enu,M.fromTranslation(new V(x,y,z)),new M());
        let boxes=0,trees=0,triangles=0,groups=0;
        function addGroup(instances){
            scene.primitives.add(new C.Primitive({geometryInstances:instances,appearance:appearance(),asynchronous:false,allowPicking:false,releaseGeometryInstances:true}));groups++;
        }
        const box=(list,x,y,z,w,d,h,color)=>{
            list.push(new C.GeometryInstance({geometry:C.BoxGeometry.fromDimensions({dimensions:new V(w,d,h),vertexFormat:C.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT}),
                modelMatrix:matrix(x,y,z),attributes:{color:paint(...color)}}));boxes++;triangles+=12;
        };
        // Procedural ground, same triangle count everywhere; no elevation provider.
        const vertices=[],indices=[],side=49;
        for(let y=0;y<side;y++)for(let x=0;x<side;x++){
            const px=(x-24)*48,py=(y-24)*48;
            vertices.push(px,py, -3+1.5*Math.sin(x*.31)*Math.cos(y*.27));
            if(x<48&&y<48){const a=y*side+x;indices.push(a,a+1,a+side,a+1,a+side+1,a+side);}
        }
        addGroup([new C.GeometryInstance({geometry:new C.Geometry({attributes:{
            position:new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:new Float64Array(vertices)})
        },indices:new Uint16Array(indices),primitiveType:C.PrimitiveType.TRIANGLES,boundingSphere:C.BoundingSphere.fromVertices(vertices)}),
        modelMatrix:enu,attributes:{color:paint(.22,.31,.25)}})]);
        triangles+=indices.length/3;
        // Sixteen districts, separated into independent batches, with streets,
        // varying buildings, rooftop volumes and simple tree silhouettes.
        for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++){
            const instances=[];
            for(let j=0;j<8;j++)for(let i=0;i<8;i++){
                const gx=dx*8+i,gy=dy*8+j,x=(gx-15.5)*60,y=(gy-15.5)*60;
                const h=12+((gx*37+gy*19+gx*gy*7)%63),w=26+(gx*3+gy*5)%13,d=25+(gx*5+gy*3)%14;
                const shade=((gx*17+gy*11)%8)/40;
                box(instances,x,y,h/2,w,d,h,[.43+shade,.44+shade,.46+shade]);
                box(instances,x+2,y,h+2,w*.32,d*.42,4,[.24,.27,.29]);
                if((gx+gy)%3===0){
                    box(instances,x+23,y+19,3,2,2,6,[.37,.25,.16]);
                    instances.push(new C.GeometryInstance({geometry:new C.CylinderGeometry({length:11,topRadius:1,bottomRadius:5,slices:8,vertexFormat:C.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT}),
                        modelMatrix:matrix(x+23,y+19,9),attributes:{color:paint(.18,.48,.23)}}));
                    trees++;triangles+=28;
                }
            }
            addGroup(instances);
        }
        const bridge=[];
        for(let i=0;i<12;i++){
            const x=-550+i*100;box(bridge,x,-55,14,9,13,28,[.48,.46,.43]);
            box(bridge,x,-55,31,99,19,4,[.32,.34,.36]);
        }
        addGroup(bridge);
        return {boxes,trees,triangles,groups};
    }
    async function run(C,{signal}={}){
        signal?.throwIfAborted();
        if(document.visibilityState==='hidden')throw Error('Fixed benchmark requires visible renderer');
        const panel=document.createElement('div'),canvas=document.createElement('canvas'),credits=document.createElement('div');
        // Fixed pixel buffer; CSS presentation scales only the displayed image.
        Object.assign(panel.style,{position:'fixed',inset:'0',zIndex:'10000',background:'#111',display:'flex',alignItems:'center',justifyContent:'center',pointerEvents:'none'});
        canvas.width=fixture.width;canvas.height=fixture.height;
        Object.assign(canvas.style,{width:'100%',height:'100%',objectFit:'contain'});
        panel.append(canvas,credits);credits.style.display='none';document.body.appendChild(panel);
        let scene,hiddenObserved=false;
        const noteVisibility=()=>{if(document.visibilityState==='hidden')hiddenObserved=true;};
        document.addEventListener('visibilitychange',noteVisibility);noteVisibility();
        try{
            scene=new C.Scene({canvas,scene3DOnly:true,msaaSamples:1,creditContainer:credits,creditViewport:panel,
                contextOptions:{webgl:{antialias:false,alpha:false,depth:true,stencil:true,preserveDrawingBuffer:false,powerPreference:'high-performance'}}});
            const context=scene.context,gl=context._gl;
            if(!context.webgl2||!gl||gl.getContextAttributes()?.antialias!==false)throw Error('Fixed benchmark requires WebGL2 without MSAA');
            scene.backgroundColor=new C.Color(.35,.47,.59,1);
            scene.rethrowRenderErrors=true;scene.highDynamicRange=false;scene.fog.enabled=false;scene.postProcessStages.fxaa.enabled=false;
            scene.logarithmicDepthBuffer=true;scene.requestRenderMode=false;
            const P=C.Cartesian3,enu=C.Transforms.eastNorthUpToFixedFrame(P.fromDegrees(7.5,46.95,600));
            const geometry=createFixture(C,scene,enu),camera=scene.camera;
            camera.frustum.aspectRatio=fixture.width/fixture.height;
            // Cesium PerspectiveFrustum.fov is horizontal when aspect > 1.
            camera.frustum.fov=2*Math.atan(Math.tan(C.Math.toRadians(fixture.verticalFovDegrees)/2)*camera.frustum.aspectRatio);
            camera.frustum.near=1;camera.frustum.far=3500;
            const time=C.JulianDate.fromIso8601(fixture.timeUtc);
            let minCommands=Infinity,maxCommands=0;
            function draw(i,measured){
                signal?.throwIfAborted();
                if(hiddenObserved||document.visibilityState==='hidden'||gl.isContextLost())throw Error('Fixed benchmark interrupted');
                if(gl.drawingBufferWidth!==fixture.width||gl.drawingBufferHeight!==fixture.height||scene.msaaSamples!==1)throw Error('Fixed reference raster mismatch');
                const p=pose(i),start=performance.now();
                camera.setView({destination:C.Matrix4.multiplyByPoint(enu,new P(p.x,p.y,p.z),new P()),orientation:{heading:p.heading,pitch:p.pitch,roll:p.roll}});
                scene.initializeFrame();scene.render(time);gl.finish();
                const ms=performance.now()-start;
                if(measured){
                    const count=scene.frameState.commandList.length;
                    if(!Number.isFinite(count)||count<=0)throw Error('Fixed scene produced no draw commands');
                    minCommands=Math.min(minCommands,count);maxCommands=Math.max(maxCommands,count);
                }
                return ms;
            }
            const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
            for(let i=0;i<fixture.warmupFrames;i++){
                draw(Math.round(i*(fixture.measuredFrames-1)/(fixture.warmupFrames-1)),false);await pause();
            }
            const durations=[],start=performance.now();
            for(let i=0;i<fixture.measuredFrames;i++){
                durations.push(draw(i,true));await pause();
            }
            if(hiddenObserved||document.visibilityState==='hidden')throw Error('Fixed benchmark interrupted');
            const wallMs=performance.now()-start,summary=metrics(durations);
            if(!Number.isFinite(summary.throughputFps)||summary.totalRenderMs<=0)throw Error('Invalid fixed benchmark timing');
            const info=gl.getExtension('WEBGL_debug_renderer_info');
            return {fixture:{...fixture,cesiumVersion:C.VERSION,geometryCounts:geometry},raster:{width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,msaa:scene.msaaSamples,webgl2:true},
                rendererVisibility:{visible:true,hiddenTransitions:0},commands:{min:minCommands,max:maxCommands},renderer:{vendor:info?gl.getParameter(info.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)},
                ...summary,wallMs,wallFps:durations.length*1000/wallMs,frameRenderMs:durations,
                blocks:Array.from({length:9},(_,i)=>({firstFrame:i*20,...metrics(durations.slice(i*20,i*20+20))}))};
        }finally{
            try{if(scene&&!scene.isDestroyed())scene.destroy();}finally{document.removeEventListener('visibilitychange',noteVisibility);panel.remove();}
        }
    }
    root.FPVFixedRendererBenchmark=Object.freeze({fixture,pose,metrics,createFixture,run});
    if(typeof module==='object'&&module.exports)module.exports=root.FPVFixedRendererBenchmark;
})(typeof globalThis!=='undefined'?globalThis:window);
