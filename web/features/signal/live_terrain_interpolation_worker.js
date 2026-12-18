// Transient decoded mesh sampling. No network, renderer or persistent storage.
importScripts('./live_terrain_tile_cache.js');
self.onmessage=({data})=>{
    try{
        const start=performance.now(),heights=FPVLiveTerrainTileCache.interpolateQuantized(data);
        self.postMessage({id:data.id,heights,computeMs:performance.now()-start},[heights.buffer]);
    }catch(error){self.postMessage({id:data.id,error:String(error.message??error).slice(0,200)});}
};
