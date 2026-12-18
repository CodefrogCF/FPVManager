// Exact Swiss LN02 quantized-height conversion, without renderer dependencies.
importScripts('../../core/vertical_reference.js','./terrain_service.js');
let grid=null;
self.onmessage=({data})=>{
    if(data?.type==='init'){grid=FPVVerticalReference.swissHeightGrid(data.grid);return;}
    if(data?.type!=='convert')return;
    try{
        const start=performance.now();
        if(!grid)throw Error('Missing local Swiss grid');
        const result=FPVTerrain.requantizeSwissVertices(data.vertices,data.rect,data.min,data.max,grid);
        self.postMessage({id:data.id,result,computeMs:performance.now()-start},[result.converted.buffer]);
    }catch(error){self.postMessage({id:data.id,error:String(error.message??error).slice(0,200)});}
};
