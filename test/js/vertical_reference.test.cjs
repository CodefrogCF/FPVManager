const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const V=require('../../web/core/vertical_reference.js');
const fixture=require('../fixtures/vertical_reference_controls.json');
const bytes=fs.readFileSync('assets/geo/chgeo2004_ln02.bin');
const grid=V.swissHeightGrid(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
test('shared controls, inverse and canonical identity',()=>{
    for(const p of fixture.controls){
        const h=V.transform(p.ln02,'ln02',V.canonical,p.longitude,p.latitude,grid);
        assert.ok(Math.abs(h-p.ln02-p.offset)<fixture.toleranceM);
        assert.ok(Math.abs(V.transform(h,V.canonical,'ln02',p.longitude,p.latitude,grid)-p.ln02)<1e-9);
        assert.equal(V.transform(h,V.canonical,V.canonical,p.longitude,p.latitude,grid),h);
    }
});
test('missing models, unknown datum and out-of-coverage fail explicitly',()=>{
    assert.throws(()=>V.transform(400,'ln02',V.canonical,0,0,grid),/coverage/);
    assert.throws(()=>V.transform(400,'egm96',V.canonical,8,47,grid),/unavailable/);
    assert.throws(()=>V.transform(400,'unverified','unverified',8,47),/Unknown/);
    assert.throws(()=>V.transform(400,'ln02',V.canonical,8,47),/unavailable/);
    assert.throws(()=>V.fromAGL({height:400,reference:'ln02'},10),/canonical/);
    assert.equal(V.fromAGL({height:450,reference:V.canonical},10),460);
});
test('provider references distinguish downloaded data, unqualified streams and experimental terrain',()=>{
    assert.equal(V.describe('swissBuildingDownload').reference,'ln02');
    assert.equal(V.describe('swissBuildings').reference,'unverified');
    assert.equal(V.describe('swissLiveTerrainTest').status,'experimental-covered-tiles-only');
    assert.equal(V.describe('unlisted').reference,'unverified');
});
