// One bounded job per worker; no network or renderer access.
importScripts('./structure_cpu_extract.js','./structure_cpu_bvh.js','../scenery/scenery_collision.js');
self.onmessage=({data})=>{
    try{
        const start=performance.now(),geometry=FPVStructureCpuExtract.extract(data.buffer,data.source),extracted=performance.now();
        const result=FPVStructureCpuBvh.build(geometry),built=performance.now();
        FPVSceneryCollision.parse(result.buffer);
        const validated=performance.now();
        self.postMessage({buffer:result.buffer,maxCollisionEncodingM:geometry.maxCollisionEncodingM,
            timing:{extractMs:extracted-start,bvhMs:built-extracted,validateMs:validated-built}},[result.buffer]);
    }catch(error){self.postMessage({error:String(error?.message??error).slice(0,512)});}
};
