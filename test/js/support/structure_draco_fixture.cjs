'use strict';
const assert=require('node:assert/strict');
const manifest=require('../../fixtures/vertical_reference/meshes/manifest.json');
const inventory=require('../../fixtures/vertical_reference/providers/swiss-structures-inventory-build143.json');
const root='/ch.swisstopo.swisstlm3d.3d/v1/20260520/';
// One synthetic, single-content tileset per actual captured source header.
// A positive tileset geometricError is essential: Cesium 1.145 exits its
// traversal when root.getScreenSpaceError(frameState,true) <= maximumSSE.
// Keep the leaf error at zero; it has no descendants to refine.
function fixtureDocument(entry){
    const h=inventory.files.find(x=>x.uri===new URL(entry.uri,entry.manifest).href);
    assert.ok(h,'Missing actual captured header '+entry.file);
    return {asset:{version:'1.0',gltfUpAxis:h.gltfUpAxis},geometricError:10000,root:{boundingVolume:{region:h.region},transform:h.sourceToEcef,geometricError:0,refine:'REPLACE',content:{uri:entry.uri}}};
}
module.exports={manifest,inventory,root,fixtureDocument};
