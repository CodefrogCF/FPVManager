// Transient decoded mesh sampling. No network, renderer or persistent storage.
importScripts('./live_terrain_tile_cache.js');
const meshes=new Map();
self.onmessage=({data})=>{
    try{
        const start=performance.now();
        for(const id of data.dropped??[])meshes.delete(id);
        const meshId=data.meshId;
        if(meshId!=null&&data.vertices&&data.indices){
            meshes.set(meshId,{vertices:data.vertices,indices:data.indices});
        }
        const mesh=meshId==null?data:meshes.get(meshId);
        if(!mesh)throw Error('Missing RF worker mesh');
        const heights=FPVLiveTerrainTileCache.interpolateQuantized({...data,vertices:mesh.vertices,indices:mesh.indices});
        self.postMessage({id:data.id,heights,computeMs:performance.now()-start},[heights.buffer]);
    }catch(error){self.postMessage({id:data.id,error:String(error.message??error).slice(0,200)});}
};
