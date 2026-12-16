// One bounded job per worker. Header-only correction uses the same pinned
// local Cesium Draco decoder as rendering, with only POSITION and indices.
importScripts('./structure_cpu_extract.js','./structure_cpu_bvh.js','../scenery/scenery_collision.js');
function headerDecoder(){
    let worker=null,ready=null,next=0,pending=null;
    function close(){worker?.terminate();worker=null;}
    function call(parameters,transfer=[]){
        return new Promise((resolve,reject)=>{
            if(!worker||pending){reject(Error('CPU header Draco worker unavailable or busy'));return;}
            const id=++next;pending={id,resolve,reject};
            try{worker.postMessage({id,parameters,baseUrl:new URL('../../cesium/',self.location.href).href,canTransferArrayBuffer:true},transfer);}
            catch(error){pending=null;reject(error);}
        });
    }
    async function init(){
        const root=new URL('../../cesium/',self.location.href),wasm=new URL('ThirdParty/draco_decoder.wasm',root);
        const response=await fetch(wasm);if(!response.ok)throw Error('CPU header Draco WASM unavailable');
        const binary=await response.arrayBuffer();
        worker=new Worker(new URL('Workers/decodeDraco.js',root),{type:'module'});
        worker.onmessage=({data})=>{if(!pending||data?.id!==pending.id)return;const p=pending;pending=null;if(data.error)p.reject(Error(data.error.message??String(data.error)));else p.resolve(data.result);};
        const fail=()=>{const p=pending;pending=null;close();p?.reject(Error('CPU header Draco worker failed'));};
        worker.onerror=worker.onmessageerror=fail;
        if(await call({webAssemblyConfig:{wasmBinaryFile:wasm.href,wasmBinary:binary}},[binary])!==true)throw Error('CPU header Draco initialization failed');
    }
    return {async decode(parameters){await (ready??=init());return call(parameters,[parameters.array.buffer]);},close};
}
let sharedDecoder=null;
self.onmessage=async({data})=>{
    let decoder=data.reuseDecoder?sharedDecoder:null,headerDecodeMs=0,success=false;
    try{
        const start=performance.now();
        const geometry=data.source?.headerCorrected
            ?await FPVStructureCpuExtract.extractHeader(data.buffer,data.source,async parameters=>{const before=performance.now();try{return await (decoder??=headerDecoder()).decode(parameters);}finally{headerDecodeMs+=performance.now()-before;}})
            :FPVStructureCpuExtract.extract(data.buffer,data.source);
        const extracted=performance.now(),result=FPVStructureCpuBvh.build(geometry,data.source?.headerCorrected?data.source.headerGeometryLimit:200000),built=performance.now();
        FPVSceneryCollision.parse(result.buffer);
        const validated=performance.now();
        success=true;
        if(data.reuseDecoder)sharedDecoder=decoder;
        self.postMessage({buffer:result.buffer,segments:result.segments,maxCollisionEncodingM:geometry.maxCollisionEncodingM,
            timing:{extractMs:extracted-start,bvhMs:built-extracted,validateMs:validated-built,...(data.source?.headerCorrected?{headerDecodeMs}: {})}},[result.buffer]);
    }catch(error){self.postMessage({error:String(error?.message??error).slice(0,512)});}
    finally{if(!data.reuseDecoder||!success){decoder?.close();if(data.reuseDecoder)sharedDecoder=null;}}
};
