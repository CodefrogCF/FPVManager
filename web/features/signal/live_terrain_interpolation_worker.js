// Transient decoded mesh sampling. No network, renderer or persistent storage.
importScripts('./live_terrain_tile_cache.js');
const meshes=new Map(),indexBudget=4*1024*1024;
let indexBytes=0;
function drop(id){
    indexBytes-=meshes.get(id)?.index?.bytes??0;
    meshes.delete(id);
}
self.onmessage=({data})=>{
    try{
        const start=performance.now();
        for(const id of data.dropped??[])drop(id);
        const meshId=data.meshId;
        if(meshId!=null&&data.vertices&&data.indices){
            drop(meshId);
            const {vertices,indices}=data;
            const index=FPVLiveTerrainTileCache.indexQuantized(vertices,indices,indexBudget-indexBytes);
            indexBytes+=index?.bytes??0;
            meshes.set(meshId,{vertices,indices,index});
        }
        const mesh=meshId==null?data:meshes.get(meshId);
        if(!mesh)throw Error('Missing RF worker mesh');
        const heights=FPVLiveTerrainTileCache.interpolateQuantized({...data,vertices:mesh.vertices,indices:mesh.indices,index:mesh.index});
        self.postMessage({id:data.id,heights,indexed:!!mesh.index,computeMs:performance.now()-start},[heights.buffer]);
    }catch(error){self.postMessage({id:data.id,error:String(error.message??error).slice(0,200)});}
};
