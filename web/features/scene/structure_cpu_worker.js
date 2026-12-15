// One bounded job per worker; no network or renderer access.
importScripts('./structure_cpu_extract.js','./structure_cpu_bvh.js','../scenery/scenery_collision.js');
self.onmessage=({data})=>{
    try{
        const geometry=FPVStructureCpuExtract.extract(data.buffer,data.source),result=FPVStructureCpuBvh.build(geometry);
        FPVSceneryCollision.parse(result.buffer);
        self.postMessage({buffer:result.buffer,maxCollisionEncodingM:geometry.maxCollisionEncodingM},[result.buffer]);
    }catch(error){self.postMessage({error:String(error?.message??error).slice(0,512)});}
};
